/**
 * The cable import (R13-9, D6): an engineer uploads the Excel template, the rows are STAGED, and a Technical Office manager approves or
 * rejects them. Staged rows live in their own tables, so they are in no quotation, no costing and no search until approved.
 *
 *   importTemplateWorkbook   the empty template
 *   uploadCableImport        read (cableImportWorkbook), validate (a missing column is refused by name), stage as PENDING_APPROVAL, tell every active TO manager
 *   listCableImports         the queue: what waits, what was decided, and whether the viewer may decide each batch
 *   reviewCableImport        every column and every BOM line of each row of one batch, for the approver
 *   decideCableImport        approve or reject a batch or some of its rows; roles and "not your own upload" are checked here
 *
 * An approved NEW material becomes a cable (with its BOM). An approved change to an EXISTING material is never applied in place: it becomes
 * the next VERSION of that cable (R13-10A, cableImportApply). Rows approved before versions existed (APPROVED_NOT_APPLIED) are applied by
 * applyHeldCableImportRows. The Import Center's own C2 staging is untouched.
 */
import { createHash } from 'node:crypto';
import * as XLSX from 'xlsx';
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { getPrisma } from '../db';
import { appendServerAuditTx } from '../serverAudit';
import { createUserNotification } from '../userNotificationService';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import { normalizeBomStage } from '../../domain/customCableBom';
import {
  IMPORT_BOM_COLUMNS, IMPORT_BOM_SHEET, IMPORT_CABLE_COLUMNS, IMPORT_CABLES_SHEET, TO_MANAGER_ROLE, repeatedBomLineProblems, cableImportDecisionGate, canSeeCableImports,
  canUploadCableImport, proposedBomChangeOf, proposedChangeOf, readImportBomLines, readImportCableRows, type CableImportBatchView, type CableImportRowView, type CurrentBomLine, type ImportBomLine,
} from '../../domain/cableLibrary/cableImport';
import { buildImportRowReview, type ImportRowReview } from '../../domain/cableLibrary/cableImportReview';
import { readCableImportWorkbook } from './cableImportWorkbook';
import { scheduleRematchAfterImport } from './cableProposalService';
import { applyImportRowToExistingCable, recordFirstBomVersionOfNewCable, IMPORT_BATCH_PREFIX } from './cableImportApply';
import { setCableVersionContext } from '../cableVersions/cableVersionContext';

const MAX_BYTES = 8 * 1024 * 1024;

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const rolesOf = (actor: RequestActor): string[] => [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])];

function assertSignedIn(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The cable import is for the Technical Office.');
}

/** The empty template: the cable sheet with its columns and the BOM sheet with its columns. */
export function importTemplateWorkbook(): Buffer {
  const wb = XLSX.utils.book_new();
  const cables = XLSX.utils.aoa_to_sheet([[...IMPORT_CABLE_COLUMNS]]);
  cables['!cols'] = IMPORT_CABLE_COLUMNS.map((c) => ({ wch: Math.max(14, c.length + 2) }));
  XLSX.utils.book_append_sheet(wb, cables, IMPORT_CABLES_SHEET);
  const bom = XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS]]);
  bom['!cols'] = IMPORT_BOM_COLUMNS.map((c) => ({ wch: Math.max(16, c.length + 2) }));
  XLSX.utils.book_append_sheet(wb, bom, IMPORT_BOM_SHEET);
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function assertCanDownloadTemplate(actor: RequestActor) {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
}

/** Every active Technical Office manager (the role, read from the role codes) except the given user. */
async function activeManagers(exceptUserId?: string): Promise<Array<{ id: string }>> {
  return db().userAccount.findMany({
    where: { isActive: true, isLocked: false, status: 'ACTIVE', userType: 'internal', roles: { some: { role: { code: TO_MANAGER_ROLE } } }, ...(exceptUserId ? { id: { not: exceptUserId } } : {}) },
    select: { id: true },
  });
}

export interface UploadedCableImport {
  batchId: string;
  fileName: string;
  rows: number;
  existingMaterials: number;
  managersNotified: number;
  /** What the file held that was not read (columns the template does not know). */
  readNotes: string[];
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

