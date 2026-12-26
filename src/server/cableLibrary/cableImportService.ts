/**
 * The cable import (R13-9, D6): an engineer uploads the Excel template, the rows are STAGED, and a Technical Office manager approves or
 * rejects them. Staged rows live in their own tables, so they are in no quotation, no costing and no search until approved.
 *
 *   importTemplateWorkbook   the empty template
 *   uploadCableImport        read (cableImportWorkbook), validate (a missing column is refused by name), stage as PENDING_APPROVAL, tell every active TO manager
 *                            (R13-14.6: the "Drums" and "Cable drums" sheets too, cableImportDrumStaging / State / Approval)
 *   listCableImports         the queue: what waits, what was decided, and whether the viewer may decide each batch
 *   reviewCableImport        every column and every BOM line of each row of one batch, for the approver
 *   stageCableImport         the checks and the staging both uploads share (the template, and the C2 files of cableImportFiles)
 *   decideCableImport        approve or reject a batch or some of its rows; the roles are checked here
 *
 * An approved NEW material becomes a cable (with its BOM). An approved change to an EXISTING material is never applied in place: it becomes
 * the next VERSION of that cable (R13-10A, cableImportApply). Rows approved before versions existed (APPROVED_NOT_APPLIED) are applied by
 * applyHeldCableImportRows. The Import Center's own C2 staging is untouched.
 */
import { readBomEdits } from '../../domain/cableLibrary/bomEdit';
import { applyBomEdits, tellDesignChanged } from './cableImportBomEdits';
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { getPrisma } from '../db';
import { appendServerAuditTx } from '../serverAudit';
import { createUserNotification } from '../userNotificationService';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import {
  IMPORT_BOM_COLUMNS, IMPORT_BOM_SHEET, IMPORT_CABLE_COLUMNS, IMPORT_CABLES_SHEET, repeatedBomLineProblems, importApprovalBlockers, cableImportDecisionGate, canSeeCableImports,
  canUploadCableImport, proposedBomChangeOf, proposedChangeOf, readImportBomLines, readImportCableRows, type CableImportBatchView, type CableImportRowView, type CurrentBomLine, type ImportBomLine,
} from '../../domain/cableLibrary/cableImport';
import { buildImportRowReview, liveImportChange, type ImportRowReview } from '../../domain/cableLibrary/cableImportReview';
import { hiddenRowNotes, mergedCellProblems } from '../../domain/cableLibrary/importSheetLayout';
import { readCableImportWorkbook, type CableImportWorkbook } from './cableImportWorkbook';
import { scheduleRematchAfterImport } from './cableProposalService';
import { applyImportRowToExistingCable } from './cableImportApply';
import { batchLiveState, bomSignature, comparedCablesOf, currentBomLinesOf, masterNumbersOf, rawMaterialsOf, stagedBomOf, stagedValuesOf } from './cableImportLive';
import { activeCableApprovers, tellCableApprovers } from './cableApprovers';
import { cablesWaitingOnQuotations, type QuotationCableWaiting } from './quotationCablesWaiting';
import { addNewMaterials, createImportedCables } from './cableImportNewCables';
import { followApprovedProposal, pendingMasters, publishQuotationCables } from './quotationCableMaster';
import { approveRowTds, rejectRowTds, tdsBlockers, waitingTdsByRow } from './cableImportTdsApproval';
import { tdsViewsOf } from './cableImportTdsViews';
import { approveCableDrumLists, approveDrumRows, drumApprovalRefusals, lockDrums } from './cableImportDrumApproval';
import { readDrumSheets, stagedDrumRows } from './cableImportDrumStaging';
import { drumFingerprint, drumLiveState, drumReviewsOf, drumViewsOf } from './cableImportDrumState';
import { getAdminSetting } from '../platform/settingsRegistry';
import { appendAudit } from '../../platform/audit/auditLogService';
import { IMPORT_CABLE_DRUMS_SHEET, IMPORT_CABLE_DRUM_COLUMNS, IMPORT_DRUMS_SHEET, IMPORT_DRUM_COLUMNS, groupByCable } from '../../domain/cableLibrary/importDrumSheets';
import type { ImportCableDrumReview, ImportDrumReview } from '../../domain/cableLibrary/importDrumReview';

const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Approving an import is one all-or-nothing transaction, and a full file (2000 cables, 20000 BOM lines, each existing cable getting a new
 * version) takes longer than the limit of other transactions. This one has its own.
 */
export const CABLE_IMPORT_APPROVAL_TRANSACTION = { maxWait: 15_000, timeout: 10 * 60_000 } as const;

export const CHANGED_SINCE_SEEN_MESSAGE = 'The cable changed since you opened this. Look at it again.';
export const DRUMS_CHANGED_SINCE_SEEN_MESSAGE = 'A drum, or a cable or its drum list, changed since you opened this. Look at it again.';

/** Said on a batch staged before the reading was corrected (its notes column is SQL NULL): what was lost then cannot be checked now. */
export const OLD_READING_NOTE = 'Uploaded before the reading was corrected: compare the figures with the file, or reject and upload it again.';

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const rolesOf = (actor: RequestActor): string[] => [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])];

/** `ownUploadAllowed`: the business rule as Administration has it now. */
const decisionGateOf = (actor: RequestActor, uploadedByUserId: string | null, ownUploadAllowed: boolean) =>
  cableImportDecisionGate({ roleCodes: rolesOf(actor), isSectionHead: actor.technicalOfficeSectionHead, ownUploadBlocked: !ownUploadAllowed && uploadedByUserId === actor.id });
const mayAddOwnUpload = () => getAdminSetting<boolean>('cables.approverMayAddOwnUpload');

function assertSignedIn(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The cable import is for the Technical Office.');
}

