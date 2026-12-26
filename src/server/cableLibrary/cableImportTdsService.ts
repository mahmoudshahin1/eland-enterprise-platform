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
import { matchTdsFile, tdsSquash, withoutInvisible, TDS_MAX_BYTES, type TdsMasterCable } from '../../domain/cableLibrary/tdsFileMatch';
import { isPdf } from '../../domain/urgentRequest';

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
  const rows = await tx.cableImportRow.findMany({ where: { batchId, status: 'PENDING_APPROVAL' }, select: { id: true }, orderBy: { sheetRow: 'asc' } });
  if (rows.length === 0) throw issue('INVALID_STATE', 'Nothing in this import is waiting for a decision, so its TDS files are not changed.');
  return rows;
}

async function audit(tx: Tx, actor: RequestActor, batchId: string, action: string, value: Record<string, unknown>) {
  const tdsFiles = await tx.cableImportTds.count({ where: { batchId, status: { not: 'REMOVED' } } });
  await appendServerAuditTx(tx, { actorId: actor.id, actorName: actor.name || actor.email, entity: 'CableImportBatch', entityId: batchId, action, newValue: { ...value, tdsFiles } });
}

/** The longest name kept, in bytes: a file system limits one name to 255. */
const NAME_BYTES = 180;

/** The name with nothing a file system or the store reads as something else: no path mark, no "..", no broken or invisible character. Not yet cut. */
function cleanFileName(value: unknown): string {
  return withoutInvisible(String(value ?? '')).replace(/\p{Surrogate}/gu, '_').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\.{2,}/g, '.').trim();
}

/** The name as it is kept: the extension stays when it is cut. */
function cutFileName(name: string): string {
  if (Buffer.byteLength(name) <= NAME_BYTES) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot).slice(0, 10) : '';
  const kept = [...name.slice(0, name.length - ext.length)];
  while (Buffer.byteLength(kept.join('') + ext) > NAME_BYTES) kept.pop();
  return (kept.join('').replace(/\.+$/, '') + ext).replace(/\.{2,}/g, '.');
}

/** The cables of the Cable Master whose Material No. or item code (C2) stands somewhere in this name. */
export async function masterNumbersInName(tx: Pick<Tx, '$queryRaw'>, fileName: string): Promise<TdsMasterCable[]> {
  const name = tdsSquash(fileName);
  return tx.$queryRaw<TdsMasterCable[]>`SELECT "materialNumber", "itemCode" FROM "CableMaster"
    WHERE strpos(${name}, nullif(btrim(regexp_replace(upper("materialNumber"), '[[:space:]_-]+', ' ', 'g')), '')) > 0
       OR strpos(${name}, nullif(btrim(regexp_replace(upper("itemCode"), '[[:space:]_-]+', ' ', 'g')), '')) > 0`;
}

export async function addImportTds(batchId: string, body: { fileName?: unknown; contentBase64?: unknown }, actor: RequestActor): Promise<AddedImportTds> {
  await batchToChange(batchId, actor);
  const fullName = cleanFileName(body.fileName);
  if (!fullName) throw issue('VALIDATION_FAILED', 'Choose a PDF file.');
  const fileName = cutFileName(fullName);
  const bytes = Buffer.from(String(body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, ''), 'base64');
  if (bytes.length > TDS_MAX_BYTES) throw issue('VALIDATION_FAILED', `${fileName} is larger than 10 MB.`);
  if (!isPdf(bytes)) throw issue('VALIDATION_FAILED', `${fileName} is not a PDF file.`);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const stored = await writeStoredFile(actor, { fileName, mimeType: 'application/pdf', content: bytes });
  let kept = false;
  try {
    const result = await db().$transaction(async (tx): Promise<AddedImportTds> => {
      await lockedWaitingRows(tx, batchId);
      // Matched on the name as it came, before it is cut, against every row of the import whatever its state.
      const rows = await tx.cableImportRow.findMany({ where: { batchId }, select: { id: true, materialNumber: true, c2No: true, status: true }, orderBy: { sheetRow: 'asc' } });
      const match = matchTdsFile(fullName, rows, await masterNumbersInName(tx, fullName));
      // The same bytes for the same cable (or, not matched, under the same name) change nothing.
      const same = await tx.cableImportTds.findFirst({ where: { batchId, sha256, status: 'PENDING_APPROVAL', ...(match.rowId ? { rowId: match.rowId } : { fileName }) } });
      if (same) return { id: same.id, fileName: same.fileName, rowId: same.rowId, why: same.rowId ? null : match.why, unchanged: true };
      if ((await tx.cableImportTds.count({ where: { batchId, status: { not: 'REMOVED' } } })) >= TDS_MAX_PER_BATCH) {
        throw issue('VALIDATION_FAILED', `An import takes at most ${TDS_MAX_PER_BATCH} TDS files.`);
      }
      const made = await tx.cableImportTds.create({
        data: { batchId, storedFileId: stored.id, fileName, sha256, rowId: match.rowId, matchedBy: match.rowId ? 'FILE_NAME' : null, unmatchedReason: match.why, uploadedByUserId: actor.id!, uploadedByName: nameOf(actor) },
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
    await tx.cableImportTds.update({ where: { id: tdsId }, data: { rowId, matchedBy: 'PERSON', unmatchedReason: null } });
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