  const workbook = readCableImportWorkbook(bytes);
  const cables = readImportCableRows(workbook.cables);
  if (cables.missingColumns.length) {
    throw issue('VALIDATION_FAILED', `The "${IMPORT_CABLES_SHEET}" sheet is missing the column${cables.missingColumns.length > 1 ? 's' : ''}: ${cables.missingColumns.join(', ')}.`, { missingColumns: cables.missingColumns });
  }
  const bom = workbook.bom ? readImportBomLines(workbook.bom) : { missingColumns: [], lines: [] as ImportBomLine[], problems: [] as string[], notes: [] as string[] };
  if (bom.missingColumns.length) {
    throw issue('VALIDATION_FAILED', `The "${IMPORT_BOM_SHEET}" sheet is missing the column${bom.missingColumns.length > 1 ? 's' : ''}: ${bom.missingColumns.join(', ')}.`, { missingColumns: bom.missingColumns });
  }
  const problems = [...cables.problems, ...bom.problems];
  if (cables.rows.length === 0 && problems.length === 0) throw issue('VALIDATION_FAILED', 'The cable sheet has no cables.');

  const prisma = db();
  const numbers = new Set(cables.rows.map((r) => r.materialNumber.toUpperCase()));
  for (const line of bom.lines) if (!numbers.has(line.materialNumber.toUpperCase())) problems.push(`BOM row ${line.sheetRow}: material ${line.materialNumber} is not on the cable sheet.`);
  problems.push(...repeatedBomLineProblems(bom.lines));
  // Every raw material of the BOM must be in the raw material master (a cable cannot be built from a material nobody knows).
  const codes = [...new Set(bom.lines.map((l) => l.rawMaterialCode))];
  const known = codes.length ? new Set((await prisma.rawMaterial.findMany({ where: { code: { in: codes } }, select: { code: true } })).map((r) => r.code)) : new Set<string>();
  for (const line of bom.lines) if (!known.has(line.rawMaterialCode)) problems.push(`BOM row ${line.sheetRow}: raw material ${line.rawMaterialCode} is not in the raw material master.`);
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

  const readNotes = [...cables.notes, ...bom.notes];

  const batch = await prisma.$transaction(async (tx) => {
    const created = await tx.cableImportBatch.create({
      data: {
        fileName,
        fileHash: createHash('sha256').update(bytes).digest('hex'),
        uploadedByUserId: actor.id!,
        uploadedByName: actor.name || actor.email || null,
        rowCount: cables.rows.length,
        readNotes: readNotes.length ? readNotes : Prisma.JsonNull,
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
      newValue: { fileName, rows: cables.rows.length, existingMaterials: existingByNumber.size },
    });
    return created;
  });

  // Every active Technical Office manager is told (the uploader is left out when they are one: they cannot decide their own file).
  const managers = await activeManagers(actor.id);
  for (const m of managers) {
    await createUserNotification({
      userAccountId: m.id,
      title: 'Cable import waiting for approval',
      message: `${actor.name || 'A Technical Office user'} uploaded ${fileName} with ${cables.rows.length} cable${cables.rows.length === 1 ? '' : 's'}. Open the cable import queue to approve or reject it.`,
      eventCode: 'CABLE_IMPORT_PENDING',
      entityType: 'CableImportBatch',
      entityId: batch.id,
      link: '/internal/technical-office?tab=cable-import',
    });
  }
  return { batchId: batch.id, fileName, rows: cables.rows.length, existingMaterials: cables.rows.filter((r) => existingByNumber.has(r.materialNumber.toUpperCase())).length, managersNotified: managers.length, readNotes };
}

/** The stored notes of a batch as sentences (a batch uploaded before notes were kept has none). */
export const readNotesOf = (value: Prisma.JsonValue | null): string[] => (Array.isArray(value) ? value.map(String) : []);

export async function listCableImports(actor: RequestActor): Promise<{ batches: CableImportBatchView[]; notAppliedChanges: CableImportRowView[] }> {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const batches = await db().cableImportBatch.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: { rows: { orderBy: { sheetRow: 'asc' } } } });
  const views = batches.map((b): CableImportBatchView => {
    const gate = cableImportDecisionGate({ roleCodes: rolesOf(actor), userId: actor.id, uploadedByUserId: b.uploadedByUserId });
    const rows = b.rows.map((r): CableImportRowView => ({
      id: r.id, sheetRow: r.sheetRow, materialNumber: r.materialNumber, c2No: r.c2No, designation: r.designation, existingMaterial: r.existingMaterial,
      proposedChange: r.proposedChange && typeof r.proposedChange === 'object' ? (r.proposedChange as Record<string, { from: string; to: string }>) : null,
      bomLines: Array.isArray(r.bom) ? r.bom.length : 0, status: r.status, appliedMaterialNumber: r.appliedMaterialNumber, decisionReason: r.decisionReason,
    }));
    const pending = rows.filter((r) => r.status === 'PENDING_APPROVAL').length;
    return {
      id: b.id, fileName: b.fileName, uploadedByName: b.uploadedByName, uploadedByYou: b.uploadedByUserId === actor.id, createdAt: b.createdAt.toISOString(), status: b.status,
      decidedByName: b.decidedByName, decidedAt: b.decidedAt ? b.decidedAt.toISOString() : null, decisionReason: b.decisionReason,
      canDecide: gate.allowed && pending > 0,
      // The reason is only worth saying to someone who holds the manager role; for others the buttons are not there at all.
      cannotDecideBecause: !gate.allowed && rolesOf(actor).includes(TO_MANAGER_ROLE) ? gate.reason : null,
      pendingRows: pending, readNotes: readNotesOf(b.readNotes), rows,
    };
  });
  return { batches: views, notAppliedChanges: views.flatMap((v) => v.rows).filter((r) => r.status === 'APPROVED_NOT_APPLIED') };
}

