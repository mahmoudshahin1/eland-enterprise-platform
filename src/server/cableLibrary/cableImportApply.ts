/**
 * R13-10A: an approved import row for a cable that is already in the Cable Master becomes the NEXT VERSION of that cable (never an
 * overwrite): the design and weight the file states are written, the database closes the old version and opens the new one, and a changed BOM
 * becomes the next BOM version that the new cable version uses. The approver and the batch go on the version.
 */
import { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';
import { normalizeBomStage } from '../../domain/customCableBom';
import { importChangeForExistingCable, sameImportBom, type ImportBomLine } from '../../domain/cableLibrary/cableImport';
import { setCableVersionContext } from '../cableVersions/cableVersionContext';
import { ensureFirstBomVersion, nextBomVersionNo } from '../cableVersions/bomVersionEnsure';

type Tx = Prisma.TransactionClient;

export interface StagedImportRow {
  materialNumber: string;
  batchId: string;
  params: Prisma.JsonValue;
  bom: Prisma.JsonValue;
}

export interface AppliedImportChange {
  materialNumber: string;
  /** The version the cable has now (null when the file changed nothing). */
  versionNo: number | null;
  changedFields: string[];
  bomVersionNo: number | null;
}

export const IMPORT_BATCH_PREFIX = 'CABLE_IMPORT:';

export async function applyImportRowToExistingCable(
  tx: Tx,
  row: StagedImportRow,
  approver: { name: string | null; id: string | null },
  note: { fileName: string }
): Promise<AppliedImportChange> {
  const locked = await tx.$queryRaw<Array<{ materialNumber: string }>>`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${row.materialNumber} FOR UPDATE`;
  if (locked.length === 0) throw issue('CONFLICT', `Cable ${row.materialNumber} is no longer in the Cable Master.`);
  const existing = await tx.cableMaster.findUniqueOrThrow({ where: { materialNumber: row.materialNumber } });
  const values = (row.params ?? {}) as Record<string, string | undefined>;
  const change = importChangeForExistingCable(values, existing as unknown as Record<string, unknown>);

  // The BOM: only when the file gives lines and they differ from the BOM the cable has now.
  const fileLines = Array.isArray(row.bom) ? (row.bom as unknown as ImportBomLine[]) : [];
  let newBomVersion: { id: string; versionNo: number } | null = null;
  if (fileLines.length > 0) {
    const first = await ensureFirstBomVersion(tx, row.materialNumber);
    const currentNo = (await tx.bomVersion.findFirst({ where: { cableMaterialNumber: row.materialNumber, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }))?.versionNo ?? first?.versionNo ?? null;
    const currentLines = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: row.materialNumber, ...(currentNo != null ? { bomVersion: currentNo } : {}) } });
    const differs = !sameImportBom(
      currentLines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom, processStage: String(l.processStage ?? '') })),
      fileLines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: l.consumption, uom: l.uom, processStage: normalizeBomStage(l.processStage) as string }))
    );
    if (differs) {
      const versionNo = await nextBomVersionNo(tx, row.materialNumber);
      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const created = await tx.bomVersion.create({
        data: {
          cableMaterialNumber: row.materialNumber,
          versionNo,
          label: `Import ${note.fileName}`,
          status: 'APPROVED',
          // From today: a costing dated before today keeps the earlier BOM, one dated today or later reads this one.
          effectiveFrom: today,
          source: 'CABLE_IMPORT',
          sourceJobId: row.batchId,
          approvedById: approver.id,
          approvedAt: new Date(),
        },
        select: { id: true, versionNo: true },
      });
      await tx.cableBomLine.createMany({
        data: fileLines.map((l) => ({
          cableMaterialNumber: row.materialNumber,
          rawMaterialCode: l.rawMaterialCode,
          consumption: new Prisma.Decimal(l.consumption),
          uom: String(l.uom).toLowerCase(),
          bomVersion: versionNo,
          processStage: normalizeBomStage(l.processStage),
          sourceBatch: `${IMPORT_BATCH_PREFIX}${row.batchId}`,
        })),
      });
      newBomVersion = created;
    }
  }

  if (change.changedFields.length === 0 && !newBomVersion) {
    return { materialNumber: row.materialNumber, versionNo: null, changedFields: [], bomVersionNo: null };
  }

  const what = [...change.changedFields, ...(newBomVersion ? ['BOM'] : [])].join(', ');
  await setCableVersionContext(tx, {
    by: approver.name,
    reason: `Cable import ${note.fileName} approved: ${what}`.slice(0, 500),
    batch: `${IMPORT_BATCH_PREFIX}${row.batchId}`,
    bomVersionId: newBomVersion?.id ?? null,
  });
  if (change.changedFields.length > 0) {
    const data: Prisma.CableMasterUpdateInput = { updatedBy: approver.name };
    for (const [field, value] of Object.entries(change.data)) (data as Record<string, unknown>)[field] = field === 'diameter' || field === 'weight' ? new Prisma.Decimal(value as number) : value;
    await tx.cableMaster.update({ where: { materialNumber: row.materialNumber }, data });
  } else {
    // Only the BOM changed: the cable's own columns are the same, so the next version is opened directly.
    await tx.$queryRaw`SELECT r13_open_next_cable_version(c) FROM "CableMaster" c WHERE c."materialNumber" = ${row.materialNumber}`;
  }
  const now = await tx.cableVersion.findFirstOrThrow({ where: { cableMaterialNumber: row.materialNumber, validTo: null }, select: { versionNo: true } });
  return { materialNumber: row.materialNumber, versionNo: now.versionNo, changedFields: change.changedFields, bomVersionNo: newBomVersion?.versionNo ?? null };
}