/** The empty template: the cable, BOM, drum and cable drum sheets, each with its columns. */
export function importTemplateWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const cables = XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS]]);
  cables['!cols'] = IMPORT_CABLE_COLUMNS.map((c) => ({ wch: Math.max(14, c.length + 2) }));
  XLSX.utils.book_append_sheet(wb, cables, IMPORT_CABLES_SHEET);
  const bom = XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]);
  bom['!cols'] = IMPORT_BOM_COLUMNS.map((c) => ({ wch: Math.max(16, c.length + 2) }));
  XLSX.utils.book_append_sheet(wb, bom, IMPORT_BOM_SHEET);
  for (const [name, columns] of [[IMPORT_DRUMS_SHEET, IMPORT_DRUM_COLUMNS], [IMPORT_CABLE_DRUMS_SHEET, IMPORT_CABLE_DRUM_COLUMNS]] as const) {
    const sheet = XLSX.utils.aoa_to_sheet([[...columns]]);
    sheet['!cols'] = columns.map((c) => ({ wch: Math.max(16, c.length + 2) }));
    XLSX.utils.book_append_sheet(wb, sheet, name);
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function assertCanDownloadTemplate(actor: RequestActor) {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
}

/** Every active Technical Office manager (the role, read from the role codes) except the given user. */
export interface UploadedCableImport {
  batchId: string;
  fileName: string;
  rows: number;
  existingMaterials: number;
  managersNotified: number;
  /** What the file held that was not read (columns the template does not know). */
  readNotes: string[];
  /** R13-14.6: the drums staged, and the cables with a drum list staged (left out when there are none). */
  drums?: number;
  cableDrumLists?: number;
}

/** One upload as cell tables: the filled template, or what the C2 files gave (cableImportFiles). */
export interface CableImportSource {
  fileName: string;
  fileHash: string;
  workbook: CableImportWorkbook;
  /** Materials nobody loaded yet, by code, with their description: taken, and added when the cable is approved. Any other unknown code is refused. */
  newMaterials?: ReadonlyMap<string, string>;
  notes?: readonly string[];
  /** Uploaded on a quotation: what the quotation takes from it is written with it, all or nothing. `rowIds` by material number. */
  quotation?: { inquiryId: string; label: string; write: (tx: Prisma.TransactionClient, batchId: string, rowIds: ReadonlyMap<string, string>) => Promise<void> };
}

export async function uploadCableImport(body: { fileName?: unknown; contentBase64?: unknown }, actor: RequestActor): Promise<UploadedCableImport> {
  assertSignedIn(actor);
  if (!canUploadCableImport(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only Technical Office engineers and managers upload a cable import.');
  const fileName = String(body.fileName ?? '').trim().slice(0, 200);
  if (!fileName) throw issue('VALIDATION_FAILED', 'Choose the template file.');
  const bytes = Buffer.from(String(body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (bytes.length === 0) throw issue('VALIDATION_FAILED', 'The file is empty.');
  if (bytes.length > MAX_BYTES) throw issue('VALIDATION_FAILED', 'The file is larger than 8 MB.');
  if (!/\.(xlsx|xlsm|xls)$/i.test(fileName)) throw issue('VALIDATION_FAILED', 'Upload the Excel template (.xlsx).');

  return stageCableImport({ fileName, fileHash: createHash('sha256').update(bytes).digest('hex'), workbook: readCableImportWorkbook(bytes) }, actor);
}

/** Checks the tables and stages their rows as one import. Everything or nothing. The caller has checked who uploads. */
export async function stageCableImport({ fileName, fileHash, workbook, newMaterials, notes, quotation }: CableImportSource, actor: RequestActor): Promise<UploadedCableImport> {
  const cables = readImportCableRows(workbook.cables);
  if (cables.missingColumns.length) {
    throw issue('VALIDATION_FAILED', `The "${IMPORT_CABLES_SHEET}" sheet is missing the column${cables.missingColumns.length > 1 ? 's' : ''}: ${cables.missingColumns.join(', ')}.`, { missingColumns: cables.missingColumns });
  }
  const bom = workbook.bom ? readImportBomLines(workbook.bom) : { missingColumns: [], lines: [] as ImportBomLine[], problems: [] as string[], notes: [] as string[] };
  if (bom.missingColumns.length) {
    throw issue('VALIDATION_FAILED', `The "${IMPORT_BOM_SHEET}" sheet is missing the column${bom.missingColumns.length > 1 ? 's' : ''}: ${bom.missingColumns.join(', ')}.`, { missingColumns: bom.missingColumns });
  }
  const drumSheets = readDrumSheets(workbook);
  const problems = [
    ...mergedCellProblems(workbook.cables, workbook.layout.cables.merges, IMPORT_CABLE_COLUMNS, IMPORT_CABLES_SHEET),
    ...(workbook.bom ? mergedCellProblems(workbook.bom, workbook.layout.bom.merges, IMPORT_BOM_COLUMNS, IMPORT_BOM_SHEET) : []),
    ...cables.problems,
    ...bom.problems,
    ...drumSheets.problems,
  ];
  if (cables.rows.length === 0 && drumSheets.drumRows.length === 0 && drumSheets.listRows.length === 0 && problems.length === 0) {
    throw issue('VALIDATION_FAILED', drumSheets.present ? 'The workbook has no cables and no drums.' : 'The cable sheet has no cables.');
  }

  const prisma = db();
  const numbers = new Set(cables.rows.map((r) => r.materialNumber.toUpperCase()));
  for (const line of bom.lines) if (!numbers.has(line.materialNumber.toUpperCase())) problems.push(`BOM row ${line.sheetRow}: material ${line.materialNumber} is not on the cable sheet.`);
  problems.push(...repeatedBomLineProblems(bom.lines));
  // Every raw material of the BOM must be in the raw material master (a cable cannot be built from a material nobody knows).
  const codes = [...new Set(bom.lines.map((l) => l.rawMaterialCode))];
  const known = codes.length ? new Set((await prisma.rawMaterial.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((r) => r.code)) : new Set<string>();
  for (const line of bom.lines) if (!known.has(line.rawMaterialCode) && newMaterials?.has(line.rawMaterialCode)) line.newMaterial = newMaterials.get(line.rawMaterialCode)!;
  for (const line of bom.lines) if (!known.has(line.rawMaterialCode) && line.newMaterial === undefined) problems.push(`BOM row ${line.sheetRow}: raw material ${line.rawMaterialCode} is not in the raw material master.`);
  // Drum rows that could not be read are already among the problems; the checks against the masters are made only on rows that could.
  const stagedDrums = await stagedDrumRows(prisma, drumSheets.problems.length ? { ...drumSheets, drumRows: [], listRows: [] } : drumSheets, cables.rows.map((r) => r.materialNumber));
  problems.push(...stagedDrums.problems);
  if (problems.length) throw issue('VALIDATION_FAILED', `The workbook was not staged. ${problems.slice(0, 8).join(' ')}${problems.length > 8 ? ` (and ${problems.length - 8} more)` : ''}`, { problems });

  const existing = await prisma.cableMaster.findMany({
    where: { materialNumber: { in: cables.rows.map((r) => r.materialNumber) } },
    select: { materialNumber: true, description: true, family: true, voltage: true, conductor: true, conductorSize: true, cores: true, insulation: true, screen: true, armour: true, sheath: true, standard: true, diameter: true, weight: true },
  });
  // The same number written in another case is the same cable.
  const existingByNumber = new Map(existing.map((e) => [e.materialNumber.toUpperCase(), e]));
  const other = await prisma.cableMaster.findMany({ where: { OR: cables.rows.map((r) => ({ materialNumber: { equals: r.materialNumber, mode: 'insensitive' as const } })) }, select: { materialNumber: true, description: true, family: true, voltage: true, conductor: true, conductorSize: true, cores: true, insulation: true, screen: true, armour: true, sheath: true, standard: true, diameter: true, weight: true } });
  for (const e of other) existingByNumber.set(e.materialNumber.toUpperCase(), e);

  const bomByNumber = new Map<string, ImportBomLine[]>();
  for (const l of bom.lines) bomByNumber.set(l.materialNumber.toUpperCase(), [...(bomByNumber.get(l.materialNumber.toUpperCase()) ?? []), l]);

  // The BOM each existing cable has now (the BOM version in force), so the approver sees what the file's BOM would change line by line.
  const currentBom = await currentBomLinesOf(prisma, [...existingByNumber.values()].map((e) => e.materialNumber).filter((m) => bomByNumber.has(m.toUpperCase())));

  // Always an array, so a batch staged before notes were kept (SQL NULL) can be told apart.
  const readNotes = [
    ...(notes ?? []),
    ...cables.notes,
    ...bom.notes,
    ...drumSheets.notes,
    ...workbook.otherSheets.map((name) => `Sheet "${name}" holds values and was not read.`),
    ...workbook.unreadableSheets.map((name) => `Sheet "${name}" could not be read and was not read.`),
    ...hiddenRowNotes(workbook.cables, workbook.layout.cables.hiddenRows, IMPORT_CABLES_SHEET),
    ...(workbook.bom ? hiddenRowNotes(workbook.bom, workbook.layout.bom.hiddenRows, IMPORT_BOM_SHEET) : []),
  ];

  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.cableImportBatch.create({
      data: {
        fileName,
        fileHash,
        inquiryId: quotation?.inquiryId ?? null,
        uploadedByUserId: actor.id!,
        uploadedByName: actor.name || actor.email || null,
        rowCount: cables.rows.length,
        readNotes,
        // In bulk: a full file of drums and lists must stay inside the transaction's time.
        drumRows: { createMany: { data: stagedDrums.drums } },
        cableDrumRows: { createMany: { data: stagedDrums.lists } },
        rows: {
          create: cables.rows.map((r) => {
            const found = existingByNumber.get(r.materialNumber.toUpperCase());
            const cableChange = found ? proposedChangeOf(r, found as unknown as Record<string, unknown>) : {};
            const bomChange = found ? proposedBomChangeOf(bomByNumber.get(r.materialNumber.toUpperCase()) ?? [], currentBom.get(found.materialNumber.toUpperCase()) ?? []) : {};
            const change = found ? { ...cableChange, ...bomChange } : null;
            return {
              sheetRow: r.sheetRow,
              c2No: r.c2No,
              materialNumber: r.materialNumber,
              designation: r.designation,
              params: r.values as unknown as Prisma.InputJsonValue,
              bom: (bomByNumber.get(r.materialNumber.toUpperCase()) ?? []) as unknown as Prisma.InputJsonValue,
              existingMaterial: Boolean(found),
              proposedChange: change ? (change as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
            };
          }),
        },
      },
    });
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CableImportBatch',
      entityId: created.id,
      action: 'CABLE_IMPORT_UPLOADED',
      newValue: { fileName, rows: cables.rows.length, existingMaterials: existingByNumber.size, ...(stagedDrums.drums.length || stagedDrums.lists.length ? { drums: stagedDrums.drums.length, cableDrumRows: stagedDrums.lists.length } : {}) },
    });
    if (quotation) {
      const rows = await tx.cableImportRow.findMany({ where: { batchId: created.id }, select: { id: true, materialNumber: true } });
      await quotation.write(tx, created.id, new Map(rows.map((r) => [r.materialNumber, r.id])));
    }
    return created;
  }, quotation ? CABLE_IMPORT_APPROVAL_TRANSACTION : undefined);

  // Every active Technical Office manager is told, but not the uploader.
  const managers = await activeCableApprovers(actor.id);
  const listCount = groupByCable(stagedDrums.lists).size;
  const counted = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
  const contents = [
    ...(cables.rows.length || (!stagedDrums.drums.length && !listCount) ? [`${cables.rows.length} cable${cables.rows.length === 1 ? '' : 's'}`] : []),
    ...counted(stagedDrums.drums.length, 'drum', 'drums'),
    ...counted(listCount, 'cable drum list', 'cable drum lists'),
  ].join(', ');
  await tellCableApprovers(actor, {
    title: 'Cable import waiting for approval',
    message: `${actor.name || 'A Technical Office user'} uploaded ${fileName} with ${contents}${quotation ? ` on quotation ${quotation.label}. The quotation goes on meanwhile` : ''}. Open the cable import queue to approve or reject it.`,
    eventCode: 'CABLE_IMPORT_PENDING',
    entityType: 'CableImportBatch',
    entityId: batch.id,
    link: '/internal/technical-office?tab=cable-import',
  }, managers);
  return {
    batchId: batch.id, fileName, rows: cables.rows.length, existingMaterials: cables.rows.filter((r) => existingByNumber.has(r.materialNumber.toUpperCase())).length, managersNotified: managers.length, readNotes,
    ...(stagedDrums.drums.length ? { drums: stagedDrums.drums.length } : {}),
    ...(listCount ? { cableDrumLists: listCount } : {}),
  };
}

/** The stored notes of a batch as sentences. A batch still waiting from before notes were kept says so. */
const readNotesOf = (value: Prisma.JsonValue | null, pending: number): string[] => (Array.isArray(value) ? value.map(String) : pending ? [OLD_READING_NOTE] : []);

export async function listCableImports(actor: RequestActor): Promise<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[]; /** This person may add cables to the Cable Master, their own upload included. */ canAddToMaster: boolean; /** Cables built on a quotation, which goes on meanwhile. */ quotationCables: QuotationCableWaiting[] }> {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const prisma = db();
  // Everything that waits, however old, and the latest decided ones.
  const include = { rows: { orderBy: { sheetRow: 'asc' as const } }, drumRows: true, cableDrumRows: true, inquiry: { select: { id: true, inquiryNumber: true, customerName: true } } };
  const [open, decided] = await Promise.all([
    prisma.cableImportBatch.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'desc' }, include }),
    prisma.cableImportBatch.findMany({ where: { status: { not: 'PENDING_APPROVAL' } }, orderBy: { createdAt: 'desc' }, take: 50, include }),
  ]);
  const batches = [...open, ...decided].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  // A waiting row is shown against what is in force now, read for all batches together.
  const waiting = batches.flatMap((b) => b.rows.filter((r) => r.status === 'PENDING_APPROVAL'));
  const masters = await masterNumbersOf(prisma, waiting.map((r) => r.materialNumber));
  const present = waiting.filter((r) => r.existingMaterial).map((r) => masters.get(r.materialNumber.toUpperCase())).filter((m): m is string => Boolean(m));
  const cables = await comparedCablesOf(prisma, present);
  const currentBom = await currentBomLinesOf(prisma, present);
  const rawMaterials = new Set((await rawMaterialsOf(prisma, waiting.flatMap((r) => stagedBomOf(r.bom).map((l) => l.rawMaterialCode)))).keys());
  const tds = await tdsViewsOf(prisma, batches);
  const drumState = await drumLiveState(prisma, batches);
  const waitingTds = await waitingTdsByRow(prisma, waiting.map((r) => r.id));
  const pending = await pendingMasters(prisma, waiting);
  const stateNow = (r: (typeof waiting)[number]) => {
    const stored = r.proposedChange && typeof r.proposedChange === 'object' ? (r.proposedChange as Record<string, { from: string; to: string }>) : null;
    if (r.status !== 'PENDING_APPROVAL') return { proposedChange: stored };
    const master = masters.get(r.materialNumber.toUpperCase()) ?? null;
    const cable = master ? cables.get(master.toUpperCase()) : undefined;
    const bom = stagedBomOf(r.bom);
    const cannotApprove = [
      ...importApprovalBlockers({ materialNumber: r.materialNumber, existingMaterial: r.existingMaterial, values: stagedValuesOf(r.params), bom }, pending.masterFor(r, master), rawMaterials),
      ...pending.blockers(r),
      ...tdsBlockers(waitingTds.get(r.id) ?? []),
    ];
    const change = r.existingMaterial && cable ? liveImportChange(stagedValuesOf(r.params), bom, { cable, bom: currentBom.get(master!.toUpperCase()) ?? [] }) : null;
    return { proposedChange: change, cannotApprove };
  };
  const ownUploadAllowed = await mayAddOwnUpload();
  const views = batches.map((b): CableImportBatchView => {
    const gate = decisionGateOf(actor, b.uploadedByUserId, ownUploadAllowed);
    const rows = b.rows.map((r): CableImportRowView => ({
      id: r.id, sheetRow: r.sheetRow, materialNumber: r.materialNumber, c2No: r.c2No, designation: r.designation, existingMaterial: r.existingMaterial,
      ...stateNow(r),
      tds: tds.ofRow(r.id),
      bomLines: Array.isArray(r.bom) ? r.bom.length : 0, status: r.status, appliedMaterialNumber: r.appliedMaterialNumber, decisionReason: r.decisionReason,
    }));
    const pendingRows = rows.filter((r) => r.status === 'PENDING_APPROVAL').length;
    const { drums, cableDrums } = drumViewsOf(b, drumState);
    // Everything of the batch that still waits for a decision: cable rows, drum rows and cable drum lists.
    const waitingItems = pendingRows + [...drums, ...cableDrums].filter((x) => x.status === 'PENDING_APPROVAL').length;
    return {
      id: b.id, fileName: b.fileName, uploadedByName: b.uploadedByName, uploadedByYou: b.uploadedByUserId === actor.id, createdAt: b.createdAt.toISOString(), status: b.status,
      decidedByName: b.decidedByName, decidedAt: b.decidedAt ? b.decidedAt.toISOString() : null, decisionReason: b.decisionReason,
      canDecide: gate.allowed && waitingItems > 0,
      quotation: b.inquiry ? { inquiryId: b.inquiry.id, inquiryNumber: b.inquiry.inquiryNumber, customerName: b.inquiry.customerName } : null,
      pendingRows, readNotes: readNotesOf(b.readNotes, waitingItems), rows,
      ...(drums.length ? { drums } : {}),
      ...(cableDrums.length ? { cableDrums } : {}),
      unmatchedTds: tds.unmatchedOf(b),
      canChangeTds: pendingRows > 0 && (b.uploadedByUserId === actor.id || canUploadCableImport(rolesOf(actor))),
    };
  });
  return { quotationCables: await cablesWaitingOnQuotations(prisma), canAddToMaster: ownUploadAllowed && decisionGateOf(actor, null, true).allowed, batches: views, notAppliedChanges: views.flatMap((v) => v.rows).filter((r) => r.status === 'APPROVED_NOT_APPLIED') };
}