/**
 * R13-14.1: what the approver reads before deciding: every template column and every BOM line of each row. A waiting row is compared with
 * the cable and the BOM in force now, a decided one shows what was stored. The same people as the queue; no prices are read.
 */
export async function reviewCableImport(batchId: string, actor: RequestActor): Promise<{ batchId: string; rows: ImportRowReview[] }> {
  assertSignedIn(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const prisma = db();
  const batch = await prisma.cableImportBatch.findUnique({ where: { id: batchId }, select: { id: true, rows: { orderBy: { sheetRow: 'asc' } } } });
  if (!batch) throw issue('NOT_FOUND', 'That import was not found.');
  const waiting = batch.rows.filter((r) => r.status === 'PENDING_APPROVAL' && r.existingMaterial).map((r) => r.materialNumber);
  const cables = waiting.length
    ? await prisma.cableMaster.findMany({
        where: { materialNumber: { in: waiting, mode: 'insensitive' } },
        select: { materialNumber: true, itemCode: true, description: true, family: true, voltage: true, conductor: true, conductorSize: true, cores: true, insulation: true, screen: true, armour: true, sheath: true, standard: true, diameter: true, weight: true },
      })
    : [];
  const cableByNumber = new Map(cables.map((c) => [c.materialNumber.toUpperCase(), c]));
  const currentBom = await currentBomLinesOf(prisma, cables.map((c) => c.materialNumber));
  const bomOf = (value: Prisma.JsonValue | null): ImportBomLine[] => (Array.isArray(value) ? (value as unknown as ImportBomLine[]) : []);
  const codes = [...new Set([...batch.rows.flatMap((r) => bomOf(r.bom).map((l) => l.rawMaterialCode)), ...[...currentBom.values()].flat().map((l) => l.rawMaterialCode)])];
  // A code only a stored change still names (a line removed by a decided row) has no description to show.
  const materials = codes.length ? await prisma.rawMaterial.findMany({ where: { code: { in: codes } }, select: { code: true, description: true } }) : [];
  const descriptions = new Map(materials.map((m) => [m.code, m.description]));
  return {
    batchId: batch.id,
    rows: batch.rows.map((r) => {
      const found = cableByNumber.get(r.materialNumber.toUpperCase());
      return buildImportRowReview(
        {
          id: r.id, materialNumber: r.materialNumber, existingMaterial: r.existingMaterial, status: r.status,
          values: (r.params ?? {}) as Record<string, string | undefined>, bom: bomOf(r.bom),
          proposedChange: r.proposedChange && typeof r.proposedChange === 'object' ? (r.proposedChange as Record<string, { from: string; to: string }>) : null,
        },
        found ? { cable: found as unknown as Record<string, unknown>, bom: currentBom.get(found.materialNumber.toUpperCase()) ?? [] } : null,
        descriptions,
      );
    }),
  };
}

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
}

/**
 * Approve or reject a batch, or only some of its rows (`rowIds`). The role and "not your own upload" are checked first; a rejection
 * needs a reason. Approving a new material creates the cable and its BOM; approving a change to an existing material writes the next
 * version of that cable (the earlier version is kept, closed, with its BOM).
 */
