/**
 * R13-10A, O50 (decided 23 Dec): an edit of a BOM that a quotation or an earlier cable version used is never made in place. The scrap edit
 * (Costing) and the BOM governance edit write the NEXT BOM version instead, as the cable import does: the lines of the used version are
 * copied (the source lines and the governed lines), the edit is applied to the copy, the new BOM version is APPROVED from today, and the
 * cable gets its next version reading it. A BOM nobody used yet is still edited in place (nothing depends on it).
 *
 * `bomVersionForEdit` returns the version number the caller must apply its edit at: the same number, or the new one.
 */
import { Prisma } from '@prisma/client';
import { setCableVersionContext } from './cableVersionContext';
import { ensureFirstBomVersion, nextBomVersionNo } from './bomVersionEnsure';
import { bomVersionIsUsed } from './bomUseGuard';

type Tx = Prisma.TransactionClient;

export interface BomEditContext {
  by: string | null;
  reason: string;
  /** What wrote the version (BomVersion.source). */
  source: 'BOM_SCRAP' | 'BOM_GOVERNANCE';
  approverId?: string | null;
  /**
   * The caller names the version Costing reads (the BOM in force, by its dates): the edit is based on exactly that one, not on a newer
   * approved version dated for another day.
   */
  exactVersion?: boolean;
}

export interface BomVersionForEdit {
  bomVersionNo: number;
  /** True when a used BOM was copied to a new version. */
  wroteNext: boolean;
}

/**
 * The version an edit is based on: the BOM in force (the newest APPROVED or PUBLISHED version), never an older one the caller still holds. A
 * second edit therefore starts from the first one's result, and an edit of a line shown on an older version lands on the newest BOM.
 */
export async function newestBomVersionNo(tx: Tx, material: string, fallback: number): Promise<number> {
  const newest = await tx.bomVersion.findFirst({ where: { cableMaterialNumber: material, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } });
  return newest && newest.versionNo > fallback ? newest.versionNo : fallback;
}

export async function bomVersionForEdit(tx: Tx, material: string, requestedVersionNo: number, ctx: BomEditContext): Promise<BomVersionForEdit> {
  // One writer per cable: the edit and an import of the same cable do not interleave.
  const locked = await tx.$queryRaw<Array<{ materialNumber: string }>>`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${material} FOR UPDATE`;
  if (locked.length === 0) return { bomVersionNo: requestedVersionNo, wroteNext: false };
  await ensureFirstBomVersion(tx, material);
  // The newest BOM: when it is not used yet (an earlier edit made it, nobody quoted with it), the edit goes into it; only a used one is copied.
  const bomVersionNo = ctx.exactVersion ? requestedVersionNo : await newestBomVersionNo(tx, material, requestedVersionNo);
  if (!(await bomVersionIsUsed(tx, material, bomVersionNo))) return { bomVersionNo, wroteNext: false };

  const next = await nextBomVersionNo(tx, material);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const created = await tx.bomVersion.create({
    data: {
      cableMaterialNumber: material,
      versionNo: next,
      label: `${ctx.source === 'BOM_SCRAP' ? 'Scrap edit' : 'BOM governance'} of version ${bomVersionNo}`,
      status: 'APPROVED',
      effectiveFrom: today,
      source: ctx.source,
      approvedById: ctx.approverId ?? null,
      approvedAt: new Date(),
    },
    select: { id: true },
  });
  const [source, governed] = await Promise.all([
    tx.cableBomLine.findMany({ where: { cableMaterialNumber: material, bomVersion: bomVersionNo, status: 'ACTIVE' } }),
    tx.governedBomLine.findMany({ where: { cableMaterialNumber: material, bomVersion: bomVersionNo } }),
  ]);
  if (source.length > 0) {
    await tx.cableBomLine.createMany({
      data: source.map(({ id: _id, createdAt: _c, updatedAt: _u, ...line }) => ({ ...line, bomVersion: next })) as Prisma.CableBomLineCreateManyInput[],
    });
  }
  if (governed.length > 0) {
    await tx.governedBomLine.createMany({
      data: governed.map(({ id: _id, createdAt: _c, updatedAt: _u, ...line }) => ({ ...line, bomVersion: next })) as Prisma.GovernedBomLineCreateManyInput[],
    });
  }
  await setCableVersionContext(tx, { by: ctx.by, reason: ctx.reason.slice(0, 500), batch: '', bomVersionId: created.id });
  // The cable's own columns are the same: the next version is opened directly, reading the new BOM.
  await tx.$queryRaw`SELECT r13_open_next_cable_version(c) FROM "CableMaster" c WHERE c."materialNumber" = ${material}`;
  return { bomVersionNo: next, wroteNext: true };
}
