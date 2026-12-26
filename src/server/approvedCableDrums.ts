/**
 * R13-14.6: the approved default drum of a cable as a suggestion on the Technical Office's Cutting & Drums. For Sales quotations and the
 * Technical Office path only: a customer's own (Eland / VIP) inquiry chooses its drums as before. No price is read.
 */
import type { PrismaClient } from '@prisma/client';
import type { ApprovedDrumCapacity, ApprovedDrumSuggestion } from '../domain/approvedCableDrum';
import { DEFAULT_ASSUMED_CLEARANCE_MM, evaluateDrumForCutting } from '../domain/drumOptimizationService';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import { allowedDrumCodesForLine } from './packing/linePackingResolve';

export interface ApprovedDrumLine {
  id: string;
  materialNumber: string | null;
  /** The diameter and weight of the line's cable as the drum plan takes them. */
  engineering: { diameterMm?: number | null; weightKgPerKm?: number | null };
  /** The longest piece production makes of the cable: the approved length is offered up to it. */
  productionLimitM?: number | null;
}

/** The drum figures the capacity rule reads. No price is selected. */
const CAPACITY_FIELDS = { drumCode: true, flange: true, barrel: true, innerWidth: true, clearanceMm: true, maxWeight: true, emptyDrumNetWeightKg: true } as const;

const number = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

/** What the capacity rule says the drum holds of this cable, with the clearance the best fit assumes; null without diameter or weight. */
function capacityOf(drum: Record<keyof typeof CAPACITY_FIELDS, unknown>, engineering: ApprovedDrumLine['engineering'], lengthM: number): ApprovedDrumCapacity | null {
  const diameter = Number(engineering.diameterMm);
  const weight = Number(engineering.weightKgPerKm);
  if (!(diameter > 0) || !(weight > 0)) return null;
  const { capacity } = evaluateDrumForCutting({
    drum: {
      id: String(drum.drumCode), drumCode: String(drum.drumCode), flange: Number(drum.flange), barrel: Number(drum.barrel), innerWidth: Number(drum.innerWidth),
      clearanceMm: number(drum.clearanceMm) ?? (diameter <= 50 ? DEFAULT_ASSUMED_CLEARANCE_MM : null), maxWeight: number(drum.maxWeight), emptyDrumNetWeightKg: number(drum.emptyDrumNetWeightKg),
    },
    cable: { cableDiameterMm: diameter, approxWeightKgKm: weight },
    cuttingLengthM: lengthM,
    cableTolerancePercent: 0,
  });
  return { usableM: capacity.status === 'OK' ? capacity.maximumUsableLengthMeters : null, reasons: capacity.reasons };
}

/**
 * By line id, the default of the line's cable: its approved drum (active in the Drum Master), length per drum, and what the capacity rule
 * says that drum holds. None when the cable has no approved list, the drum is inactive or gone, or the cable's packing is on and its
 * rules do not allow that drum. Whether it is used for a length is approvedDrumMisfit's answer.
 */
export async function approvedDrumsOfLines(
  db: PrismaClient,
  inquiry: { id: string; commercialMetadata: unknown },
  lines: ReadonlyArray<ApprovedDrumLine>
): Promise<Map<string, ApprovedDrumSuggestion>> {
  const out = new Map<string, ApprovedDrumSuggestion>();
  if (!salesPricingApprovalApplies(inquiry)) return out;
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const defaults = materials.length ? await db.cableDrum.findMany({ where: { materialNumber: { in: materials }, status: 'CURRENT', isDefault: true } }) : [];
  if (defaults.length === 0) return out;
  const active = await db.drumMaster.findMany({ where: { drumCode: { in: defaults.map((d) => d.drumCode) }, status: 'ACTIVE' }, select: CAPACITY_FIELDS });
  const drums = new Map(active.map((d) => [d.drumCode, d]));
  const byCable = new Map(defaults.map((d) => [d.materialNumber, { drumCode: d.drumCode, lengthM: Number(d.lengthM) }]));
  for (const line of lines) {
    const approved = line.materialNumber ? byCable.get(line.materialNumber) : undefined;
    const drum = approved ? drums.get(approved.drumCode) : undefined;
    if (!approved || !drum) continue;
    const allowed = await allowedDrumCodesForLine(db, line.id);
    if (!allowed || allowed.includes(approved.drumCode)) {
      const lengthM = Math.min(approved.lengthM, line.productionLimitM ?? Infinity);
      out.set(line.id, { ...approved, lengthM, capacity: capacityOf(drum, line.engineering, lengthM) });
    }
  }
  return out;
}
