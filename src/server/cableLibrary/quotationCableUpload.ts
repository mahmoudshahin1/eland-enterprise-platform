/**
 * Cables of a quotation from the files C2 makes, or by their numbers (Technical Office, the engineer holding the quotation).
 *
 *   reviewCableFiles     reads the BOM files and says of each cable: new, in the master, in the master with another BOM, or to be checked;
 *                        with its TDS by file name and the item of the Sales list it seems to be for. Nothing is written.
 *   reviewCableNumbers   the same answer for cables of the master named by their numbers.
 *                        A cable that is on a line already says so, with what differs (quotationLineUpdate).
 *   addReviewedCables    writes what the engineer reviewed, all or nothing: the lines, new or updated as the engineer chose, and an import that
 *                        waits for the master beside them.
 *   addCableTds          the TDS of an added cable: on its line, and with its import.
 *
 * The server compares again when it writes; what the browser says about the state of a cable is not used.
 */
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { bomDifference, designDifference, isSameBom, lineToUpdate, suggestSalesItems, type CableDesign, type DesignDifference } from '../../domain/cableLibrary/cableUploadReview';
import type { BomUnit, ReadBomLine } from '../../domain/cableLibrary/bomFileReader';
import type { CableParams } from '../../domain/cableLibrary/cableParameters';
import { CABLE_UPLOAD_MAX_CABLES, tooManyCablesMessage } from '../../domain/cableLibrary/cableDocumentSplit';
import { matchTdsFile } from '../../domain/cableLibrary/tdsFileMatch';
import { cableVisibilityWhere } from '../../domain/cableVisibility';
import { isQuotableCableApproval } from '../../domain/cableLibrary/lineNewCable';
import { lengthMetersOf } from '../../domain/rfqIntakeAgent';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import { getAdminSetting } from '../platform/settingsRegistry';
import { assertWritable, getTechnicalOfficeQuotation, loadWritableInquiry, recordTechnicalActivity, requireEngineer, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { TWICE_REASON, missingFigures, readCableFiles, sourceOfCables, storedMaterialCodes, type CableToStage } from './cableImportFiles';
import { currentBomLinesOf, stagedBomOf } from './cableImportLive';
import { addNewMaterials, createImportedCables, replaceWaitingCable } from './cableImportNewCables';
import { stageCableImport } from './cableImportService';
import { addImportTds, matchImportTds } from './cableImportTdsService';
import { writeProposedVersion } from './quotationCableMaster';
import { chosenLine, lineOfCableView, linesOfCables, lockUploadsOf, readLineChoice, updateLineInTx, updatedLineWords, withdrawReplaced, type LineChoice, type LineOfCable, type LineOfCableView, type UpdatedLine } from './quotationLineUpdate';
import { replaceBuiltCable, tellBuiltCableWaits } from './quotationNewCableService';

export type ReviewState = 'NEW' | 'IN_MASTER' | 'IN_MASTER_DIFFERS' | 'CHECK';

export interface ReviewCable {
  materialNumber: string;
  fileName: string | null;
  description: string | null;
  weightKgKm: number | null;
  diameterMm: number | null;
  /** The kg of its materials, added up. */
  sumKg: number;
  lines: ReadBomLine[];
  state: ReviewState;
  /** Why it has to be checked. */
  reasons: string[];
  note: string | null;
  /** For a cable that is there: what the file changes. */
  difference: DesignDifference | null;
  /** The cable is there but waits for the master itself (another quotation brought it). */
  waiting: boolean;
  tdsFileName: string | null;
  itemId: string | null;
  lengthMeters: number | null;
  /** The lines of the quotation that have this cable already, each with the design it is made with and what the master's cable changes on it. */
  onLines: Array<LineOfCableView & { design: CableDesign; fromMaster: DesignDifference | null }>;
  /** The line it updates unless the engineer chooses otherwise; null when several have it. */
  updateLineId: string | null;
  /** The cable waits for the master and only this line uses it: its design is the line's to change, and it cannot be on another line. */
  ownOfLine: 'UPLOADED' | 'BUILT' | null;
}

export interface ReviewItem {
  id: string;
  itemNo: number;
  text: string;
  lengthMeters: number | null;
  /** The list came from Sales (or the customer), not from the Technical Office. */
  fromSales: boolean;
}

export interface CableUploadReview {
  cables: ReviewCable[];
  /** The open items of the Sales list, to choose from. */
  items: ReviewItem[];
  unusedFiles: Array<{ fileName: string; reason: string }>;
  /** Lines of the quotation with no material number: no upload can update them. */
  linesWithoutCable: Array<{ lineNumber: number; description: string }>;
}

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

type Db = ReturnType<typeof db> | Prisma.TransactionClient;
interface MasterCable {
  materialNumber: string;
  description: string;
  weight: number;
  diameter: number;
  waiting: boolean;
  bom: Array<{ code: string; quantity: number; uom: string }>;
  /** The version in force. */
  versionId: string | null;
}

/** The cables of these numbers this quotation may use: the shared ones, its customer's own, those waiting that came with an upload, and the one built on its own line. */
async function masterCables(client: Db, numbers: readonly string[], customerMasterId: string | null, onLines: readonly LineOfCable[]): Promise<{ usable: Map<string, MasterCable>; refused: Map<string, string> }> {
  const usable = new Map<string, MasterCable>();
  const refused = new Map<string, string>();
  if (numbers.length === 0) return { usable, refused };
  const visibility = cableVisibilityWhere(customerMasterId ? [customerMasterId] : []) as Prisma.CableMasterWhereInput;
  const uploaded: Prisma.CableMasterWhereInput = { approvalStatus: 'PENDING_TO_APPROVAL', sourceBatch: { startsWith: 'CABLE_IMPORT:' } };
  const built = new Set(onLines.filter((l) => l.own === 'BUILT').map((l) => l.materialNumber));
  const rows = await client.cableMaster.findMany({ where: { AND: [{ materialNumber: { in: [...numbers] } }, { OR: [visibility, uploaded, { materialNumber: { in: [...built] } }] }] }, select: { materialNumber: true, description: true, weight: true, diameter: true, status: true, approvalStatus: true, sourceBatch: true } });
  const waiting = (r: (typeof rows)[number]) => r.approvalStatus === 'PENDING_TO_APPROVAL' && (Boolean(r.sourceBatch?.startsWith('CABLE_IMPORT:')) || built.has(r.materialNumber));
  const versions = new Map((await client.cableVersion.findMany({ where: { cableMaterialNumber: { in: rows.map((r) => r.materialNumber) }, validTo: null }, select: { id: true, cableMaterialNumber: true } })).map((v) => [v.cableMaterialNumber, v.id]));
  const boms = await currentBomLinesOf(client as never, rows.map((r) => r.materialNumber));
  for (const r of rows) {
    if (r.status !== 'ACTIVE' || !(isQuotableCableApproval(r.approvalStatus) || waiting(r))) {
      refused.set(r.materialNumber, r.status !== 'ACTIVE' ? 'It is not active in the Cable Master.' : `It is ${r.approvalStatus === 'REJECTED' ? 'rejected' : 'not approved'} in the Cable Master.`);
      continue;
    }
    usable.set(r.materialNumber, {
      materialNumber: r.materialNumber, description: r.description, weight: Number(r.weight), diameter: Number(r.diameter), waiting: waiting(r),
      bom: (boms.get(r.materialNumber.toUpperCase()) ?? []).map((l) => ({ code: l.rawMaterialCode, quantity: l.consumption, uom: l.uom })),
      versionId: versions.get(r.materialNumber) ?? null,
    });
  }
  // A number of another customer's cable: it cannot be used, and it cannot be made again.
  const seen = new Set(rows.map((r) => r.materialNumber));
  for (const c of await client.cableMaster.findMany({ where: { materialNumber: { in: numbers.filter((n) => !seen.has(n)) } }, select: { materialNumber: true } })) refused.set(c.materialNumber, 'This number cannot be used on this quotation.');
  return { usable, refused };
}

const designOfFile = (c: Pick<CableToStage, 'lines' | 'weightKgKm' | 'diameterMm'>): CableDesign => ({ bom: c.lines.map((l) => ({ code: l.code, quantity: l.quantity, uom: l.uom })), weightKgKm: c.weightKgKm, diameterMm: c.diameterMm });
const designOfMaster = (m: MasterCable): CableDesign => ({ bom: m.bom, weightKgKm: m.weight, diameterMm: m.diameter });

/** What a cable's file says differently from the master; null when nothing. A file without a BOM line states no BOM. */
const differenceOf = (master: MasterCable, cable: Pick<CableToStage, 'lines' | 'weightKgKm' | 'diameterMm'>): DesignDifference | null => designDifference(designOfMaster(master), designOfFile(cable));

async function openItems(inquiryId: string): Promise<Array<ReviewItem & { materialNumber: string | null; params: CableParams }>> {
  const rows = await db().cableItemProposal.findMany({ where: { inquiryId, status: 'OPEN' }, orderBy: [{ attachmentId: 'asc' }, { itemNo: 'asc' }] });
  const lists = new Map((await db().commercialInquiryAttachment.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.attachmentId))] } }, select: { id: true, uploadedByDepartment: true } })).map((a) => [a.id, a.uploadedByDepartment]));
  return rows.map((r) => ({ id: r.id, itemNo: r.itemNo, text: r.itemText, fromSales: listFromSales(lists.get(r.attachmentId)), materialNumber: r.materialNumber, params: (r.params ?? {}) as CableParams, lengthMeters: r.quantity ? lengthMetersOf(r.quantity, r.uom) ?? null : null }));
}

