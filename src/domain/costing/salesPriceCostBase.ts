/**
 * The cost a Sales price is built on (owner decision, OneFlow CostSheet.html calc()): materials + drums with the
 * overheads, (materials + drums) x (1 + MOH + finance + G&A), in the quotation currency for the whole line.
 *
 * A costing run of the CostSheet engine stores exactly that as manufacturingCost (the engine's totalCost, without
 * freight); its materialCost is materials + drums only. A run of any other engine keeps its materialCost as the base,
 * because its manufacturingCost means something else. Pure domain.
 */

export const COSTSHEET_ENGINE_NAME = 'COSTSHEET';

export interface SalesPriceCostBase {
  /** The cost passed to the pricing rule. */
  cost: number;
  /** COSTSHEET_COST: materials + drums + overheads; MATERIAL_COST: the run's material cost (other engines). */
  basis: 'COSTSHEET_COST' | 'MATERIAL_COST';
}

const positive = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function salesPriceCostBase(run: {
  materialCost?: unknown;
  manufacturingCost?: unknown;
  /** The engine of the run's costing calculation (outputSnapshot.costingEngine); null when unknown. */
  costingEngine?: string | null;
}): SalesPriceCostBase {
  const withOverheads = run.costingEngine === COSTSHEET_ENGINE_NAME ? positive(run.manufacturingCost) : null;
  if (withOverheads !== null) return { cost: withOverheads, basis: 'COSTSHEET_COST' };
  const material = Number(run.materialCost);
  return { cost: Number.isFinite(material) ? material : 0, basis: 'MATERIAL_COST' };
}

/** The costing engine recorded in a costing calculation's outputSnapshot (null when none). */
export function costingEngineOf(outputSnapshot: unknown): string | null {
  if (!outputSnapshot || typeof outputSnapshot !== 'object' || Array.isArray(outputSnapshot)) return null;
  const engine = (outputSnapshot as { costingEngine?: unknown }).costingEngine;
  return typeof engine === 'string' ? engine : null;
}