/**
 * R13-14.1: what the approver reads before deciding: every template column and every BOM line of each row. A waiting row is compared with
 * the cable and the BOM in force now, a decided one shows what was stored. The same people as the queue; no prices are read.
 */
export async function reviewCableImport(batchId: string, actor: RequestActor): Promise<{ batchId: string; fingerprint: string; rows: ImportRowReview[]; drums?: ImportDrumReview[]; cableDrums?: ImportCableDrumReview[] }> {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const prisma = db();
  const batch = await prisma.cableImportBatch.findUnique({ where: { id: batchId }, select: { id: true, uploadedByUserId: true, rows: { orderBy: { sheetRow: 'asc' } }, drumRows: true, cableDrumRows: true } });
  if (!batch) throw issue('NOT_FOUND', 'That import was not found.');
  const { masters, cables, currentBom, tdsByRow, fingerprint } = await batchLiveState(prisma, batch.rows);
  // A code only a stored change still names (a line removed by a decided row) has no description to show.
  const descriptions = await rawMaterialsOf(prisma, [...batch.rows.flatMap((r) => stagedBomOf(r.bom).map((l) => l.rawMaterialCode)), ...[...currentBom.values()].flat().map((l) => l.rawMaterialCode)]);
  const rawMaterials = new Set(descriptions.keys());
  const pending = await pendingMasters(prisma, batch.rows);
  const drumState = await drumLiveState(prisma, [batch]);
  const { drums, cableDrums } = drumReviewsOf(batch, drumState);
  return {
    batchId: batch.id,
    fingerprint: joinFingerprints(fingerprint, drumFingerprint(batch, drumState)),
    ...(drums.length ? { drums } : {}),
    ...(cableDrums.length ? { cableDrums } : {}),
    rows: batch.rows.map((r) => {
      const master = masters.get(r.materialNumber.toUpperCase()) ?? null;
      const cable = r.existingMaterial && master ? cables.get(master.toUpperCase()) : undefined;
      const row = buildImportRowReview(
        {
          id: r.id, materialNumber: r.materialNumber, existingMaterial: r.existingMaterial, status: r.status,
          values: stagedValuesOf(r.params), bom: stagedBomOf(r.bom),
          proposedChange: r.proposedChange && typeof r.proposedChange === 'object' ? (r.proposedChange as Record<string, { from: string; to: string }>) : null,
        },
        cable ? { cable, bom: currentBom.get(master!.toUpperCase()) ?? [] } : null,
        descriptions,
        pending.masterFor(r, master),
        rawMaterials,
      );
      const files = tdsByRow.get(r.id) ?? [];
      const tdsWhy = [...(r.status === 'PENDING_APPROVAL' ? pending.blockers(r) : []), ...tdsBlockers(files)].map((why) => `Cannot be approved: ${why}`);
      return {
        ...row,
        ...(tdsWhy.length ? { blockers: [...(row.blockers ?? []), ...tdsWhy] } : {}),
        ...(r.status === 'PENDING_APPROVAL' ? { tds: files.map((f) => ({ id: f.id, fileName: f.fileName, matchedBy: f.matchedBy })) } : {}),
      };
    }),
  };
}