type Draft = Omit<ReviewCable, 'itemId' | 'lengthMeters' | 'tdsFileName' | 'onLines' | 'updateLineId' | 'ownOfLine'>;

async function finishReview(inquiryId: string, drafts: readonly Draft[], lines: readonly LineOfCable[], masters: ReadonlyMap<string, MasterCable>, unusedFiles: CableUploadReview['unusedFiles'], tdsNames: readonly string[] = []): Promise<CableUploadReview> {
  const items = await openItems(inquiryId);
  const suggested = suggestSalesItems(drafts, items);
  const tds = new Map<string, string>();
  const unused = [...unusedFiles];
  const rows = drafts.map((c) => ({ id: c.materialNumber, materialNumber: c.materialNumber, c2No: null }));
  for (const fileName of tdsNames) {
    const match = matchTdsFile(fileName, rows);
    if (match.rowId && !tds.has(match.rowId)) tds.set(match.rowId, fileName);
    else unused.push({ fileName, reason: match.rowId ? `Cable ${match.rowId} already has ${tds.get(match.rowId)}.` : match.why! });
  }
  const unnumbered = await db().commercialInquiryLine.findMany({ where: { inquiryId, OR: [{ materialNumber: null }, { materialNumber: '' }] }, orderBy: { lineNumber: 'asc' }, select: { lineNumber: true, cableDescription: true } });
  return {
    linesWithoutCable: unnumbered.map((l) => ({ lineNumber: l.lineNumber, description: l.cableDescription })),
    cables: drafts.map((c) => {
      const item = items.find((i) => i.id === suggested.get(c.materialNumber));
      const having = lines.filter((l) => l.materialNumber === c.materialNumber);
      const master = masters.get(c.materialNumber);
      return {
        ...c, tdsFileName: tds.get(c.materialNumber) ?? null, itemId: item?.id ?? null, lengthMeters: item?.lengthMeters ?? null,
        onLines: having.map((l) => ({ ...lineOfCableView(l), design: l.design, fromMaster: master ? designDifference(l.design, designOfMaster(master)) : null })),
        updateLineId: lineToUpdate(having)?.lineId ?? null, ownOfLine: having.find((l) => l.own)?.own ?? null,
      };
    }),
    items: items.map(({ id, itemNo, text, lengthMeters, fromSales }) => ({ id, itemNo, text, lengthMeters, fromSales })),
    unusedFiles: unused,
  };
}

