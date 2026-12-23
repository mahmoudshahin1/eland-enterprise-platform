import { getPrisma } from './db';
import { bomLinesCostingReads } from './bomVersionRepository';
import { bomSignature, findIdenticalBomPairs } from '../domain/bomSignature';

type Line = { rawMaterialCode: string; consumption: unknown; uom: string; processStage: string };

const toSignatureLines = (lines: Line[]) =>
  lines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, consumption: Number(l.consumption), uom: l.uom, stage: l.processStage }));

const LINE_FIELDS = { cableMaterialNumber: true, bomVersion: true, rawMaterialCode: true, consumption: true, uom: true, processStage: true } as const;

/** Other cables whose BOM equals this one (same materials, stages and quantities; the lines Costing reads for each). Never blocks the caller. */
export async function findCablesWithIdenticalBom(materialNumber: string): Promise<string[]> {
  const prisma = getPrisma();
  if (!prisma) return [];
  const own = await bomLinesCostingReads(await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: materialNumber }, select: LINE_FIELDS }), [materialNumber]);
  if (own.length === 0) return [];
  const signature = bomSignature(toSignatureLines(own));
  const candidates = await prisma.cableBomLine.findMany({
    where: { rawMaterialCode: own[0].rawMaterialCode, cableMaterialNumber: { not: materialNumber } },
    select: { cableMaterialNumber: true },
  });
  const ids = [...new Set(candidates.map((c) => c.cableMaterialNumber))];
  if (ids.length === 0) return [];
  const lines = await bomLinesCostingReads(await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { in: ids } }, select: LINE_FIELDS }), ids);
  const byCable = new Map<string, Line[]>();
  for (const l of lines) byCable.set(l.cableMaterialNumber, [...(byCable.get(l.cableMaterialNumber) || []), l]);
  return [...byCable].filter(([, ls]) => bomSignature(toSignatureLines(ls)) === signature).map(([id]) => id).sort();
}

/** Every pair of different cables with an identical BOM (Governance "Identical BOMs"). */
export async function listIdenticalBomPairs(): Promise<Array<{ a: string; b: string }>> {
  const prisma = getPrisma();
  if (!prisma) return [];
  const lines = await bomLinesCostingReads(await prisma.cableBomLine.findMany({ select: LINE_FIELDS, take: 50000 }));
  const byCable = new Map<string, Line[]>();
  for (const l of lines) byCable.set(l.cableMaterialNumber, [...(byCable.get(l.cableMaterialNumber) || []), l]);
  return findIdenticalBomPairs([...byCable].map(([materialNumber, ls]) => ({ materialNumber, signature: bomSignature(toSignatureLines(ls)) })));
}