export async function decideCableImport(batchId: string, body: { decision?: unknown; reason?: unknown; rowIds?: unknown }, actor: RequestActor, opts: { rematchInquiryIds?: readonly string[] } = {}): Promise<CableImportDecision> {
  assertSignedIn(actor);
  const prisma = db();
  const batch = await prisma.cableImportBatch.findUnique({ where: { id: batchId }, select: { id: true, uploadedByUserId: true, fileName: true } });
  if (!batch) throw issue('NOT_FOUND', 'That import was not found.');
  const gate = cableImportDecisionGate({ roleCodes: rolesOf(actor), userId: actor.id, uploadedByUserId: batch.uploadedByUserId });
  if (!gate.allowed) throw issue('UNAUTHORIZED', gate.reason!);
  const decision = String(body.decision ?? '').toUpperCase();
  if (decision !== 'APPROVE' && decision !== 'REJECT') throw issue('VALIDATION_FAILED', 'Choose Approve or Reject.');
  const reason = decision === 'REJECT' ? reasonText(body.reason) : body.reason ? reasonText(body.reason) : '';
  if (decision === 'REJECT' && !reason) throw issue('VALIDATION_FAILED', 'Say why you reject it: a reason is needed.');
  const wanted = Array.isArray(body.rowIds) ? new Set((body.rowIds as unknown[]).map(String)) : null;

  const result = await prisma.$transaction(async (tx) => {
    // The batch is locked, so two managers deciding at once cannot both apply the same row.
    await tx.$queryRaw`SELECT id FROM "CableImportBatch" WHERE id = ${batchId} FOR UPDATE`;
    const rows = await tx.cableImportRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL', ...(wanted ? { id: { in: [...wanted] } } : {}) }, orderBy: { sheetRow: 'asc' } });
    if (rows.length === 0) throw issue('INVALID_STATE', wanted ? 'None of those rows is waiting for a decision.' : 'Nothing in this import is waiting for a decision.');
    const out: CableImportDecision = { batchId, status: 'PENDING_APPROVAL', approved: 0, rejected: 0, createdCables: [], notApplied: [], versioned: [] };
    const now = new Date();
    for (const row of rows) {
      const stamp = { decidedByUserId: actor.id, decidedByName: actor.name || actor.email || null, decidedAt: now, decisionReason: reason || null };
      if (decision === 'REJECT') {
        await tx.cableImportRow.update({ where: { id: row.id }, data: { status: 'REJECTED', ...stamp } });
        out.rejected += 1;
        continue;
      }
      if (row.existingMaterial) {
        // Never in place: the cable gets its next version, with the approver and the batch on it.
        const applied = await applyImportRowToExistingCable(tx, row, { id: actor.id ?? null, name: actor.name || actor.email || null }, { fileName: batch.fileName });
        await tx.cableImportRow.update({ where: { id: row.id }, data: { status: 'APPROVED_APPLIED', appliedMaterialNumber: row.materialNumber, ...stamp } });
        out.versioned.push({ materialNumber: row.materialNumber, versionNo: applied.versionNo, changedFields: applied.changedFields });
      } else {
        await setCableVersionContext(tx, { by: actor.name || actor.email || null, reason: `Cable import ${batch.fileName} approved`, batch: `${IMPORT_BATCH_PREFIX}${row.batchId}` });
        const created = await applyNewCable(tx, row, actor);
        await tx.cableImportRow.update({ where: { id: row.id }, data: { status: 'APPROVED_APPLIED', appliedMaterialNumber: created, ...stamp } });
        out.createdCables.push(created);
      }
      out.approved += 1;
    }
    const pending = await tx.cableImportRow.count({ where: { batchId, status: 'PENDING_APPROVAL' } });
    if (pending === 0) {
      const approvedAny = await tx.cableImportRow.count({ where: { batchId, status: { in: ['APPROVED_APPLIED', 'APPROVED_NOT_APPLIED'] } } });
      out.status = approvedAny > 0 ? 'APPROVED' : 'REJECTED';
      await tx.cableImportBatch.update({ where: { id: batchId }, data: { status: approvedAny > 0 ? 'APPROVED' : 'REJECTED', decidedByUserId: actor.id, decidedByName: actor.name || actor.email || null, decidedAt: now, decisionReason: reason || null } });
    }
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CableImportBatch',
      entityId: batchId,
      action: decision === 'APPROVE' ? 'CABLE_IMPORT_APPROVED' : 'CABLE_IMPORT_REJECTED',
      newValue: { fileName: batch.fileName, rows: rows.map((r) => r.materialNumber), reason: reason || null, createdCables: out.createdCables, newVersions: out.versioned },
    });
    return out;
  });

  await createUserNotification({
    userAccountId: batch.uploadedByUserId,
    title: decision === 'APPROVE' ? 'Cable import approved' : 'Cable import rejected',
    message: `${batch.fileName}: ${result.approved} approved, ${result.rejected} rejected${reason ? `. Reason: ${reason}` : ''}.`,
    eventCode: decision === 'APPROVE' ? 'CABLE_IMPORT_APPROVED' : 'CABLE_IMPORT_REJECTED',
    entityType: 'CableImportBatch',
    entityId: batchId,
    link: '/internal/technical-office?tab=cable-import',
  });
  // New cables (or new versions of a cable) are in the library now: the open proposals are worked out again (after this answer) and the ones that changed are marked.
  if (result.createdCables.length || result.versioned.some((v) => v.versionNo != null)) scheduleRematchAfterImport(actor, opts.rematchInquiryIds ? { inquiryIds: opts.rematchInquiryIds } : {});
  return result;
}

