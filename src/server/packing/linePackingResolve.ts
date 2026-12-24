import type { Prisma, PrismaClient } from '@prisma/client';
import { cableAsOfVersion, lineCableVersionInfo } from '../cableVersions/cableVersionService';
import { withCableConstructionFill } from '../../domain/cableConstructionFill';
import { readLineCableSpec } from '../../domain/cableLibrary/lineCableSpec';
import { distributePacking, manualPackingPlan, type ManualPackingRowInput, type PackingPlan } from '../../domain/packing/packingDistribution';
import { matchPackingRules } from '../../domain/packing/packingRuleMatch';
import { isCoilType, isPackingKind, type CoilType, type PackingCable, type PackingKind } from '../../domain/packing/packingTypes';
import { loadPackingCatalog, num, type PackingCatalog } from './packingCatalogRepository';

/**
 * R13-7A: the packing of a cable line, worked out from the line, its cable and the master data (the packing "plan").
 * The line stores the engineer's choice (on or off, automatic or by hand); the plan is worked out again each time it is
 * read, so a changed cutting length or a changed rule shows at once. Reading only.
 */

export const CABLE_PACKING_SELECT = {
  description: true,
  family: true,
  conductor: true,
  conductorSize: true,
  cores: true,
  insulation: true,
  sheath: true,
  screen: true,
  armour: true,
  diameter: true,
  weight: true,
} as const;

type CableRow = Prisma.CableMasterGetPayload<{ select: typeof CABLE_PACKING_SELECT }>;

/** The cable as the packing rules read it: the Cable Master row with its blank construction columns read from the description. */
export function packingCableFromMaster(row: Partial<CableRow> | null | undefined): PackingCable {
  if (!row) return {};
  const filled = withCableConstructionFill({ ...row, description: row.description ?? null } as Parameters<typeof withCableConstructionFill>[0]);
  return {
    family: filled.family ?? null,
    conductor: filled.conductor ?? null,
    conductorSize: filled.conductorSize ?? null,
    cores: filled.cores ?? null,
    insulation: filled.insulation ?? null,
    sheath: filled.sheath ?? null,
    screen: filled.screen ?? null,
    armour: filled.armour ?? null,
    diameterMm: num(row.diameter),
    weightKgPerKm: num(row.weight),
  };
}

/**
 * A cable that is not in the Cable Master: only what its line states (conductor, cores, size, diameter, weight). The
 * insulation and sheath are not on a custom cable, so the construction stays unknown and the engineer chooses by hand.
 */
export function packingCableFromCustomLine(configurationPayload: unknown): PackingCable {
  const spec = readLineCableSpec(configurationPayload);
  if (!spec) return {};
  const p = spec.params;
  const payload = (configurationPayload && typeof configurationPayload === 'object' ? configurationPayload : {}) as Record<string, unknown>;
  return {
    conductor: p.conductor ?? null,
    cores: p.cores !== undefined && p.cores !== null ? String(p.cores) : null,
    conductorSize: p.sizeMm2 !== undefined && p.sizeMm2 !== null ? String(p.sizeMm2) : null,
    diameterMm: num(p.outerDiameterMm ?? payload.outerDiameterMm),
    weightKgPerKm: num(p.approxWeightKgKm ?? payload.approxWeightKgKm),
  };
}

/**
 * The cable of one line as the packing rules read it, whichever path asks (saving the button, showing the page, Costing): a
 * Cable Master cable from its row, a cable that is not in the Cable Master from what its line states. One helper, so the payload
 * refusal on save and the alarm on read see the same weight.
 */
export function packingCableForLine(line: { materialNumber: string | null; configurationPayload: unknown }, cableRow: Partial<CableRow> | null | undefined): PackingCable {
  return line.materialNumber ? packingCableFromMaster(cableRow) : packingCableFromCustomLine(line.configurationPayload);
}

export interface StoredLinePacking {
  source: 'AUTO' | 'MANUAL';
  rows: ManualPackingRowInput[];
}

