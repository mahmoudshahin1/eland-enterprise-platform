/**
 * The TDS PDFs of a cable import (R13-14.2): added one at a time, matched to a cable of the batch by the file name or by a person, removed
 * (never hard-deleted), and opened by the Technical Office. They are approved or rejected with their row (cableImportTdsApproval).
 * Every change locks the batch, as the decision does, so a file is never added under an approval that is running.
 */
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { getPrisma } from '../db';
import { appendServerAuditTx } from '../serverAudit';
import { deleteUnusedStoredFile, readStoredFile, writeStoredFile } from '../fileStorage';
import { canSeeCableImports, canUploadCableImport } from '../../domain/cableLibrary/cableImport';
import { matchTdsFile } from '../../domain/cableLibrary/tdsFileMatch';
import { isPdf } from '../../domain/urgentRequest';

export const TDS_MAX_BYTES = 10 * 1024 * 1024;
export const TDS_MAX_PER_BATCH = 2000;

type Tx = Prisma.TransactionClient;

export interface AddedImportTds {
  id: string;
  fileName: string;
  rowId: string | null;
  /** Why it is not matched. */
  why: string | null;
  /** The same file was already there: nothing changed. */
  unchanged: boolean;
}

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const rolesOf = (actor: RequestActor): string[] => [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])];
const nameOf = (actor: RequestActor) => actor.name || actor.email || null;

function assertInternal(actor: RequestActor) {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'The cable import is for the Technical Office.');
}

