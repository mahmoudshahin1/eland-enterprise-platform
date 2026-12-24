/**
 * R13-10A, rule 4: a BOM that a quotation or an earlier cable version used is history and is never changed in place or deleted.
 *
 * A BOM version (the lines of one cable at one version number) counts as USED when
 *   - a cable version that is no longer the current one reads it (it was superseded: that design and BOM were real once), or
 *   - a quotation line or inquiry line is pinned to a cable version that reads it, or
 *   - the cable has no BOM version written down yet (cables made before the second BOM is added) and any line names the cable.
 * A change to a used BOM is made as the NEXT BOM version (the cable import), never by editing or deleting its lines.
 */
import type { Prisma } from '@prisma/client';
import { issue } from '../../platform/errors/domainError';

type Tx = Prisma.TransactionClient;

export async function bomVersionIsUsed(tx: Tx, materialNumber: string, bomVersionNo: number): Promise<boolean> {
  const bom = await tx.bomVersion.findUnique({ where: { cableMaterialNumber_versionNo: { cableMaterialNumber: materialNumber, versionNo: bomVersionNo } }, select: { id: true } });
  if (bom) {
    const readers = await tx.cableVersion.findMany({ where: { bomVersionId: bom.id }, select: { id: true, validTo: true } });
    if (readers.some((v) => v.validTo !== null)) return true;
    if (readers.length === 0) return false;
    const ids = readers.map((v) => v.id);
    const pins = (await tx.commercialInquiryLine.count({ where: { cableVersionId: { in: ids } } })) + (await tx.commercialQuotationLine.count({ where: { cableVersionId: { in: ids } } }));
    return pins > 0;
  }
  const named = (await tx.commercialInquiryLine.count({ where: { materialNumber } })) + (await tx.commercialQuotationLine.count({ where: { materialNumber } }));
  return named > 0;
}

/**
 * True when Costing reads lines of several BOM version numbers together (none is in force) and one of them is used. Writing the next version
 * from one of them would leave the others out of the BOM, so no writer edits such a cable until its versions are settled.
 */
export async function usedBomSpansVersions(tx: Tx, materialNumber: string, versionNos: readonly number[]): Promise<boolean> {
  const numbers = [...new Set(versionNos)];
  if (numbers.length < 2) return false;
  for (const versionNo of numbers) if (await bomVersionIsUsed(tx, materialNumber, versionNo)) return true;
  return false;
}

interface BomLineLike {
  rawMaterialCode: string;
  consumption: number;
  uom: string;
  /** The process stage (a line of the same material in another stage is another line). */
  processStage?: string | null;
}

const lineKey = (l: BomLineLike) => `${String(l.rawMaterialCode).trim().toUpperCase()}|${(Math.round(Number(l.consumption) * 1e6) / 1e6).toString()}|${String(l.uom).trim().toLowerCase()}|${String(l.processStage ?? '').trim().toUpperCase()}`;

/**
 * Refuses a change of the lines of a used BOM version. The incoming lines are compared with the stored ones: the same lines are no change (a
 * file loaded again). `incoming = null` means the lines are being deleted.
 */
export async function assertUsedBomUnchanged(tx: Tx, materialNumber: string, bomVersionNo: number, incoming: readonly BomLineLike[] | null): Promise<void> {
  if (!(await bomVersionIsUsed(tx, materialNumber, bomVersionNo))) return;
  if (incoming) {
    const stored = await tx.cableBomLine.findMany({ where: { cableMaterialNumber: materialNumber, bomVersion: bomVersionNo, status: 'ACTIVE' }, select: { rawMaterialCode: true, consumption: true, uom: true, processStage: true } });
    const a = stored.map((l) => lineKey({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom, processStage: l.processStage })).sort();
    const b = incoming.map(lineKey).sort();
    // Lines of the same material may only be added or repeated when they are already there: any difference is a change.
    if (a.length === b.length && a.every((k, i) => k === b[i])) return;
  }
  throw issue(
    'INVALID_STATE',
    `The BOM of cable ${materialNumber} (version ${bomVersionNo}) is used by a quotation or an earlier cable version, so it is not changed or deleted. Load the changed BOM as the next version through the cable import.`
  );
}