export async function reviewCableFiles(inquiryId: string, body: { files?: unknown; tdsNames?: unknown }, actor: RequestActor): Promise<CableUploadReview> {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const storedCode = await storedMaterialCodes();
  const read = await readCableFiles(body.files, storedCode);
  if (read.template) throw issue('VALIDATION_FAILED', 'This is the import template. Upload it on the Cable import page.');
  if (read.cables.length > CABLE_UPLOAD_MAX_CABLES) throw issue('VALIDATION_FAILED', tooManyCablesMessage(read.cables.length));
  const lines = await linesOfCables(db(), inquiry.id, read.cables.map((c) => c.cable.materialNumber));
  const { usable, refused } = await masterCables(db(), read.cables.map((c) => c.cable.materialNumber), inquiry.customerMasterId, lines);
  const drafts = read.cables.map(({ cable, fileNames, twice }): Draft => {
    const master = usable.get(cable.materialNumber);
    const reasons = [...(refused.has(cable.materialNumber) ? [refused.get(cable.materialNumber)!] : []), ...(twice ? [TWICE_REASON] : []), ...cable.reasons, ...missingFigures(cable, Boolean(master))];
    const difference = master ? differenceOf(master, cable) : null;
    return {
      materialNumber: cable.materialNumber, fileName: fileNames.join(', '), description: master?.description ?? cable.description, weightKgKm: cable.weightKgKm, diameterMm: cable.diameterMm, sumKg: cable.sumKg,
      lines: cable.lines.map((l) => ({ ...l, code: storedCode.get(l.code.toUpperCase()) ?? l.code })),
      // A file that says what the master says needs no check: the master's cable is used.
      state: master && !difference ? 'IN_MASTER' : reasons.length ? 'CHECK' : master ? 'IN_MASTER_DIFFERS' : 'NEW',
      reasons: master && !difference ? [] : reasons, note: cable.note, difference, waiting: master?.waiting ?? false,
    };
  });
  const names = (Array.isArray(body.tdsNames) ? body.tdsNames : []).map((n) => String(n ?? '').slice(0, 300)).filter(Boolean);
  return finishReview(inquiry.id, drafts, lines, usable, read.notRead.map((n) => ({ fileName: n.fileName, reason: n.reasons.join(' ') })), names);
}

