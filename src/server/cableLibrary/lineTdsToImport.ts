/**
 * The TDS of a line whose cable still waits for the Cable Master goes with that cable: the same PDF is staged on its import row, so the
 * approval that adds the cable and its BOM adds its TDS too, and the next quotation that chooses the cable shows it.
 * The line's last upload is the one that counts: an earlier waiting file of the row is removed, because two of them stop the approval.
 */
import { createHash } from 'node:crypto';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { addImportTds, matchImportTds, removeImportTds } from './cableImportTdsService';

async function waitingRowOf(lineId: string) {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const line = await prisma.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { cableImportRow: { select: { id: true, batchId: true, status: true } } } });
  const row = line?.cableImportRow;
  if (row?.status !== 'PENDING_APPROVAL') return null;
  const files = await prisma.cableImportTds.findMany({ where: { rowId: row.id, status: 'PENDING_APPROVAL' }, select: { id: true, sha256: true } });
  return { ...row, files };
}

/** False when the line's cable is not waiting for the Cable Master: then there is nothing to stage. */
export async function stageLineTds(lineId: string, file: { fileName?: unknown; contentBase64?: unknown }, actor: RequestActor): Promise<boolean> {
  const row = await waitingRowOf(lineId);
  if (!row) return false;
  const staged = await addImportTds(row.batchId, file, actor);
  if (staged.rowId !== row.id && !row.files.some((f) => f.id === staged.id)) await matchImportTds(row.batchId, staged.id, { rowId: row.id }, actor);
  for (const earlier of row.files) if (earlier.id !== staged.id) await removeImportTds(row.batchId, earlier.id, actor);
  return true;
}

/** The TDS taken off a line does not go into the Cable Master either. Another file of the row stays. */
export async function unstageLineTds(lineId: string, content: Uint8Array | null | undefined, actor: RequestActor): Promise<void> {
  if (!content) return;
  const row = await waitingRowOf(lineId);
  const sha256 = createHash('sha256').update(content).digest('hex');
  for (const f of row?.files ?? []) if (f.sha256 === sha256) await removeImportTds(row!.batchId, f.id, actor);
}
