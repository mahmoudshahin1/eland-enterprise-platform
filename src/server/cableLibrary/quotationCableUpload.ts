/**
 * Cables of a quotation from the files C2 makes, or by their numbers (Technical Office, the engineer holding the quotation).
 *
 *   reviewCableFiles     reads the BOM files and says of each cable: new, in the master, in the master with another BOM, or to be checked;
 *                        with its TDS by file name and the item of the Sales list it seems to be for. Nothing is written.
 *   reviewCableNumbers   the same answer for cables of the master named by their numbers.
 *   addReviewedCables    writes what the engineer reviewed, all or nothing: the lines, and an import that waits for the master beside them.
 *   addCableTds          the TDS of an added cable: on its line, and with its import.
 *
 * The server compares again when it writes; what the browser says about the state of a cable is not used.
 */
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { bomDifference, isSameBom, suggestSalesItems, type BomDifference } from '../../domain/cableLibrary/cableUploadReview';
import type { BomUnit, ReadBomLine } from '../../domain/cableLibrary/bomFileReader';
import type { CableParams } from '../../domain/cableLibrary/cableParameters';
import { CABLE_UPLOAD_MAX_CABLES, tooManyCablesMessage } from '../../domain/cableLibrary/cableDocumentSplit';
import { matchTdsFile } from '../../domain/cableLibrary/tdsFileMatch';
import { cableVisibilityWhere } from '../../domain/cableVisibility';
import { isQuotableCableApproval } from '../../domain/cableLibrary/lineNewCable';
import { lengthMetersOf } from '../../domain/rfqIntakeAgent';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import { getAdminSetting } from '../platform/settingsRegistry';
import { getTechnicalOfficeQuotation, loadWritableInquiry, recordTechnicalActivity, requireEngineer, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { TWICE_REASON, missingFigures, readCableFiles, sourceOfCables, storedMaterialCodes, type CableToStage } from './cableImportFiles';
import { currentBomLinesOf, stagedBomOf } from './cableImportLive';
import { addNewMaterials, createImportedCables } from './cableImportNewCables';
import { stageCableImport } from './cableImportService';
import { addImportTds, matchImportTds } from './cableImportTdsService';
import { writeProposedVersion } from './quotationCableMaster';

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
  difference: (BomDifference & { weight: { from: number; to: number } | null; diameter: { from: number; to: number } | null }) | null;
  /** The cable is there but waits for the master itself (another quotation brought it). */
  waiting: boolean;
  tdsFileName: string | null;
  itemId: string | null;
  lengthMeters: number | null;
}

export interface ReviewItem {
  id: string;
  itemNo: number;
  text: string;
  lengthMeters: number | null;
}

export interface CableUploadReview {
  cables: ReviewCable[];
  /** The open items of the Sales list, to choose from. */
  items: ReviewItem[];
  unusedFiles: Array<{ fileName: string; reason: string }>;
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
}

/** The cables of these numbers this quotation may use: the shared ones, its customer's own, and those waiting that came with an upload. */
async function masterCables(client: Db, numbers: readonly string[], customerMasterId: string | null): Promise<{ usable: Map<string, MasterCable>; refused: Map<string, string> }> {
  const usable = new Map<string, MasterCable>();
  const refused = new Map<string, string>();
  if (numbers.length === 0) return { usable, refused };
  const visibility = cableVisibilityWhere(customerMasterId ? [customerMasterId] : []) as Prisma.CableMasterWhereInput;
  const uploaded: Prisma.CableMasterWhereInput = { approvalStatus: 'PENDING_TO_APPROVAL', sourceBatch: { startsWith: 'CABLE_IMPORT:' } };
  const rows = await client.cableMaster.findMany({ where: { AND: [{ materialNumber: { in: [...numbers] } }, { OR: [visibility, uploaded] }] }, select: { materialNumber: true, description: true, weight: true, diameter: true, status: true, approvalStatus: true, sourceBatch: true } });
  const waiting = (r: (typeof rows)[number]) => r.approvalStatus === 'PENDING_TO_APPROVAL' && Boolean(r.sourceBatch?.startsWith('CABLE_IMPORT:'));
  const boms = await currentBomLinesOf(client as never, rows.map((r) => r.materialNumber));
  for (const r of rows) {
    if (r.status !== 'ACTIVE' || !(isQuotableCableApproval(r.approvalStatus) || waiting(r))) {
      refused.set(r.materialNumber, r.status !== 'ACTIVE' ? 'It is not active in the Cable Master.' : `It is ${r.approvalStatus === 'REJECTED' ? 'rejected' : 'not approved'} in the Cable Master.`);
      continue;
    }
    usable.set(r.materialNumber, {
      materialNumber: r.materialNumber, description: r.description, weight: Number(r.weight), diameter: Number(r.diameter), waiting: waiting(r),
      bom: (boms.get(r.materialNumber.toUpperCase()) ?? []).map((l) => ({ code: l.rawMaterialCode, quantity: l.consumption, uom: l.uom })),
    });
  }
  // A number of another customer's cable: it cannot be used, and it cannot be made again.
  const seen = new Set(rows.map((r) => r.materialNumber));
  for (const c of await client.cableMaster.findMany({ where: { materialNumber: { in: numbers.filter((n) => !seen.has(n)) } }, select: { materialNumber: true } })) refused.set(c.materialNumber, 'This number cannot be used on this quotation.');
  return { usable, refused };
}

