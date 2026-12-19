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

/** How a price's cost base is labelled on screen: the manufacturing cost (CostSheet run) or the material cost. */
export function costBaseLabel(basis: SalesPriceCostBase['basis']): string {
  return basis === 'COSTSHEET_COST' ? 'Cost base (manufacturing cost)' : 'Cost base (material cost)';
}

/** The note shown with a commercial pricing preview: what the price is built on. Nothing is costed again here. */
export function pricingBoundaryNote(basis: SalesPriceCostBase['basis']): string {
  return basis === 'COSTSHEET_COST'
    ? 'Commercial pricing is built on the frozen manufacturing cost of the costing run (materials and drums with the overheads); Direct RM is never recalculated here.'
    : 'Commercial pricing is built on the frozen material cost of the costing run; Direct RM is never recalculated here.';
}

/**
 * The cost a quotation line is priced on, from its own material cost and the costing run it carries (with the engine
 * of the run's calculation): the run's manufacturing cost for a CostSheet run that costs this same line (its material
 * cost equals the line's), else the line's material cost. Every price path (V2 Price, the legacy quotation price)
 * uses it so they agree.
 */
export function quotationLineCostBase(
  lineMaterialCost: number,
  run: { materialCost?: unknown; manufacturingCost?: unknown } | null | undefined,
  costingEngine: string | null | undefined
): SalesPriceCostBase {
  if (!run) return { cost: lineMaterialCost, basis: 'MATERIAL_COST' };
  const runMaterial = Number(run.materialCost);
  // A run of another quantity (its material cost differs) is not this line's cost: keep the line's material cost.
  if (!Number.isFinite(runMaterial) || Math.abs(runMaterial - lineMaterialCost) > 0.01) return { cost: lineMaterialCost, basis: 'MATERIAL_COST' };
  const base = salesPriceCostBase({ materialCost: lineMaterialCost, manufacturingCost: run.manufacturingCost, costingEngine: costingEngine ?? null });
  return base.basis === 'COSTSHEET_COST' ? base : { cost: lineMaterialCost, basis: 'MATERIAL_COST' };
}
