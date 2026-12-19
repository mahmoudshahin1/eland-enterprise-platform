/**
 * Default drum plan for costing lines that carry no drum plan (VIP quick calculation, custom cables).
 * Reuses the Technical Office drum optimizer (clearance fallback of 50 mm, flagged as assumed) and turns
 * its result into CostSheet drum rows. A missing drum price is never blocking: packing is treated as 0
 * and the plan is reported as assumed.
 */
import {
  DEFAULT_ASSUMED_CLEARANCE_MM,
  optimizeDrumPlan,
  type DrumMasterForOptimization,
} from '../drumOptimizationService';
import { formatNoDrumPriceWarning } from './drumPriceWarning';
import type { CostSheetDrumRow } from './costSheetTypes';

export interface DefaultDrumCandidate extends DrumMasterForOptimization {
  unitPrice?: number | null;
  priceCurrency?: string | null;
}

export interface DefaultDrumPlanInput {
  /** Total order length, metres. */
  orderMeters: number;
  cable: { diameterMm: number | null; weightKgKm: number | null };
  drums: readonly DefaultDrumCandidate[];
  cableTolerancePercent?: number | null;
  /** Drum code already chosen on the line (restricts the search to that drum). */
  preferredDrumCode?: string | null;
}

export interface DefaultDrumPlanResult {
  rows: CostSheetDrumRow[];
  /** Always true: the plan was derived, not entered by Technical Office. */
  assumedDrumPlan: true;
  source: 'OPTIMIZER' | 'SINGLE_LENGTH';
  /** True when at least one drum used has no price (its packing cost is 0). */
  priceMissing: boolean;
  warnings: string[];
}

function priceOf(drum: DefaultDrumCandidate | undefined): { price: number; currency?: string; known: boolean } {
  const p = drum?.unitPrice;
  if (p == null || !Number.isFinite(Number(p)) || Number(p) < 0) return { price: 0, known: false };
  return { price: Number(p), currency: drum?.priceCurrency || undefined, known: true };
}

export function buildDefaultDrumPlan(input: DefaultDrumPlanInput): DefaultDrumPlanResult {
  const warnings: string[] = ['Drum plan was assumed (no Technical Office drum plan on this line).'];
  const order = Number(input.orderMeters);
  const preferred = (input.preferredDrumCode || '').trim().toUpperCase();
  const diameter = Number(input.cable.diameterMm);
  const weight = Number(input.cable.weightKgKm);

  const preferredPool = preferred ? input.drums.filter((d) => d.drumCode.toUpperCase() === preferred) : [];
  if (preferred && preferredPool.length === 0) {
    warnings.push(`Drum "${input.preferredDrumCode}" is not a Drum Master code; the best-fitting drum was selected instead.`);
  }
  const pool = preferredPool.length > 0 ? preferredPool : [...input.drums];

  if (order > 0 && diameter > 0 && weight > 0 && pool.length > 0) {
    const plan = optimizeDrumPlan({
      drums: pool,
      cable: { cableDiameterMm: diameter, approxWeightKgKm: weight },
      totalOrderLengthM: order,
      cableTolerancePercent: Number(input.cableTolerancePercent || 0),
      assumeDefaultClearanceMm: DEFAULT_ASSUMED_CLEARANCE_MM,
    });
    if (plan.outcome === 'RECOMMENDED' && plan.lines.length > 0) {
      const byCode = new Map(pool.map((d) => [d.drumCode, d]));
      const unpriced = new Set<string>();
      const rows: CostSheetDrumRow[] = plan.lines.map((l) => {
        const pr = priceOf(byCode.get(l.drumCode));
        if (!pr.known) unpriced.add(l.drumCode);
        return {
          size: l.drumCode,
          count: l.numberOfDrums,
          len: l.cuttingLengthM,
          cut: l.cuttingLengthM,
          price: pr.price,
          priceCurrency: pr.currency,
        };
      });
      if (plan.warnings?.length) warnings.push(...plan.warnings);
      if (unpriced.size > 0) {
        warnings.push(formatNoDrumPriceWarning(unpriced));
      }
      return { rows, assumedDrumPlan: true, source: 'OPTIMIZER', priceMissing: unpriced.size > 0, warnings };
    }
    warnings.push(...plan.blockingReasons.slice(0, 2));
  } else if (!(diameter > 0 && weight > 0)) {
    warnings.push('Cable diameter or weight is missing, so no drum could be selected.');
  } else if (pool.length === 0) {
    warnings.push('Drum Master has no drums.');
  }

  // No drum could be derived: one length of the whole order, packing 0 (does not add scrap: cut = len).
  const single = preferredPool[0];
  const pr = priceOf(single);
  warnings.push('No suitable drum was found; packing was treated as 0.');
  return {
    rows: [
      {
        size: single?.drumCode || preferred || 'UNASSIGNED',
        count: 1,
        len: order > 0 ? order : 0,
        cut: order > 0 ? order : 0,
        price: 0,
        priceCurrency: pr.currency,
      },
    ],
    assumedDrumPlan: true,
    source: 'SINGLE_LENGTH',
    priceMissing: true,
    warnings,
  };
}
