import { getPrisma } from './db';
import { bomSignature, findIdenticalBomPairs } from '../domain/bomSignature';

type Line = { rawMaterialCode: string; consumption: unknown; uom: string; processStage: string };

const toSignatureLines = (lines: Line[]) =>
  lines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom, stage: l.processStage }));

/** Other cables whose BOM equals this one (same materials, stages and quantities). Never blocks the caller. */
export async function findCablesWithIdenticalBom(materialNumber: string): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma) return [];
  const own = await prisma.cableBomLine.findMany({
    where: { cableMaterialNumber: materialNumber },
    select: { rawMaterialCode: true, consumption: true, uom: true, processStage: true },
  });
  if (own.length === 0) return [];
  const signature = bomSignature(toSignatureLines(own));
  const candidates = await prisma.cableBomLine.findMany({
    where: { rawMaterialCode: own[0].rawMaterialCode, cableMaterialNumber: { not: materialNumber } },
    select: { cableMaterialNumber: true },
  });
  const ids = [...new Set(candidates.map((c) => c.cableMaterialNumber))];
  if (ids.length === 0) return [];
  const lines = await prisma.cableBomLine.findMany({
    where: { cableMaterialNumber: { in: ids } },
    select: { cableMaterialNumber: true, rawMaterialCode: true, consumption: true, uom: true, processStage: true },
  });
  const byCable = new Map<string, Line[]>();
  for (const l of lines) byCable.set(l.cableMaterialNumber, [...(byCable.get(l.cableMaterialNumber) || []), l]);
  return [...byCable].filter(([, ls]) => bomSignature(toSignatureLines(ls)) === signature).map(([id]) => id).sort();
}

/** Every pair of different cables with an identical BOM (Governance "Identical BOMs"). */
export async function listIdenticalBomPairs(): Promise<Array<{ a: string; b: string }>> {
  const prisma = getPrisma();
  if (!prisma) return [];
  const lines = await prisma.cableBomLine.findMany({
    select: { cableMaterialNumber: true, rawMaterialCode: true, consumption: true, uom: true, processStage: true },
    take: 50000,
  });
  const byCable = new Map<string, Line[]>();
  for (const l of lines) byCable.set(l.cableMaterialNumber, [...(byCable.get(l.cableMaterialNumber) || []), l]);
  return findIdenticalBomPairs([...byCable].map(([materialNumber, ls]) => ({ materialNumber, signature: bomSignature(toSignatureLines(ls)) })));
}
