/**
 * What an approval or a rejection does with the TDS files of its rows (R13-14.2), inside the same transaction as the rows.
 */
import type { CableImportTds, Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface TdsDecisionStamp {
  decidedByUserId: string | null | undefined;
  decidedByName: string | null;
  decidedAt: Date;
  decisionReason: string | null;
}

/** The TDS files waiting on each of these rows, by row id. */
export async function waitingTdsByRow(tx: Tx, rowIds: readonly string[]): Promise<Map<string, CableImportTds[]>> {
  const out = new Map<string, CableImportTds[]>();
  if (rowIds.length === 0) return out;
  const files = await tx.cableImportTds.findMany({ where: { rowId: { in: [...rowIds] }, status: 'PENDING_APPROVAL' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  for (const f of files) out.set(f.rowId!, [...(out.get(f.rowId!) ?? []), f]);
  return out;
}

/** Why the TDS files of a row stop its approval by this person (`approverId` null: only what stops anybody). */
export function tdsBlockers(files: ReadonlyArray<{ fileName: string; uploadedByUserId: string }>, approverId: string | null | undefined): string[] {
  const out: string[] = [];
  if (files.length > 1) out.push(`It has ${files.length} TDS files (${files.map((f) => f.fileName).join(', ')}). Remove all but one.`);
  if (approverId && files.some((f) => f.uploadedByUserId === approverId)) out.push('You uploaded its TDS, so another Technical Office manager has to approve it.');
  return out;
}

/**
 * Each file becomes the CURRENT TDS of the cable version in force now, after its row was applied (the new version, or the unchanged current
 * one). An earlier current TDS of that same version is kept, superseded.
 */
export async function approveRowTds(tx: Tx, items: ReadonlyArray<{ file: CableImportTds; materialNumber: string }>, stamp: TdsDecisionStamp): Promise<void> {
  if (items.length === 0) return;
  const versions = await tx.cableVersion.findMany({ where: { cableMaterialNumber: { in: items.map((i) => i.materialNumber) }, validTo: null }, select: { id: true, cableMaterialNumber: true } });
  const versionOf = new Map(versions.map((v) => [v.cableMaterialNumber, v.id]));
  await tx.cableTds.updateMany({ where: { cableVersionId: { in: versions.map((v) => v.id) }, status: 'CURRENT' }, data: { status: 'SUPERSEDED', supersededAt: stamp.decidedAt } });
  await tx.cableTds.createMany({
    data: items.map(({ file, materialNumber }) => ({
      cableMaterialNumber: materialNumber,
      cableVersionId: versionOf.get(materialNumber)!,
      storedFileId: file.storedFileId,
      fileName: file.fileName,
      uploadedByUserId: file.uploadedByUserId,
      uploadedByName: file.uploadedByName,
      approvedById: stamp.decidedByUserId ?? null,
      approvedByName: stamp.decidedByName,
      approvedAt: stamp.decidedAt,
      sourceBatchId: file.batchId,
    })),
  });
  await tx.cableImportTds.updateMany({ where: { id: { in: items.map((i) => i.file.id) } }, data: { status: 'APPROVED', ...stamp } });
}

/** Rejecting a row rejects its TDS files. Returns how many. */
export async function rejectRowTds(tx: Tx, rowIds: readonly string[], stamp: TdsDecisionStamp): Promise<number> {
  const { count } = await tx.cableImportTds.updateMany({ where: { rowId: { in: [...rowIds] }, status: 'PENDING_APPROVAL' }, data: { status: 'REJECTED', ...stamp } });
  return count;
}