/** Numbers pasted from a sheet: one per line, or separated by commas, semicolons, tabs or spaces. */
export function numbersIn(text: unknown): string[] {
  return [...new Set(String(text ?? '').split(/[\s,;|]+/).map((n) => n.trim()).filter(Boolean))];
}

export async function reviewCableNumbers(inquiryId: string, body: { numbers?: unknown }, actor: RequestActor): Promise<CableUploadReview> {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const numbers = numbersIn(Array.isArray(body.numbers) ? body.numbers.join('\n') : body.numbers);
  if (numbers.length === 0) throw issue('VALIDATION_FAILED', 'Enter the material numbers.');
  if (numbers.length > CABLE_UPLOAD_MAX_CABLES) throw issue('VALIDATION_FAILED', tooManyCablesMessage(numbers.length));
  const onLines = await linesOfCables(db(), inquiry.id, numbers);
  const { usable, refused } = await masterCables(db(), numbers, inquiry.customerMasterId, onLines);
  const drafts = numbers.flatMap((n): Draft[] => {
    const c = usable.get(n);
    if (!c) return [];
    const lines = c.bom.map((l): ReadBomLine => ({ code: l.code, description: null, quantity: l.quantity, uom: String(l.uom).toLowerCase() as BomUnit, isNew: false }));
    return [{
      materialNumber: n, fileName: null, description: c.description, weightKgKm: c.weight || null, diameterMm: c.diameter || null, sumKg: Math.round(lines.reduce((s, l) => s + (l.uom === 'kg' ? l.quantity : 0), 0) * 100) / 100, lines,
      state: 'IN_MASTER', reasons: [], note: null, difference: null, waiting: c.waiting,
    }];
  });
  return finishReview(inquiry.id, drafts, onLines, usable, numbers.filter((n) => !usable.has(n)).map((n) => ({ fileName: n, reason: refused.get(n) ?? 'It is not in the Cable Master. Upload its BOM file.' })));
}

/* ------------------------------ adding ------------------------------ */

interface ReviewedCable extends CableToStage {
  /** The line it updates, or a line of its own, for a cable that is on the quotation. */
  choice: LineChoice;
  useBom: 'MASTER' | 'FILE';
  itemId: string | null;
  lengthMeters: number;
  tolerancePercent: number | null;
}

export interface AddedCable {
  materialNumber: string;
  lineId: string;
  lineNumber: number;
  /** It waits for the Cable Master with this upload. */
  waits: boolean;
}

/** A list Sales or the customer attached; one the Technical Office or Costing put on the quotation is not from Sales. */
export const listFromSales = (department: string | null | undefined): boolean => !department || department === 'SALES';

const UNITS: readonly string[] = ['kg', 'm2', 'pcs'];
const CODE = /^[A-Za-z0-9][A-Za-z0-9.*_-]{0,39}$/;