/** The batch, for someone who may add, match or remove its files: its uploader, or a Technical Office engineer or manager. */
async function batchToChange(batchId: string, actor: RequestActor) {
  assertInternal(actor);
  const batch = await db().cableImportBatch.findUnique({ where: { id: batchId }, select: { id: true, fileName: true, uploadedByUserId: true } });
  if (!batch) throw issue('NOT_FOUND', 'That import was not found.');
  if (batch.uploadedByUserId !== actor.id && !canUploadCableImport(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office changes the TDS files of an import.');
  return batch;
}

async function lockedWaitingRows(tx: Tx, batchId: string) {
  await tx.$queryRaw`SELECT id FROM "CableImportBatch" WHERE id = ${batchId} FOR UPDATE`;
  const rows = await tx.cableImportRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL' }, select: { id: true, materialNumber: true, c2No: true }, orderBy: { sheetRow: 'asc' } });
  if (rows.length === 0) throw issue('INVALID_STATE', 'Nothing in this import is waiting for a decision, so its TDS files are not changed.');
  return rows;
}

async function audit(tx: Tx, actor: RequestActor, batchId: string, action: string, value: Record<string, unknown>) {
  const tdsFiles = await tx.cableImportTds.count({ where: { batchId, status: { not: 'REMOVED' } } });
  await appendServerAuditTx(tx, { actorId: actor.id, actorName: actor.name || actor.email, entity: 'CableImportBatch', entityId: batchId, action, newValue: { ...value, tdsFiles } });
}

/** The name as it is kept: no character a file system reads as something else, the extension kept when it is cut. */
function safeFileName(value: unknown): string {
  const name = String(value ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim();
  if (name.length <= 150) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).slice(0, 10) : '';
  return name.slice(0, 150 - ext.length) + ext;
}

export async function addImportTds(batchId: string, body: { fileName?: unknown; contentBase64?: unknown }, actor: RequestActor): Promise<AddedImportTds> {
  await batchToChange(batchId, actor);
  const fileName = safeFileName(body.fileName);
  if (!fileName) throw issue('VALIDATION_FAILED', 'Choose a PDF file.');
  const bytes = Buffer.from(String(body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (bytes.length > TDS_MAX_BYTES) throw issue('VALIDATION_FAILED', `${fileName} is larger than 10 MB.`);
  if (!isPdf(bytes)) throw issue('VALIDATION_FAILED', `${fileName} is not a PDF file.`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const stored = await writeStoredFile(actor, { fileName, mimeType: 'application/pdf', content: bytes });
  let kept = false;
  try {
    const result = await db().$transaction(async (tx): Promise<AddedImportTds> => {
      const rows = await lockedWaitingRows(tx, batchId);
      const match = matchTdsFile(fileName, rows);
      // The same bytes for the same cable (or, not matched, under the same name) change nothing.
      const same = await tx.cableImportTds.findFirst({ where: { batchId, sha256, status: 'PENDING_APPROVAL', ...(match.rowId ? { rowId: match.rowId } : { fileName }) } });
      if (same) return { id: same.id, fileName: same.fileName, rowId: same.rowId, why: same.rowId ? null : match.why, unchanged: true };
      if ((await tx.cableImportTds.count({ where: { batchId, status: { not: 'REMOVED' } } })) >= TDS_MAX_PER_BATCH) {
        throw issue('VALIDATION_FAILED', `An import takes at most ${TDS_MAX_PER_BATCH} TDS files.`);
      }
      const made = await tx.cableImportTds.create({
        data: { batchId, storedFileId: stored.id, fileName, sha256, rowId: match.rowId, matchedBy: match.rowId ? 'FILE_NAME' : null, uploadedByUserId: actor.id!, uploadedByName: nameOf(actor) },
      });
      await audit(tx, actor, batchId, 'CABLE_IMPORT_TDS_ADDED', { fileName, rowId: match.rowId });
      return { id: made.id, fileName, rowId: match.rowId, why: match.why, unchanged: false };
    }, { maxWait: 15_000, timeout: 30_000 });
    kept = !result.unchanged;
    return result;
  } finally {
    if (!kept) await deleteUnusedStoredFile(stored.id);
  }
}

async function waitingFile(tx: Tx, batchId: string, tdsId: string) {
  const file = await tx.cableImportTds.findFirst({ where: { id: tdsId, batchId, status: 'PENDING_APPROVAL' } });
  if (!file) throw issue('NOT_FOUND', 'That TDS file is not waiting in this import.');
  return file;
}

/** A person says which cable of the batch a file belongs to. */
export async function matchImportTds(batchId: string, tdsId: string, body: { rowId?: unknown }, actor: RequestActor): Promise<{ id: string; rowId: string }> {
  await batchToChange(batchId, actor);
  const rowId = String(body.rowId ?? '');
  return db().$transaction(async (tx) => {
    const rows = await lockedWaitingRows(tx, batchId);
    if (!rows.some((r) => r.id === rowId)) throw issue('VALIDATION_FAILED', 'Choose a waiting cable of this import.');
    const file = await waitingFile(tx, batchId, tdsId);
    if (await tx.cableImportTds.findFirst({ where: { batchId, rowId, sha256: file.sha256, status: 'PENDING_APPROVAL', id: { not: tdsId } } })) {
      throw issue('CONFLICT', 'That cable already has this file.');
    }
    await tx.cableImportTds.update({ where: { id: tdsId }, data: { rowId, matchedBy: 'PERSON' } });
    await audit(tx, actor, batchId, 'CABLE_IMPORT_TDS_MATCHED', { fileName: file.fileName, rowId });
    return { id: tdsId, rowId };
  });
}

export async function removeImportTds(batchId: string, tdsId: string, actor: RequestActor): Promise<{ id: string }> {
  await batchToChange(batchId, actor);
  return db().$transaction(async (tx) => {
    await lockedWaitingRows(tx, batchId);
    const file = await waitingFile(tx, batchId, tdsId);
    await tx.cableImportTds.update({ where: { id: tdsId }, data: { status: 'REMOVED', decidedByUserId: actor.id, decidedByName: nameOf(actor), decidedAt: new Date() } });
    await audit(tx, actor, batchId, 'CABLE_IMPORT_TDS_REMOVED', { fileName: file.fileName, rowId: file.rowId });
    return { id: tdsId };
  });
}

/** The PDF itself: the Technical Office only. A removed file is no longer opened. */
export async function readImportTds(batchId: string, tdsId: string, actor: RequestActor): Promise<{ fileName: string; content: Buffer }> {
  assertInternal(actor);
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const file = await db().cableImportTds.findFirst({ where: { id: tdsId, batchId, status: { not: 'REMOVED' } }, select: { fileName: true, storedFileId: true } });
  if (!file) throw issue('NOT_FOUND', 'That TDS file was not found.');
  const { content } = await readStoredFile(actor, file.storedFileId);
  return { fileName: file.fileName, content };
}
