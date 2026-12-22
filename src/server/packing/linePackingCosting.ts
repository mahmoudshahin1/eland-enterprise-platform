import type { Prisma, PrismaClient } from '@prisma/client';
import { pricingAlarmLabel } from '../../domain/pricingAlarms';
import { costingPackingAlarmCodes } from '../../domain/packing/packingAlarms';
import { packingDrumPricingRows, type ScheduleDrumRow } from '../../domain/packing/packingCosting';
import { loadPackingCatalog } from './packingCatalogRepository';
import { CABLE_PACKING_SELECT, packingCableForLine, planForLine } from './linePackingResolve';

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * What Costing needs to know about a line's packing, from the resolved plan: whether it has a coil row (the alarm, and drums
 * priced from the plan's own drum rows only) and which drum rows the plan names. Null when Packing is off.
 */
export interface PackingCostingFacts {
  hasCoil: boolean;
  alarmCodes: string[];
  drumRows: Array<{ drumCode: string; pieces: number | null; pieceLengthM: number | null }>;
}

export async function packingCostingFacts(db: Db, lineId: string, now: Date = new Date()): Promise<PackingCostingFacts | null> {
  const line = await db.commercialInquiryLine.findUnique({
    where: { id: lineId },
    select: { id: true, materialNumber: true, configurationPayload: true, packingEnabled: true, packingPlan: true, requestedLengthMeters: true, cuttingLengthMeters: true },
  });
  if (!line?.packingEnabled) return null;
  const [catalog, cableRow] = await Promise.all([
    loadPackingCatalog(db as PrismaClient, { now }),
    line.materialNumber ? db.cableMaster.findUnique({ where: { materialNumber: line.materialNumber }, select: CABLE_PACKING_SELECT }) : Promise.resolve(null),
  ]);
  const plan = planForLine({ id: line.id, packingEnabled: true, packingPlan: line.packingPlan, requestedLengthMeters: line.requestedLengthMeters, cuttingLengthMeters: line.cuttingLengthMeters, cable: packingCableForLine(line, cableRow) }, catalog, now);
  const alarmCodes = costingPackingAlarmCodes(plan);
  return {
    hasCoil: alarmCodes.length > 0,
    alarmCodes,
    drumRows: plan.rows.filter((r) => r.packingKind === 'DRUM').map((r) => ({ drumCode: r.code, pieces: r.pieces, pieceLengthM: r.pieceLengthM })),
  };
}

/** The drum rows Costing prices for a line: the plan's own drum rows when the plan has a coil row, otherwise the drum schedule's rows as before. */
export function drumRowsForCosting(facts: PackingCostingFacts | null, schedule: readonly ScheduleDrumRow[]): ScheduleDrumRow[] {
  return facts?.hasCoil ? packingDrumPricingRows(facts.drumRows, schedule) : [...schedule];
}

/** The words Costing's cost preview shows for the packing alarms of a line (they do not stop Costing done). */
export async function packingPreviewWarnings(db: Db, lineId: string): Promise<string[]> {
  const facts = await packingCostingFacts(db, lineId);
  return (facts?.alarmCodes ?? []).map(pricingAlarmLabel);
}