/** What the engineer sent for one cable, checked; the first problem in words, with the cable's number. */
function readReviewed(value: unknown): ReviewedCable {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const materialNumber = String(v.materialNumber ?? '').trim();
  const no = (why: string) => issue('VALIDATION_FAILED', `Cable ${materialNumber || '(no number)'}: ${why}`);
  if (!CODE.test(materialNumber)) throw no('its material number is not valid.');
  const above = (x: unknown) => (typeof x === 'number' || typeof x === 'string') && Number(x) > 0 && Number.isFinite(Number(x)) ? Number(x) : null;
  const lengthMeters = above(v.lengthMeters);
  if (!lengthMeters) throw no('enter its required length in metres.');
  const tolerance = v.tolerancePercent === null || v.tolerancePercent === undefined || v.tolerancePercent === '' ? null : Number(v.tolerancePercent);
  if (tolerance !== null && !(tolerance >= 0 && tolerance <= 100)) throw no('the tolerance is a percent from 0 to 100.');
  const lines = (Array.isArray(v.lines) ? v.lines : []).map((l: Record<string, unknown>): ReadBomLine => {
    const code = String(l?.code ?? '').trim();
    const quantity = above(l?.quantity);
    const uom = String(l?.uom ?? '').trim().toLowerCase();
    if (!CODE.test(code)) throw no(`"${code}" is not a material code.`);
    if (!quantity) throw no(`the quantity of ${code} must be a number above zero.`);
    if (!UNITS.includes(uom)) throw no(`the unit of ${code} is kg, m2 or pcs.`);
    return { code, quantity, uom: uom as BomUnit, description: String(l?.description ?? '').trim().slice(0, 300) || null, isNew: false };
  });
  // The same material typed twice is one line.
  const merged = new Map<string, ReadBomLine>();
  for (const l of lines) {
    const key = `${l.code.toUpperCase()}|${l.uom}`;
    const held = merged.get(key);
    merged.set(key, held ? { ...held, quantity: Number((held.quantity + l.quantity).toFixed(6)) } : l);
  }
  const english = validateEnglishOnlyText(String(v.description ?? ''), 'The description');
  if (english.ok === false) throw no(english.message);
  return {
    materialNumber, lengthMeters, tolerancePercent: tolerance, lines: [...merged.values()], description: english.value.trim().slice(0, 500) || null, weightKgKm: above(v.weightKgKm), diameterMm: above(v.diameterMm),
    choice: readLineChoice(v), useBom: v.useBom === 'FILE' ? 'FILE' : 'MASTER', itemId: typeof v.itemId === 'string' && v.itemId ? v.itemId : null,
  };
}

async function weightNote(cable: ReviewedCable, actor: RequestActor): Promise<string | null> {
  const sum = Math.round(cable.lines.reduce((n, l) => n + (l.uom === 'kg' ? l.quantity : 0), 0) * 100) / 100;
  const allowed = (await getAdminSetting<number>('cables.bomWeightTolerancePercent')) / 100;
  if (!cable.weightKgKm || Math.abs(sum / cable.weightKgKm - 1) <= allowed) return null;
  return `The kg materials add up to ${sum}, the cable weight is ${cable.weightKgKm}. Taken by ${actor.name || 'the engineer'} as it is.`;
}

/** What becomes of one reviewed cable: its line when it updates one, and what is written of its design. */
interface PlannedCable {
  cable: ReviewedCable;
  line: LineOfCable | null;
  /**
   * NONE       the line takes the master's cable as it is, or keeps its own
   * NEW        a cable nobody has: it is made, waiting for the master
   * PROPOSED   the file's design beside the master's, for this quotation
   * ROW        the cable waits with another quotation: a row of its own lets this one use it
   * REPLACE    the line's own waiting cable takes the file's design (uploaded here before)
   * REBUILD    the same for a cable built on the line
   */
  write: 'NONE' | 'NEW' | 'PROPOSED' | 'ROW' | 'REPLACE' | 'REBUILD';
  /** For the line it updates: what the new design changes on it; null when it keeps its design. */
  change: DesignDifference | null;
}

