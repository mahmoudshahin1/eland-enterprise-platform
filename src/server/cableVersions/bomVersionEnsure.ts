/**
 * R13-10A: a cable's BOM lines belong to a BomVersion before a second BOM exists. Cables made after the migration (new imports, quotation
 * cables, legacy sheets) have BOM lines at version 1 but no BomVersion row; the first time a second BOM is added, the first one is written
 * down here, and every earlier cable version is linked to it, so a quotation made with them keeps reading that BOM.
 */
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface EnsuredBomVersion {
  id: string;
  versionNo: number;
}

export async function ensureFirstBomVersion(tx: Tx, materialNumber: string): Promise<EnsuredBomVersion | null> {
  const existing = await tx.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber }, orderBy: { versionNo: 'asc' }, select: { id: true, versionNo: true } });
  if (existing) {
    // The cable already has BOM versions written down: a cable version that reads none is linked to the BOM in force (the one Costing reads), not left open.
    const inForce = (await tx.bomVersion.findFirst({ where: { cableMaterialNumber: materialNumber, status: { in: ['APPROVED', 'PUBLISHED'] } }, orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true } })) ?? existing;
    await tx.cableVersion.updateMany({ where: { cableMaterialNumber: materialNumber, bomVersionId: null }, data: { bomVersionId: inForce.id } });
    return inForce;
  }
  const [source, governed] = await Promise.all([
    tx.cableBomLine.groupBy({ by: ['bomVersion'], where: { cableMaterialNumber: materialNumber } }),
    tx.governedBomLine.groupBy({ by: ['bomVersion'], where: { cableMaterialNumber: materialNumber } }),
  ]);
  const numbers = new Set([...source, ...governed].map((r) => r.bomVersion));
  // No lines: nothing to write down. Lines of more than one version number: a person settles which is which (the migration lists them).
  if (numbers.size !== 1) return null;
  const versionNo = [...numbers][0];
  const created = await tx.bomVersion.create({
    data: { cableMaterialNumber: materialNumber, versionNo, label: `Version ${versionNo} (written down when the next BOM was added)`, status: 'APPROVED', source: 'R13_10A_BACKFILL', approvedAt: new Date() },
    select: { id: true, versionNo: true },
  });
  await tx.cableVersion.updateMany({ where: { cableMaterialNumber: materialNumber, bomVersionId: null }, data: { bomVersionId: created.id } });
  return created;
}

/** The next BOM version number of a cable (above every BomVersion and every BOM line version it has). */
export async function nextBomVersionNo(tx: Tx, materialNumber: string): Promise<number> {
  const [v, s, g] = await Promise.all([
    tx.bomVersion.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { versionNo: true } }),
    tx.cableBomLine.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { bomVersion: true } }),
    tx.governedBomLine.aggregate({ where: { cableMaterialNumber: materialNumber }, _max: { bomVersion: true } }),
  ]);
  return Math.max(v._max.versionNo ?? 0, s._max.bomVersion ?? 0, g._max.bomVersion ?? 0) + 1;
}
