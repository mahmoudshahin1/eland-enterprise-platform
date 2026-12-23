import type { Prisma, PrismaClient } from '@prisma/client';
import { cableAsOfVersion, lineCableVersionInfo } from '../cableVersions/cableVersionService';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { ALARM_PACKING_DRUM_NOT_PRICED, pricingAlarmLabel } from '../../domain/pricingAlarms';
import { costingPackingAlarmCodes } from '../../domain/packing/packingAlarms';
import { packingDrumPricing, packingDrumPricingRows, type ScheduleDrumRow } from '../../domain/packing/packingCosting';
import { loadPackingCatalog } from './packingCatalogRepository';
import { CABLE_PACKING_SELECT, packingCableForLine, planForLine } from './linePackingResolve';

type Db = Prisma.TransactionClient | PrismaClient;

/**
 * What Costing needs to know about a line's packing, from the resolved plan: whether the plan has rows at all (then the drums are
 * priced from the plan's own drum rows, not the schedule), whether it has a coil row (the alarm "the chosen packing has no price"),
 * and the alarm for a plan drum that could not be priced. Null when Packing is off.
 */
export interface PackingCostingFacts {
  hasRows: boolean;
  hasCoil: boolean;
  alarmCodes: string[];
  drumRows: Array<{ drumCode: string; pieces: number | null; pieceLengthM: number | null }>;
}

const LINE_SELECT = { id: true, materialNumber: true, cableVersionId: true, configurationPayload: true, packingEnabled: true, packingPlan: true, requestedLengthMeters: true, cuttingLengthMeters: true, drumSchedule: true } as const;

/** The facts of many lines at once: the packing catalog is read once for all of them. Lines with Packing off have no entry. */
export async function packingCostingFactsMany(db: Db, lineIds: readonly string[], now: Date = new Date()): Promise<Map<string, PackingCostingFacts>> {
  const out = new Map<string, PackingCostingFacts>();
  if (lineIds.length === 0) return out;
  const lines = (await db.commercialInquiryLine.findMany({ where: { id: { in: [...lineIds] } }, select: LINE_SELECT })).filter((l) => l.packingEnabled);
  if (lines.length === 0) return out;
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const [catalog, cables] = await Promise.all([
    loadPackingCatalog(db as PrismaClient, { now }),
    materials.length ? db.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, ...CABLE_PACKING_SELECT } }) : Promise.resolve([]),
  ]);
  const byMaterial = new Map(cables.map((c) => [c.materialNumber, c]));
  // R13-10A: a line is planned with the weight of the cable version it was made with.
  const cableVersions = await lineCableVersionInfo(lines, db as never);
  for (const line of lines) {
    const plan = planForLine(
      { id: line.id, packingEnabled: true, packingPlan: line.packingPlan, requestedLengthMeters: line.requestedLengthMeters, cuttingLengthMeters: line.cuttingLengthMeters, cable: packingCableForLine(line, line.materialNumber ? cableAsOfVersion(byMaterial.get(line.materialNumber), cableVersions.get(line.id)) ?? null : null) },
      catalog,
      now
    );
    const drumRows = plan.rows.filter((r) => r.packingKind === 'DRUM').map((r) => ({ drumCode: r.code, pieces: r.pieces, pieceLengthM: r.pieceLengthM }));
    const schedule = (parseInquiryDrumSchedule(line.drumSchedule)?.rows ?? []).map((r) => ({ drumCode: r.drumCode, numberOfDrums: Number(r.noOfDrums), cuttingLengthM: Number(r.cuttingLengthM) }));
    const skipped = plan.rows.length > 0 ? packingDrumPricing(drumRows, schedule).skipped : [];
    const coil = costingPackingAlarmCodes(plan);
    out.set(line.id, {
      hasRows: plan.rows.length > 0,
      hasCoil: coil.length > 0,
      alarmCodes: [...coil, ...(skipped.length ? [ALARM_PACKING_DRUM_NOT_PRICED] : [])],
      drumRows,
    });
  }
  return out;
}

export async function packingCostingFacts(db: Db, lineId: string, now: Date = new Date()): Promise<PackingCostingFacts | null> {
  return (await packingCostingFactsMany(db, [lineId], now)).get(lineId) ?? null;
}

/** The drum rows Costing prices for a line: the plan's own drum rows when its Packing is on and the plan has rows, otherwise the drum schedule's rows as before. */
export function drumRowsForCosting(facts: PackingCostingFacts | null, schedule: readonly ScheduleDrumRow[]): ScheduleDrumRow[] {
  return facts?.hasRows ? packingDrumPricingRows(facts.drumRows, schedule) : [...schedule];
}

/** The words Costing's cost preview shows for the packing alarms of each line (they do not stop Costing done). */
export async function packingPreviewWarnings(db: Db, lineIds: readonly string[]): Promise<Map<string, string[]>> {
  const facts = await packingCostingFactsMany(db, lineIds);
  return new Map([...facts].map(([id, f]) => [id, f.alarmCodes.map(pricingAlarmLabel)]));
}