/** The cable rows' fingerprint, followed by the drum rows' one when the batch has any. */
const joinFingerprints = (cables: string, drums: string | null): string => (drums ? `${cables}.${drums}` : cables);

function reasonText(value: unknown): string {
  const checked = validateEnglishOnlyText(value, 'Reason');
  if (checked.ok === false) throw issue('VALIDATION_FAILED', checked.message);
  const text = checked.value.trim();
  if (text.length > 500) throw issue('VALIDATION_FAILED', 'Reason can have at most 500 characters.');
  return text;
}

export interface CableImportDecision {
  batchId: string;
  status: string;
  approved: number;
  rejected: number;
  createdCables: string[];
  /** Always empty now (kept for older callers): a change to an existing cable becomes its next version. */
  notApplied: string[];
  /** R13-10A: the cables that got a new version from this decision (versionNo null: the file changed nothing). */
  versioned: Array<{ materialNumber: string; versionNo: number | null; changedFields: string[] }>;
  /** R13-14.2: the TDS files approved (or rejected) with these rows. */
  tdsFiles: number;
  /** R13-14.6: the drums written (new and changed), the cables whose drum list was approved, and what was rejected. Left out when none. */
  drumsCreated?: string[];
  drumsUpdated?: string[];
  drumRows?: number;
  cableDrumLists?: string[];
  rejectedDrumRows?: number;
  rejectedCableDrumLists?: number;
  /** Cables whose BOM the approver corrected, with the version the correction became. */
  corrected?: Array<{ materialNumber: string; versionNo: number }>;
  /** Materials that came with the BOM files and were added without a price. */
  newMaterials?: string[];
}