function planCable(cable: ReviewedCable, line: LineOfCable | null, master: MasterCable | undefined, ownLines: readonly LineOfCable[]): PlannedCable {
  const no = (why: string) => issue('VALIDATION_FAILED', `Cable ${cable.materialNumber}: ${why}`);
  if (!master) {
    if (!cable.description) throw no('enter its description.');
    if (!cable.diameterMm || !cable.weightKgKm) throw no('enter its diameter and its weight.');
    if (cable.lines.length === 0) throw issue('VALIDATION_FAILED', `Cable ${cable.materialNumber} is not in the Cable Master, so it needs its BOM.`);
    return { cable, line, write: 'NEW', change: null };
  }
  const built = ownLines.find((l) => l.own === 'BUILT');
  if (built && !line) throw no(`it was built on line ${built.lineNumber} and is not in the Cable Master yet, so it cannot be on another line. Update line ${built.lineNumber}.`);
  const differsFromMaster = cable.useBom === 'FILE' && Boolean(differenceOf(master, cable));
  if (!line) return { cable, line, write: differsFromMaster ? 'PROPOSED' : master.waiting ? 'ROW' : 'NONE', change: null };
  const file = designDifference(line.design, designOfFile(cable));
  // It waits with the design it has, so the same file changes nothing. A returned one goes back to the queue.
  const waits = line.importRow?.status === 'PENDING_APPROVAL';
  if (line.own) {
    if (cable.useBom !== 'FILE' || (!file && (line.own === 'BUILT' || waits))) return { cable, line, write: 'NONE', change: null };
    return { cable, line, write: line.own === 'BUILT' ? 'REBUILD' : 'REPLACE', change: file };
  }
  if (differsFromMaster) return !file && waits ? { cable, line, write: 'NONE', change: null } : { cable, line, write: 'PROPOSED', change: file };
  const change = designDifference(line.design, designOfMaster(master));
  return { cable, line, write: master.waiting && !line.importRow ? 'ROW' : 'NONE', change };
}