type Tx = Prisma.TransactionClient;

/** The lines of the BOM version in force (the highest approved or published one) of each cable, by upper-case material number. */
export async function currentBomLinesOf(prisma: ReturnType<typeof db>, materials: string[]): Promise<Map<string, CurrentBomLine[]>> {
  const out = new Map<string, CurrentBomLine[]>();
  if (materials.length === 0) return out;
  const versions = await prisma.bomVersion.findMany({ where: { cableMaterialNumber: { in: materials }, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { cableMaterialNumber: true, versionNo: true } });
  const inForce = new Map<string, number>();
  for (const v of versions) if (!inForce.has(v.cableMaterialNumber)) inForce.set(v.cableMaterialNumber, v.versionNo);
  const lines = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { in: materials }, status: 'ACTIVE' }, select: { cableMaterialNumber: true, rawMaterialCode: true, processStage: true, consumption: true, uom: true, bomVersion: true } });
  for (const l of lines) {
    // A cable with no approved version row keeps its legacy BOM (version 1).
    if (l.bomVersion !== (inForce.get(l.cableMaterialNumber) ?? 1)) continue;
    const key = l.cableMaterialNumber.toUpperCase();
    out.set(key, [...(out.get(key) ?? []), { rawMaterialCode: l.rawMaterialCode, processStage: l.processStage, consumption: Number(l.consumption), uom: l.uom }]);
  }
  return out;
}

async function applyNewCable(tx: Tx, row: { materialNumber: string; designation: string; c2No: string | null; params: Prisma.JsonValue; bom: Prisma.JsonValue; batchId: string }, actor: RequestActor): Promise<string> {
  const clash = await tx.cableMaster.findFirst({ where: { materialNumber: { equals: row.materialNumber, mode: 'insensitive' } }, select: { materialNumber: true } });
  if (clash) throw issue('CONFLICT', `Material number ${clash.materialNumber} entered the Cable Master after the file was uploaded. Upload the file again.`);
  const v = (row.params ?? {}) as Record<string, string>;
  const num = (s: string | undefined) => {
    const n = Number(String(s ?? '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  await tx.cableMaster.create({
    data: {
      materialNumber: row.materialNumber,
      itemCode: row.c2No || row.materialNumber,
      customerCode: 'GLOBAL',
      description: row.designation,
      family: v.Family || null,
      voltage: v.Voltage || null,
      conductor: v.Conductor || null,
      conductorSize: v['Size mm2'] || null,
      cores: v.Cores || null,
      insulation: v.Insulation || null,
      screen: v.Screen || null,
      armour: v.Armour || null,
      sheath: v.Sheath || null,
      standard: v.Standard || null,
      diameter: new Prisma.Decimal(num(v['Outer Diameter mm'])),
      weight: new Prisma.Decimal(num(v['Weight kg/km'])),
      uom: 'M',
      approvalStatus: 'APPROVED',
      visibilityScope: 'GLOBAL',
      sourceBatch: `CABLE_IMPORT:${row.batchId}`,
      createdBy: actor.name || actor.email || null,
      updatedBy: actor.name || actor.email || null,
    },
  });
  const lines = Array.isArray(row.bom) ? (row.bom as unknown as ImportBomLine[]) : [];
  if (lines.length) {
    await tx.cableBomLine.createMany({
      data: lines.map((l) => ({
        cableMaterialNumber: row.materialNumber,
        rawMaterialCode: l.rawMaterialCode,
        consumption: new Prisma.Decimal(l.consumption),
        uom: String(l.uom).toLowerCase(),
        bomVersion: 1,
        processStage: normalizeBomStage(l.processStage),
        sourceBatch: `CABLE_IMPORT:${row.batchId}`,
      })),
    });
    await recordFirstBomVersionOfNewCable(tx, row.materialNumber);
  }
  return row.materialNumber;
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
      const applied = await applyImportRowToExistingCable(tx, row, { id: row.decidedByUserId, name: row.decidedByName }, { fileName: row.batch.fileName });
      await tx.cableImportRow.update({ where: { id }, data: { status: 'APPROVED_APPLIED', appliedMaterialNumber: row.materialNumber } });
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