/**
 * Approve or reject a batch, or only some of its rows (`rowIds`). The role is checked first; a rejection
 * needs a reason. Approving a new material creates the cable and its BOM; approving a change to an existing material writes the next
 * version of that cable (the earlier version is kept, closed, with its BOM).
 */
export async function decideCableImport(batchId: string, body: { decision?: unknown; reason?: unknown; rowIds?: unknown; /** BOMs corrected by the approver (bomEdit.ts). */ edits?: unknown }, actor: RequestActor, opts: { rematchInquiryIds?: readonly string[]; /** The review the approver read (the screen's approval always says). */ fingerprint?: string } = {}): Promise<CableImportDecision> {
  assertSignedIn(actor);
  const prisma = db();
  const batch = await prisma.cableImportBatch.findUnique({ where: { id: batchId }, select: { id: true, uploadedByUserId: true, uploadedByName: true, fileName: true } });
  if (!batch) throw issue('NOT_FOUND', 'That import was not found.');
  const gate = decisionGateOf(actor, batch.uploadedByUserId, await mayAddOwnUpload());
  if (!gate.allowed) throw issue('UNAUTHORIZED', gate.reason!);
  const decision = String(body.decision ?? '').toUpperCase();
  if (decision !== 'APPROVE' && decision !== 'REJECT') throw issue('VALIDATION_FAILED', 'Choose Approve or Reject.');
  const reason = decision === 'REJECT' ? reasonText(body.reason) : body.reason ? reasonText(body.reason) : '';
  if (decision === 'REJECT' && !reason) throw issue('VALIDATION_FAILED', 'Say why you reject it: a reason is needed.');
  const wanted = Array.isArray(body.rowIds) ? new Set((body.rowIds as unknown[]).map(String)) : null;
  const edited = decision === 'APPROVE' ? readBomEdits(body.edits) : { ok: true as const, edits: [] };
  if (edited.ok === false) throw issue('VALIDATION_FAILED', edited.error);

  /** The drums written, for the in-memory audit trail once the transaction has gone through. */
  let drumRecords: Array<{ action: 'CREATE' | 'UPDATE'; drum: unknown; drumCode: string }> = [];
  const result = await prisma.$transaction(async (tx) => {
    // The batch is locked, so two managers deciding at once cannot both apply the same row.
    await tx.$queryRaw`SELECT id FROM "CableImportBatch" WHERE id = ${batchId} FOR UPDATE`;
    const rows = await tx.cableImportRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL', ...(wanted ? { id: { in: [...wanted] } } : {}) }, orderBy: { sheetRow: 'asc' } });
    const drumRows = await tx.cableImportDrumRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL', ...(wanted ? { id: { in: [...wanted] } } : {}) }, orderBy: { sheetRow: 'asc' } });
    // A cable's drum list is decided whole: picking any of its rows picks them all.
    const allListRows = await tx.cableImportCableDrumRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL' }, orderBy: { sheetRow: 'asc' } });
    const listRows = wanted ? [...groupByCable(allListRows).values()].filter((list) => list.some((r) => wanted.has(r.id))).flat() : allListRows;
    if (rows.length === 0 && drumRows.length === 0 && listRows.length === 0) throw issue('INVALID_STATE', wanted ? 'None of those rows is waiting for a decision.' : 'Nothing in this import is waiting for a decision.');
    const out: CableImportDecision = { batchId, status: 'PENDING_APPROVAL', approved: 0, rejected: 0, createdCables: [], notApplied: [], versioned: [], tdsFiles: 0 };
    const now = new Date();
    const stamp = { decidedByUserId: actor.id, decidedByName: actor.name || actor.email || null, decidedAt: now, decisionReason: reason || null };
    const approver = { id: actor.id ?? null, name: actor.name || actor.email || null };
    const listCount = groupByCable(listRows).size;
    if (decision === 'REJECT') {
      await tx.cableImportRow.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: 'REJECTED', ...stamp } });
      out.rejected = rows.length;
      out.tdsFiles = await rejectRowTds(tx, rows.map((r) => r.id), stamp);
      if (drumRows.length) {
        await tx.cableImportDrumRow.updateMany({ where: { id: { in: drumRows.map((r) => r.id) } }, data: { status: 'REJECTED', ...stamp } });
        out.rejectedDrumRows = drumRows.length;
      }
      if (listRows.length) {
        await tx.cableImportCableDrumRow.updateMany({ where: { id: { in: listRows.map((r) => r.id) } }, data: { status: 'REJECTED', ...stamp } });
        out.rejectedCableDrumLists = listCount;
      }
    } else {
      // The batch is locked; then the cables of its rows, always in the same order, so nobody changes them until this is done.
      const held = [...new Set((await masterNumbersOf(tx, [...rows.filter((r) => r.existingMaterial), ...listRows].map((r) => r.materialNumber))).values())];
      if (held.length) await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" IN (${Prisma.join(held)}) ORDER BY "materialNumber" FOR NO KEY UPDATE`;
      await lockDrums(tx, [...drumRows, ...listRows].map((r) => r.drumCode));
      /** The BOM in force of each cable as the fingerprint check read it, by upper-case material number. */
      let seenBom: Map<string, CurrentBomLine[]> | null = null;
      // The whole import: what the approver saw, and what a drum list may rest on.
      const all = await tx.cableImportRow.findMany({ where: { batchId }, select: { id: true, status: true, materialNumber: true, existingMaterial: true, params: true } });
      const whole = { rows: all, drumRows: await tx.cableImportDrumRow.findMany({ where: { batchId } }), cableDrumRows: await tx.cableImportCableDrumRow.findMany({ where: { batchId } }) };
      if (opts.fingerprint !== undefined) {
        const live = await batchLiveState(tx, all);
        const [seenCables] = opts.fingerprint.split('.');
        if (live.fingerprint !== seenCables) throw issue('CONFLICT', CHANGED_SINCE_SEEN_MESSAGE);
        if (joinFingerprints(live.fingerprint, drumFingerprint(whole, await drumLiveState(tx, [whole]))) !== opts.fingerprint) throw issue('CONFLICT', DRUMS_CHANGED_SINCE_SEEN_MESSAGE);
        seenBom = live.currentBom;
      }
      // Every row is checked before anything is written, with the same rules and words as the review.
      const masters = await masterNumbersOf(tx, rows.map((r) => r.materialNumber));
      const rawMaterials = new Set((await rawMaterialsOf(tx, rows.flatMap((r) => stagedBomOf(r.bom).map((l) => l.rawMaterialCode)))).keys());
      const tds = await waitingTdsByRow(tx, rows.map((r) => r.id));
      const pending = await pendingMasters(tx, rows);
      const refused = rows.flatMap((row) => {
        const master = masters.get(row.materialNumber.toUpperCase()) ?? null;
        return [
          ...importApprovalBlockers({ materialNumber: row.materialNumber, existingMaterial: row.existingMaterial, values: stagedValuesOf(row.params), bom: stagedBomOf(row.bom) }, pending.masterFor(row, master), rawMaterials),
          ...pending.blockers(row),
          ...tdsBlockers(tds.get(row.id) ?? []),
        ]
          .map((why) => `Row ${row.sheetRow} (${row.materialNumber}) cannot be approved: ${why}`);
      });
      refused.push(...(await drumApprovalRefusals(tx, whole, drumRows, listRows, rows.map((r) => r.materialNumber))));
      if (refused.length) throw issue('CONFLICT', `Nothing was approved. ${refused.slice(0, 5).join(' ')}${refused.length > 5 ? ` (and ${refused.length - 5} more)` : ''}`, { problems: refused });
      out.newMaterials = await addNewMaterials(tx, rows, actor, batchId);
      for (const row of rows.filter((r) => r.existingMaterial)) {
        // Never in place: the cable gets its next version, with the approver and the batch on it. The Cable Master's own number is used.
        const materialNumber = masters.get(row.materialNumber.toUpperCase())!;
        // A BOM can be written without the cable's lock: it is compared once more just before this cable is written.
        if (seenBom) {
          const key = materialNumber.toUpperCase();
          const nowBom = (await currentBomLinesOf(tx, [materialNumber])).get(key);
          if (bomSignature(nowBom) !== bomSignature(seenBom.get(key))) throw issue('CONFLICT', CHANGED_SINCE_SEEN_MESSAGE);
        }
        const applied = await applyImportRowToExistingCable(tx, { ...row, materialNumber }, approver, { fileName: batch.fileName });
        await followApprovedProposal(tx, row.id, materialNumber);
        await tx.cableImportRow.update({ where: { id: row.id }, data: { status: 'APPROVED_APPLIED', appliedMaterialNumber: materialNumber, ...stamp } });
        const files = (tds.get(row.id) ?? []).map((file) => ({ file, materialNumber }));
        await approveRowTds(tx, files, stamp);
        out.tdsFiles += files.length;
        out.versioned.push({ materialNumber, versionNo: applied.versionNo, changedFields: applied.changedFields });
      }
      const fresh = rows.filter((r) => !r.existingMaterial);
      await publishQuotationCables(tx, fresh.filter((r) => pending.isOwn(r)), actor);
      await createImportedCables(tx, fresh.filter((r) => !pending.isOwn(r)), actor, batch.fileName);
      if (fresh.length) {
        const ids = fresh.map((r) => r.id);
        await tx.cableImportRow.updateMany({ where: { id: { in: ids } }, data: { status: 'APPROVED_APPLIED', ...stamp } });
        await tx.$executeRaw`UPDATE "CableImportRow" SET "appliedMaterialNumber" = "materialNumber" WHERE "id" IN (${Prisma.join(ids)})`;
      }
      const freshFiles = fresh.flatMap((r) => (tds.get(r.id) ?? []).map((file) => ({ file, materialNumber: r.materialNumber })));
      await approveRowTds(tx, freshFiles, stamp);
      out.tdsFiles += freshFiles.length;
      out.createdCables = fresh.map((r) => r.materialNumber);
      out.approved = rows.length;
      // After the TDS, which is of the design as it was uploaded.
      if (edited.edits.length) out.corrected = await applyBomEdits(tx, edited.edits, rows.map((r) => ({ ...r, materialNumber: masters.get(r.materialNumber.toUpperCase()) ?? r.materialNumber })), approver, actor, batch.fileName);
      // After the cables: a list may name a cable or a drum this same decision brings.
      if (drumRows.length) {
        const written = await approveDrumRows(tx, drumRows, batch, approver);
        drumRecords = written.records;
        await tx.cableImportDrumRow.updateMany({ where: { id: { in: drumRows.map((r) => r.id) } }, data: { status: 'APPROVED_APPLIED', ...stamp } });
        Object.assign(out, { drumRows: drumRows.length, drumsCreated: written.created, drumsUpdated: written.updated });
      }
      if (listRows.length) {
        out.cableDrumLists = await approveCableDrumLists(tx, listRows, batch, approver, now);
        await tx.cableImportCableDrumRow.updateMany({ where: { id: { in: listRows.map((r) => r.id) } }, data: { status: 'APPROVED_APPLIED', ...stamp } });
      }
    }
    const countOf = async (status: Array<'PENDING_APPROVAL' | 'APPROVED_APPLIED' | 'APPROVED_NOT_APPLIED'>) =>
      (await tx.cableImportRow.count({ where: { batchId, status: { in: status } } })) +
      (await tx.cableImportDrumRow.count({ where: { batchId, status: { in: status } } })) +
      (await tx.cableImportCableDrumRow.count({ where: { batchId, status: { in: status } } }));
    if ((await countOf(['PENDING_APPROVAL'])) === 0) {
      const approvedAny = await countOf(['APPROVED_APPLIED', 'APPROVED_NOT_APPLIED']);
      out.status = approvedAny > 0 ? 'APPROVED' : 'REJECTED';
      await tx.cableImportBatch.update({ where: { id: batchId }, data: { status: approvedAny > 0 ? 'APPROVED' : 'REJECTED', decidedByUserId: actor.id, decidedByName: actor.name || actor.email || null, decidedAt: now, decisionReason: reason || null } });
    }
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CableImportBatch',
      entityId: batchId,
      action: decision === 'APPROVE' ? 'CABLE_IMPORT_APPROVED' : 'CABLE_IMPORT_REJECTED',
      newValue: {
        fileName: batch.fileName, rows: rows.map((r) => r.materialNumber), reason: reason || null, createdCables: out.createdCables, newVersions: out.versioned, ...(out.corrected?.length ? { corrected: out.corrected } : {}), tdsFiles: out.tdsFiles,
        ...(drumRows.length ? { drums: drumRows.map((r) => r.drumCode), drumsCreated: out.drumsCreated, drumsUpdated: out.drumsUpdated } : {}),
        ...(listRows.length ? { cableDrumLists: [...groupByCable(listRows).values()].map((l) => ({ materialNumber: l[0].materialNumber, drums: l.map((r) => ({ drumCode: r.drumCode, lengthM: Number(r.lengthM), isDefault: r.isDefault })) })) } : {}),
      },
    });
    return out;
  }, CABLE_IMPORT_APPROVAL_TRANSACTION);

  for (const r of drumRecords) appendAudit({ actorId: actor.id, actorName: actor.name || actor.email, entity: 'DrumMaster', entityId: r.drumCode, action: r.action, newValue: r.drum });
  if (result.corrected?.length) await tellDesignChanged(edited.edits.map((e) => e.rowId), result.corrected.map((c) => c.materialNumber), actor);
  const drumCount = result.drumRows ?? result.rejectedDrumRows ?? 0;
  const listsDecided = result.cableDrumLists?.length ?? result.rejectedCableDrumLists ?? 0;
  const drumWords = `${drumCount ? `, ${drumCount} drum${drumCount === 1 ? '' : 's'}` : ''}${listsDecided ? `, ${listsDecided} cable drum list${listsDecided === 1 ? '' : 's'}` : ''}`;
  await createUserNotification({
    userAccountId: batch.uploadedByUserId,
    title: decision === 'APPROVE' ? 'Cable import approved' : 'Cable import rejected',
    message: `${batch.fileName}: ${result.approved} approved, ${result.rejected} rejected, ${result.tdsFiles} TDS file${result.tdsFiles === 1 ? '' : 's'}${drumWords}${reason ? `. Reason: ${reason}` : ''}.`,
    eventCode: decision === 'APPROVE' ? 'CABLE_IMPORT_APPROVED' : 'CABLE_IMPORT_REJECTED',
    entityType: 'CableImportBatch',
    entityId: batchId,
    link: '/internal/technical-office?tab=cable-import',
  });
  // New cables (or new versions of a cable) are in the library now: the open proposals are worked out again (after this answer) and the ones that changed are marked.
  if (result.createdCables.length || result.versioned.some((v) => v.versionNo != null)) scheduleRematchAfterImport(actor, opts.rematchInquiryIds ? { inquiryIds: opts.rematchInquiryIds } : {});
  return result;
}