const figure = (from: number, to: number | null) => (to && from > 0 && Math.abs(from - to) > 1e-6 ? { from, to } : null);

/** What a cable's file says differently from the master; null when nothing. A file without a BOM line states no BOM. */
function differenceOf(master: MasterCable, cable: Pick<CableToStage, 'lines' | 'weightKgKm' | 'diameterMm'>): ReviewCable['difference'] {
  const bom = cable.lines.length ? bomDifference(master.bom, cable.lines.map((l) => ({ code: l.code, quantity: l.quantity, uom: l.uom }))) : { added: [], removed: [], changed: [] };
  const weight = figure(master.weight, cable.weightKgKm);
  const diameter = figure(master.diameter, cable.diameterMm);
  return isSameBom(bom) && !weight && !diameter ? null : { ...bom, weight, diameter };
}

async function openItems(inquiryId: string): Promise<Array<ReviewItem & { materialNumber: string | null; params: CableParams }>> {
  const rows = await db().cableItemProposal.findMany({ where: { inquiryId, status: 'OPEN' }, orderBy: [{ attachmentId: 'asc' }, { itemNo: 'asc' }] });
  return rows.map((r) => ({ id: r.id, itemNo: r.itemNo, text: r.itemText, materialNumber: r.materialNumber, params: (r.params ?? {}) as CableParams, lengthMeters: r.quantity ? lengthMetersOf(r.quantity, r.uom) ?? null : null }));
}

type Draft = Omit<ReviewCable, 'itemId' | 'lengthMeters' | 'tdsFileName'>;

async function finishReview(inquiryId: string, drafts: readonly Draft[], unusedFiles: CableUploadReview['unusedFiles'], tdsNames: readonly string[] = []): Promise<CableUploadReview> {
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
  return {
    cables: drafts.map((c) => {
      const item = items.find((i) => i.id === suggested.get(c.materialNumber));
      return { ...c, tdsFileName: tds.get(c.materialNumber) ?? null, itemId: item?.id ?? null, lengthMeters: item?.lengthMeters ?? null };
    }),
    items: items.map(({ id, itemNo, text, lengthMeters }) => ({ id, itemNo, text, lengthMeters })),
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
  const { usable, refused } = await masterCables(db(), read.cables.map((c) => c.cable.materialNumber), inquiry.customerMasterId);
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
  return finishReview(inquiry.id, drafts, read.notRead.map((n) => ({ fileName: n.fileName, reason: n.reasons.join(' ') })), names);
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
  const { usable, refused } = await masterCables(db(), numbers, inquiry.customerMasterId);
  const drafts = numbers.flatMap((n): Draft[] => {
    const c = usable.get(n);
    if (!c) return [];
    const lines = c.bom.map((l): ReadBomLine => ({ code: l.code, description: null, quantity: l.quantity, uom: String(l.uom).toLowerCase() as BomUnit, isNew: false }));
    return [{
      materialNumber: n, fileName: null, description: c.description, weightKgKm: c.weight || null, diameterMm: c.diameter || null, sumKg: Math.round(lines.reduce((s, l) => s + (l.uom === 'kg' ? l.quantity : 0), 0) * 100) / 100, lines,
      state: 'IN_MASTER', reasons: [], note: null, difference: null, waiting: c.waiting,
    }];
  });
  return finishReview(inquiry.id, drafts, numbers.filter((n) => !usable.has(n)).map((n) => ({ fileName: n, reason: refused.get(n) ?? 'It is not in the Cable Master. Upload its BOM file.' })));
}

/* ------------------------------ adding ------------------------------ */

interface ReviewedCable extends CableToStage {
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
    useBom: v.useBom === 'FILE' ? 'FILE' : 'MASTER', itemId: typeof v.itemId === 'string' && v.itemId ? v.itemId : null,
  };
}