/** Reads the line's stored choice back; anything unreadable is the automatic choice. */
export function readStoredPacking(value: unknown): StoredLinePacking {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { source: 'AUTO', rows: [] };
  const v = value as { source?: unknown; rows?: unknown };
  if (v.source !== 'MANUAL' || !Array.isArray(v.rows)) return { source: 'AUTO', rows: [] };
  const rows: ManualPackingRowInput[] = [];
  for (const r of v.rows) {
    if (!r || typeof r !== 'object') continue;
    const row = r as Record<string, unknown>;
    if (!isPackingKind(row.packingKind) || typeof row.code !== 'string') continue;
    rows.push({
      packingKind: row.packingKind as PackingKind,
      coilType: isCoilType(row.coilType) ? (row.coilType as CoilType) : null,
      code: row.code,
      label: typeof row.label === 'string' ? row.label : null,
      pieceLengthM: num(row.pieceLengthM),
      pieces: num(row.pieces),
    });
  }
  return rows.length ? { source: 'MANUAL', rows } : { source: 'AUTO', rows: [] };
}

export interface LineForPacking {
  id: string;
  packingEnabled: boolean;
  packingPlan: unknown;
  requestedLengthMeters: unknown;
  cuttingLengthMeters: unknown;
  cable: PackingCable;
}

export interface LinePackingView {
  enabled: boolean;
  source: 'AUTO' | 'MANUAL' | null;
  plan: PackingPlan | null;
  /** The line's packing type, coil type and reel code: those of the first packing row. */
  packingType: PackingKind | null;
  coilType: CoilType | null;
  reelCode: string | null;
}

export const PACKING_OFF: LinePackingView = { enabled: false, source: null, plan: null, packingType: null, coilType: null, reelCode: null };

export function planForLine(line: LineForPacking, catalog: PackingCatalog, now: Date): PackingPlan {
  const input = { totalLengthM: num(line.requestedLengthMeters), cuttingLengthM: num(line.cuttingLengthMeters), cable: line.cable };
  const stored = readStoredPacking(line.packingPlan);
  return stored.source === 'MANUAL'
    ? manualPackingPlan(input, stored.rows, { rules: catalog.rules, items: catalog.items }, catalog.pallet, now)
    : distributePacking(input, catalog.rules, catalog.pallet, now);
}

export function viewFromPlan(plan: PackingPlan): LinePackingView {
  const first = plan.rows[0] ?? null;
  return { enabled: true, source: plan.source, plan, packingType: first?.packingKind ?? null, coilType: first?.coilType ?? null, reelCode: first?.code ?? null };
}

/** The packing of each line whose Packing toggle is on. Lines with it off get no entry (and cost no query). */
export async function resolveLinePackings(
  prisma: Pick<PrismaClient, 'packingOption' | 'packingItem' | 'packingPalletSetting'>,
  lines: readonly LineForPacking[],
  now: Date = new Date()
): Promise<Map<string, LinePackingView>> {
  const enabled = lines.filter((l) => l.packingEnabled);
  const out = new Map<string, LinePackingView>();
  if (enabled.length === 0) return out;
  const catalog = await loadPackingCatalog(prisma, { now });
  for (const line of enabled) out.set(line.id, viewFromPlan(planForLine(line, catalog, now)));
  return out;
}

/**
 * The drums a line's drum suggestion may use: the drum codes of the DRUM packing rules that fit the cable, when the line's
 * Packing toggle is on and such a rule exists. Null = no restriction (toggle off, or no drum rule): today's suggestion.
 */
export async function allowedDrumCodesForLine(prisma: PrismaClient, lineId: string): Promise<string[] | null> {
  const line = await prisma.commercialInquiryLine.findUnique({ where: { id: lineId }, select: { id: true, packingEnabled: true, materialNumber: true, cableVersionId: true, configurationPayload: true } });
  if (!line?.packingEnabled) return null;
  const cableRow = line.materialNumber ? await prisma.cableMaster.findUnique({ where: { materialNumber: line.materialNumber }, select: CABLE_PACKING_SELECT }) : null;
  // R13-10A: the cable as of the version the line was made with.
  const cable = packingCableForLine(line, cableAsOfVersion(cableRow ?? undefined, (await lineCableVersionInfo([line], prisma)).get(line.id)) ?? null);
  const catalog = await loadPackingCatalog(prisma);
  const codes = matchPackingRules(catalog.rules, cable)
    .rules.filter((r) => r.packingKind === 'DRUM' && r.drumCode)
    .map((r) => r.drumCode as string);
  return codes.length ? [...new Set(codes)] : null;
}