/**
 * Rows approved before cable versions existed (APPROVED_NOT_APPLIED) become the next version of their cable, in approval order, keeping the
 * approver and the batch. Safe to run again: a row is applied once (its status changes in the same transaction). Run by
 * `scripts/applyHeldCableImportRows.ts` after the cable versions migration.
 */
export async function applyHeldCableImportRows(): Promise<Array<{ materialNumber: string; versionNo: number | null; approvedBy: string | null }>> {
  const prisma = db();
  const held = await prisma.cableImportRow.findMany({ where: { status: 'APPROVED_NOT_APPLIED' }, orderBy: [{ decidedAt: 'asc' }, { sheetRow: 'asc' }], select: { id: true } });
  const done: Array<{ materialNumber: string; versionNo: number | null; approvedBy: string | null }> = [];
  for (const { id } of held) {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CableImportRow" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.cableImportRow.findUnique({ where: { id }, include: { batch: { select: { fileName: true } } } });
      if (!row || row.status !== 'APPROVED_NOT_APPLIED') return;
      const materialNumber = (await masterNumbersOf(tx, [row.materialNumber])).get(row.materialNumber.toUpperCase()) ?? row.materialNumber;
      const applied = await applyImportRowToExistingCable(tx, { ...row, materialNumber }, { id: row.decidedByUserId, name: row.decidedByName }, { fileName: row.batch.fileName });
      await tx.cableImportRow.update({ where: { id }, data: { status: 'APPROVED_APPLIED', appliedMaterialNumber: materialNumber } });
      await appendServerAuditTx(tx, {
        actorId: row.decidedByUserId ?? undefined,
        actorName: row.decidedByName ?? undefined,
        entity: 'CableImportBatch',
        entityId: row.batchId,
        action: 'CABLE_IMPORT_ROW_APPLIED_AS_VERSION',
        newValue: { materialNumber: row.materialNumber, versionNo: applied.versionNo, changedFields: applied.changedFields },
      });
      done.push({ materialNumber: row.materialNumber, versionNo: applied.versionNo, approvedBy: row.decidedByName });
    });
  }
  return done;
}