export async function addReviewedCables(inquiryId: string, body: { cables?: unknown }, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const sent = Array.isArray(body.cables) ? body.cables : [];
  if (sent.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one cable to add.');
  if (sent.length > CABLE_UPLOAD_MAX_CABLES) throw issue('VALIDATION_FAILED', tooManyCablesMessage(sent.length));
  const cables = sent.map(readReviewed);
  const numbers = cables.map((c) => c.materialNumber);
  if (new Set(numbers).size !== cables.length) throw issue('VALIDATION_FAILED', 'The same cable is in the list twice. Add it once, then add the other line.');

  const prisma = db();
  const storedCode = await storedMaterialCodes();
  /** The lines and the master as they are, and what each cable becomes. Read again inside the transaction, where it must come out the same. */
  const readPlan = async (client: Db) => {
    const lines = await linesOfCables(client, inquiry.id, numbers);
    const { usable, refused } = await masterCables(client, numbers, inquiry.customerMasterId, lines);
    for (const n of numbers) if (refused.has(n)) throw issue('VALIDATION_FAILED', `Cable ${n}: ${refused.get(n)}`);
    const plan = cables.map((c) => planCable(c, chosenLine(c.materialNumber, c.choice, lines), usable.get(c.materialNumber), lines.filter((l) => l.materialNumber === c.materialNumber)));
    return { usable, plan };
  };
  const { usable, plan } = await readPlan(prisma);
  const { inquiryNumber } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { inquiryNumber: true } });
  const updatedLines = plan.flatMap((p) => (p.line ? [p.line] : []));

  /** Under the quotation's lock: nothing is written when a line or a cable is not what was compared. */
  const lockAndCompare = async (tx: Prisma.TransactionClient) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
    assertWritable(await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { id: true, isCurrent: true, status: true, commercialMetadata: true } }), actor);
    await lockUploadsOf(tx, updatedLines);
    const again = await readPlan(tx);
    if (JSON.stringify([...again.usable]) !== JSON.stringify([...usable])) throw issue('CONFLICT', 'A cable changed in the Cable Master while you added it. Read the files again.');
  };

  let added: AddedCable[] = [];
  let updated: Array<UpdatedLine & { waits: boolean }> = [];
  /** The lines, with the import row and the version each uses; the items of the attached list are taken with them. */
  const writeLines = async (tx: Prisma.TransactionClient, rowIds: ReadonlyMap<string, string>, versions: ReadonlyMap<string, string>) => {
    let lineNumber = (await tx.commercialInquiryLine.aggregate({ where: { inquiryId: inquiry.id }, _max: { lineNumber: true } }))._max.lineNumber ?? 0;
    const masters = new Map((await tx.cableMaster.findMany({ where: { materialNumber: { in: numbers } }, select: { materialNumber: true, description: true, itemCode: true } })).map((m) => [m.materialNumber, m]));
    const current = new Map((await tx.cableVersion.findMany({ where: { cableMaterialNumber: { in: numbers }, validTo: null }, select: { id: true, cableMaterialNumber: true } })).map((v) => [v.cableMaterialNumber, v.id]));
    added = [];
    updated = [];
    for (const p of plan) {
      const c = p.cable;
      const master = masters.get(c.materialNumber);
      if (!master) throw issue('CONFLICT', `Cable ${c.materialNumber} changed while you added it. Read the files again.`);
      let lineId: string;
      if (p.line) {
        const rowId = rowIds.get(c.materialNumber) ?? null;
        const design = p.change || rowId ? { cableVersionId: versions.get(c.materialNumber) ?? current.get(c.materialNumber)!, cableImportRowId: rowId ?? (usable.get(c.materialNumber)!.waiting ? p.line.importRow?.id ?? null : null), sizeChanged: Boolean(p.change?.weight || p.change?.diameter) } : undefined;
        const u = await updateLineInTx(tx, p.line, { lengthMeters: c.lengthMeters, tolerancePercent: c.tolerancePercent, description: master.description, ...(design && p.change ? { design } : {}) });
        // The same design with another upload (it was returned, or it waits with another quotation): only what it waits with changes.
        if (design && !p.change) await tx.commercialInquiryLine.update({ where: { id: p.line.lineId }, data: { cableImportRowId: design.cableImportRowId, ...(versions.has(c.materialNumber) ? { cableVersionId: design.cableVersionId } : {}) } });
        updated.push({ ...u, waits: rowId !== null });
        lineId = p.line.lineId;
      } else {
        lineNumber += 1;
        lineId = (await tx.commercialInquiryLine.create({
          data: {
            inquiryId: inquiry.id, lineNumber, materialNumber: c.materialNumber, cableDescription: master.description, requestedQuantity: 1, quantityUom: 'KM', requestedLengthMeters: c.lengthMeters, cableTolerancePercent: c.tolerancePercent,
            cableAuthorityStatus: 'EXISTING_CABLE', status: 'CABLE_VALIDATED', costingReadinessStatus: 'NOT_READY',
            ...(rowIds.has(c.materialNumber) ? { cableImportRowId: rowIds.get(c.materialNumber)! } : {}),
            ...(versions.has(c.materialNumber) ? { cableVersionId: versions.get(c.materialNumber)! } : {}),
          },
          select: { id: true },
        })).id;
        added.push({ materialNumber: c.materialNumber, lineId, lineNumber, waits: rowIds.has(c.materialNumber) });
      }
      if (c.itemId) {
        const taken = await tx.cableItemProposal.updateMany({ where: { id: c.itemId, inquiryId: inquiry.id, status: 'OPEN' }, data: { status: 'BOUND', boundByUserId: actor.id ?? null, boundAt: new Date(), boundLineId: lineId } });
        if (taken.count !== 1) throw issue('CONFLICT', `The item chosen for cable ${c.materialNumber} already has its cable. Read the files again.`);
      }
    }
    await withdrawReplaced(tx, updatedLines, inquiryNumber, actor);
  };

  // A built cable changes in place on its line and keeps its own entry in the queue; the others wait with an upload.
  let waitAgain: string[] = [];
  const rebuild = async (tx: Prisma.TransactionClient) => {
    waitAgain = [];
    for (const p of plan) if (p.write === 'REBUILD' && (await replaceBuiltCable(tx, { lineId: p.line!.lineId, materialNumber: p.cable.materialNumber, description: p.cable.description, weightKgKm: p.cable.weightKgKm, diameterMm: p.cable.diameterMm, lines: p.cable.lines }, actor)).startsWaiting) waitAgain.push(p.cable.materialNumber);
  };
  const toStage = plan.filter((p) => p.write !== 'NONE' && p.write !== 'REBUILD');
  if (toStage.length === 0) {
    await prisma.$transaction(async (tx) => {
      await lockAndCompare(tx);
      await rebuild(tx);
      await writeLines(tx, new Map(), new Map());
    }, { maxWait: 15_000, timeout: 60_000 });
  } else {
    const noted = await Promise.all(toStage.map(async ({ cable: c, write, line }): Promise<CableToStage> => {
      const master = usable.get(c.materialNumber);
      if (write === 'ROW') return { ...c, description: master!.description, lines: [], weightKgKm: null, diameterMm: null, note: null };
      const note = c.lines.length ? await weightNote(c, actor) : null;
      if (write !== 'REPLACE') return { ...c, description: master?.description ?? c.description, note };
      // The whole cable waits again, so what the file does not state stays as the line has it.
      const design = line!.design;
      return { ...c, description: c.description ?? master!.description, weightKgKm: c.weightKgKm ?? design.weightKgKm, diameterMm: c.diameterMm ?? design.diameterMm, lines: c.lines.length ? c.lines : design.bom.map((l) => ({ code: l.code, quantity: l.quantity, uom: l.uom.toLowerCase() as BomUnit, description: null, isNew: false })), note };
    }));
    const replaced = new Set(toStage.filter((p) => p.write === 'REPLACE').map((p) => p.cable.materialNumber));
    const source = sourceOfCables(noted, storedCode, new Set([...usable.keys()].filter((n) => !replaced.has(n))));
    await stageCableImport(
      {
        fileName: `${toStage.length} cable${toStage.length === 1 ? '' : 's'} of ${inquiryNumber}`,
        fileHash: '',
        ...source,
        quotation: {
          inquiryId: inquiry.id,
          label: inquiryNumber,
          write: async (tx, batchId, rowIds) => {
            await lockAndCompare(tx);
            const rows = await tx.cableImportRow.findMany({ where: { batchId } });
            await addNewMaterials(tx, rows, actor, batchId, { waiting: true });
            const fresh = rows.filter((r) => !r.existingMaterial);
            // The cable was new when it was read; somebody made it since.
            const since = fresh.length + toStage.filter((p) => usable.has(p.cable.materialNumber)).length !== rows.length;
            if (since) throw issue('CONFLICT', 'A cable changed in the Cable Master while you added it. Read the files again.');
            await createImportedCables(tx, fresh, actor, inquiryNumber, { waiting: true });
            const versions = new Map<string, string>();
            for (const { cable: c, write } of toStage) {
              const row = rows.find((r) => r.materialNumber === c.materialNumber)!;
              if (write === 'REPLACE') {
                // Still a new cable for the master, now with this upload.
                await tx.cableImportRow.update({ where: { id: row.id }, data: { existingMaterial: false, proposedChange: Prisma.JsonNull } });
                await replaceWaitingCable(tx, row, actor, inquiryNumber);
              }
              if (write !== 'PROPOSED') continue;
              const bomDiffers = !isSameBom(bomDifference(usable.get(c.materialNumber)!.bom, c.lines.map((l) => ({ code: l.code, quantity: l.quantity, uom: l.uom }))));
              versions.set(c.materialNumber, await writeProposedVersion(tx, { materialNumber: c.materialNumber, weightKgKm: c.weightKgKm, diameterMm: c.diameterMm, bom: bomDiffers && c.lines.length ? stagedBomOf(row.bom) : null, batchId }, actor));
            }
            await rebuild(tx);
            await writeLines(tx, rowIds, versions);
          },
        },
      },
      actor
    );
  }
  for (const n of waitAgain) await tellBuiltCableWaits(actor, n, { id: inquiry.id, inquiryNumber });
  const waits = [...added, ...updated].filter((a) => a.waits).length;
  if (added.length) await recordTechnicalActivity(inquiry.id, actor, 'CABLE_ADDED', `${added.length} cable${added.length === 1 ? '' : 's'} added: ${added.map((a) => a.materialNumber).join(', ')}.${waits ? ` ${waits} not in the Cable Master yet; the quotation goes on.` : ''}`.slice(0, 900));
  for (const u of updated) await recordTechnicalActivity(inquiry.id, actor, 'LINE_CHANGED', updatedLineWords(u, `the returned cable ${u.materialNumber}`));
  return { added, updated, technical: await getTechnicalOfficeQuotation(inquiry.id, actor) };
}

/** The TDS of a cable just added: on its line for the quotation, and with its import for the Cable Master when it waits. */
export async function addCableTds(inquiryId: string, lineId: string, body: { fileName?: unknown; contentBase64?: unknown }, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const line = await db().commercialInquiryLine.findFirst({ where: { id: lineId, inquiryId: inquiry.id }, select: { id: true, cableImportRow: { select: { id: true, batchId: true, status: true } } } });
  if (!line) throw issue('NOT_FOUND', 'That cable line is not on this quotation.');
  if (!/^JVBER/.test(String(body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''))) throw issue('VALIDATION_FAILED', `${String(body.fileName ?? 'The file')} is not a PDF file.`);
  const technical = await uploadTechnicalOffer(inquiry.id, line.id, { ...body, mimeType: 'application/pdf' }, actor);
  const row = line.cableImportRow;
  if (row?.status === 'PENDING_APPROVAL') {
    const staged = await addImportTds(row.batchId, body, actor);
    if (staged.rowId !== row.id && !staged.unchanged) await matchImportTds(row.batchId, staged.id, { rowId: row.id }, actor);
  }
  return { technical };
}
