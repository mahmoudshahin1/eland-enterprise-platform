/** What the import queue shows about TDS files (R13-14.2), read for all its batches together. */
import type { Prisma } from '@prisma/client';
import type { CableImportTdsView, CableImportUnmatchedTds } from '../../domain/cableLibrary/cableImport';
import { matchTdsFile } from '../../domain/cableLibrary/tdsFileMatch';

interface Batch {
  id: string;
  rows: ReadonlyArray<{ id: string; status: string; materialNumber: string; c2No: string | null; appliedMaterialNumber: string | null }>;
}

export async function tdsViewsOf(db: Prisma.TransactionClient, batches: readonly Batch[]) {
  const ids = batches.map((b) => b.id);
  const [files, approved] = await Promise.all([
    db.cableImportTds.findMany({ where: { batchId: { in: ids }, status: { not: 'REMOVED' } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
    db.cableTds.findMany({ where: { sourceBatchId: { in: ids } }, include: { cableVersion: { select: { versionNo: true } } } }),
  ]);
  const approvedKey = (batchId: string, storedFileId: string, materialNumber: string) => JSON.stringify([batchId, storedFileId, materialNumber]);
  const approvedBy = new Map(approved.map((a) => [approvedKey(a.sourceBatchId, a.storedFileId, a.cableMaterialNumber), a]));
  const appliedTo = new Map(batches.flatMap((b) => b.rows.map((r) => [r.id, r.appliedMaterialNumber] as const)));
  const byRow = new Map<string, CableImportTdsView[]>();
  for (const f of files) {
    if (!f.rowId) continue;
    const done = f.status === 'APPROVED' ? approvedBy.get(approvedKey(f.batchId, f.storedFileId, appliedTo.get(f.rowId) ?? '')) : undefined;
    byRow.set(f.rowId, [...(byRow.get(f.rowId) ?? []), {
      id: f.id, fileName: f.fileName, status: f.status, uploadedByName: f.uploadedByName,
      ...(done ? { approved: { byName: done.approvedByName, at: done.approvedAt.toISOString(), versionNo: done.cableVersion.versionNo } } : {}),
    }]);
  }
  return {
    ofRow: (rowId: string): CableImportTdsView[] => byRow.get(rowId) ?? [],
    unmatchedOf: (batch: Batch): CableImportUnmatchedTds[] => {
      const waiting = batch.rows.filter((r) => r.status === 'PENDING_APPROVAL');
      return files
        .filter((f) => f.batchId === batch.id && !f.rowId)
        .map((f) => ({ id: f.id, fileName: f.fileName, why: matchTdsFile(f.fileName, waiting).why ?? 'No cable has been chosen for it.' }));
    },
  };
}