/**
 * The legacy master-data BOM import (a BOM sheet) for a cable that already has a BOM: the same lines change nothing (a file loaded again);
 * different lines become the NEXT BOM version, never an edit of the lines in place (a quotation may use them). Lines of the file have no
 * process stage, so the comparison ignores the stage. Returns what happened, for the batch's report.
 */
export async function applyLegacyBomToExistingCable(
  tx: Tx,
  material: string,
  fileLines: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string }>,
  batch: { id: string; fileName: string },
  approver: { name: string | null; id: string | null }
): Promise<{ outcome: 'UNCHANGED' | 'NEW_VERSION'; bomVersionNo: number | null }> {
  const first = await ensureFirstBomVersion(tx, material);
  const currentNo = (await tx.bomVersion.findFirst({ where: { cableMaterialNumber: material, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }))?.versionNo ?? first?.versionNo ?? null;
  const current = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: material, status: 'ACTIVE', ...(currentNo != null ? { bomVersion: currentNo } : {}) } });
  const total = (lines: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string }>) => {
    const sums = new Map<string, number>();
    for (const l of lines) {
      const key = `${String(l.rawMaterialCode).trim().toUpperCase()}|${String(l.uom).trim().toLowerCase()}`;
      sums.set(key, (sums.get(key) ?? 0) + Number(l.consumption));
    }
    return sums;
  };
  const a = total(current.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom })));
  const b = total(fileLines);
  const same = a.size === b.size && [...b].every(([k, v]) => Math.abs((a.get(k) ?? NaN) - v) < 1e-6);
  if (same) return { outcome: 'UNCHANGED', bomVersionNo: null };
  const applied = await applyImportRowToExistingCable(
    tx,
    {
      materialNumber: material,
      batchId: batch.id,
      params: {} as Prisma.JsonValue,
      bom: fileLines.map((l, i) => ({ sheetRow: i + 1, materialNumber: material, rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: String(l.uom).toLowerCase(), processStage: '' })) as unknown as Prisma.JsonValue,
    },
    approver,
    { fileName: batch.fileName }
  );
  return { outcome: 'NEW_VERSION', bomVersionNo: applied.bomVersionNo };
}

/** A new material: its BOM lines are version 1, written down as a BomVersion the cable's first version uses. */
export async function recordFirstBomVersionOfNewCable(tx: Tx, materialNumber: string): Promise<void> {
  const first = await ensureFirstBomVersion(tx, materialNumber);
  if (first) await tx.cableVersion.updateMany({ where: { cableMaterialNumber: materialNumber, bomVersionId: null }, data: { bomVersionId: first.id } });
}