async function weightNote(cable: ReviewedCable, actor: RequestActor): Promise<string | null> {
  const sum = Math.round(cable.lines.reduce((n, l) => n + (l.uom === 'kg' ? l.quantity : 0), 0) * 100) / 100;
  const allowed = (await getAdminSetting<number>('cables.bomWeightTolerancePercent')) / 100;
  if (!cable.weightKgKm || Math.abs(sum / cable.weightKgKm - 1) <= allowed) return null;
  return `The kg materials add up to ${sum}, the cable weight is ${cable.weightKgKm}. Taken by ${actor.name || 'the engineer'} as it is.`;
}

export async function addReviewedCables(inquiryId: string, body: { cables?: unknown }, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const sent = Array.isArray(body.cables) ? body.cables : [];
  if (sent.length === 0) throw issue('VALIDATION_FAILED', 'Choose at least one cable to add.');
  if (sent.length > CABLE_UPLOAD_MAX_CABLES) throw issue('VALIDATION_FAILED', tooManyCablesMessage(sent.length));
  const cables = sent.map(readReviewed);
  if (new Set(cables.map((c) => c.materialNumber)).size !== cables.length) throw issue('VALIDATION_FAILED', 'The same cable is in the list twice. Add it once, then add the other line.');

  const prisma = db();
  const storedCode = await storedMaterialCodes();
  const { usable, refused } = await masterCables(prisma, cables.map((c) => c.materialNumber), inquiry.customerMasterId);
  const toStage: ReviewedCable[] = [];
  for (const c of cables) {
    if (refused.has(c.materialNumber)) throw issue('VALIDATION_FAILED', `Cable ${c.materialNumber}: ${refused.get(c.materialNumber)}`);
    const master = usable.get(c.materialNumber);
    if (!master) {
      if (!c.description) throw issue('VALIDATION_FAILED', `Cable ${c.materialNumber}: enter its description.`);
      if (!c.diameterMm || !c.weightKgKm) throw issue('VALIDATION_FAILED', `Cable ${c.materialNumber}: enter its diameter and its weight.`);
      if (c.lines.length === 0) throw issue('VALIDATION_FAILED', `Cable ${c.materialNumber} is not in the Cable Master, so it needs its BOM.`);
      toStage.push(c);
    } else if (c.useBom === 'FILE' && differenceOf(master, c)) toStage.push({ ...c, description: master.description });
    // A cable another quotation brought: this one needs a row of its own to use it before it is in the master.
    else if (master.waiting) toStage.push({ ...c, description: master.description, lines: [], weightKgKm: null, diameterMm: null });
  }
  const { inquiryNumber } = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { inquiryNumber: true } });

  let added: AddedCable[] = [];
  /** The lines, with the import row and the version each uses; the items of the Sales list are taken with them. */
  const writeLines = async (tx: Prisma.TransactionClient, rowIds: ReadonlyMap<string, string>, versions: ReadonlyMap<string, string>) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
    let lineNumber = (await tx.commercialInquiryLine.aggregate({ where: { inquiryId: inquiry.id }, _max: { lineNumber: true } }))._max.lineNumber ?? 0;
    const masters = new Map((await tx.cableMaster.findMany({ where: { materialNumber: { in: cables.map((c) => c.materialNumber) } }, select: { materialNumber: true, description: true, itemCode: true } })).map((m) => [m.materialNumber, m]));
    added = [];
    for (const c of cables) {
      lineNumber += 1;
      const master = masters.get(c.materialNumber);
      if (!master) throw issue('CONFLICT', `Cable ${c.materialNumber} changed while you added it. Read the files again.`);
      const line = await tx.commercialInquiryLine.create({
        data: {
          inquiryId: inquiry.id, lineNumber, materialNumber: c.materialNumber, cableDescription: master.description, requestedQuantity: 1, quantityUom: 'KM', requestedLengthMeters: c.lengthMeters, cableTolerancePercent: c.tolerancePercent,
          cableAuthorityStatus: 'EXISTING_CABLE', status: 'CABLE_VALIDATED', costingReadinessStatus: 'NOT_READY',
          ...(rowIds.has(c.materialNumber) ? { cableImportRowId: rowIds.get(c.materialNumber)! } : {}),
          ...(versions.has(c.materialNumber) ? { cableVersionId: versions.get(c.materialNumber)! } : {}),
        },
        select: { id: true },
      });
      if (c.itemId) {
        const taken = await tx.cableItemProposal.updateMany({ where: { id: c.itemId, inquiryId: inquiry.id, status: 'OPEN' }, data: { status: 'BOUND', boundByUserId: actor.id ?? null, boundAt: new Date(), boundLineId: line.id } });
        if (taken.count !== 1) throw issue('CONFLICT', `The item chosen for cable ${c.materialNumber} already has its cable. Read the files again.`);
      }
      added.push({ materialNumber: c.materialNumber, lineId: line.id, lineNumber, waits: rowIds.has(c.materialNumber) });
    }
  };

  if (toStage.length === 0) await prisma.$transaction((tx) => writeLines(tx, new Map(), new Map()), { maxWait: 15_000, timeout: 60_000 });
  else {
    const noted = await Promise.all(toStage.map(async (c) => ({ ...c, note: c.lines.length ? await weightNote(c, actor) : null })));
    const source = sourceOfCables(noted, storedCode, new Set(usable.keys()));
    await stageCableImport(
      {
        fileName: `${toStage.length} cable${toStage.length === 1 ? '' : 's'} of ${inquiryNumber}`,
        fileHash: '',
        ...source,
        quotation: {
          inquiryId: inquiry.id,
          label: inquiryNumber,
          write: async (tx, batchId, rowIds) => {
            const rows = await tx.cableImportRow.findMany({ where: { batchId } });
            await addNewMaterials(tx, rows, actor, batchId, { waiting: true });
            const fresh = rows.filter((r) => !r.existingMaterial);
            // The cable was new when it was read; somebody made it since.
            const since = fresh.length + toStage.filter((c) => usable.has(c.materialNumber)).length !== rows.length;
            if (since) throw issue('CONFLICT', 'A cable changed in the Cable Master while you added it. Read the files again.');
            await createImportedCables(tx, fresh, actor, inquiryNumber, { waiting: true });
            const versions = new Map<string, string>();
            for (const c of toStage) {
              const master = usable.get(c.materialNumber);
              if (!master || c.lines.length + (c.weightKgKm ?? 0) + (c.diameterMm ?? 0) === 0) continue;
              const row = rows.find((r) => r.materialNumber === c.materialNumber)!;
              const bomDiffers = !isSameBom(bomDifference(master.bom, c.lines.map((l) => ({ code: l.code, quantity: l.quantity, uom: l.uom }))));
              versions.set(c.materialNumber, await writeProposedVersion(tx, { materialNumber: c.materialNumber, weightKgKm: c.weightKgKm, diameterMm: c.diameterMm, bom: bomDiffers && c.lines.length ? stagedBomOf(row.bom) : null, batchId }, actor));
            }
            await writeLines(tx, rowIds, versions);
          },
        },
      },
      actor
    );
  }
  const waits = added.filter((a) => a.waits).length;
  await recordTechnicalActivity(inquiry.id, actor, 'CABLE_ADDED', `${added.length} cable${added.length === 1 ? '' : 's'} added: ${added.map((a) => a.materialNumber).join(', ')}.${waits ? ` ${waits} not in the Cable Master yet; the quotation goes on.` : ''}`.slice(0, 900));
  return { added, technical: await getTechnicalOfficeQuotation(inquiry.id, actor) };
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
