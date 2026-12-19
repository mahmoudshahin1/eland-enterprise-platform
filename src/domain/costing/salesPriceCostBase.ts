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

/** The costing run a quotation line carries (by its costingRunId), as far as the cost base needs it. */
export interface LineCostingRun {
  materialCost?: unknown;
  manufacturingCost?: unknown;
  inquiryLineId?: string | null;
  materialNumber?: string | null;
}

/** The costing calculation a quotation line carries (by its costingCalculationId). */
export interface LineCostingCalculation {
  inquiryLineId?: string | null;
  materialNumber?: string | null;
  outputSnapshot?: unknown;
}

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  Boolean(a) && Boolean(b) && String(a).trim().toUpperCase() === String(b).trim().toUpperCase();

/**
 * True when the run and the calculation a quotation line carries are one costing of the same inquiry line: the line
 * costing saves both together (persistInquiryLineCostingTx: same inquiry line, same cable) and writes both ids on the
 * line, which a quotation copies. A pair of another line or another cable is not.
 */
export function isRunOfCalculation(run: LineCostingRun | null | undefined, calculation: LineCostingCalculation | null | undefined): boolean {
  if (!run || !calculation) return false;
  if (!sameText(run.inquiryLineId, calculation.inquiryLineId)) return false;
  return !run.materialNumber || !calculation.materialNumber || sameText(run.materialNumber, calculation.materialNumber);
}

/**
 * The cost a quotation line is priced on, so every price path (V2 Price, the legacy quotation price) agrees: the
 * manufacturing cost of the CostSheet run the line carries, else the line's own material cost.
 *
 * The run is the line's own when it belongs to the costing calculation the line carries (isRunOfCalculation) and
 * that calculation was made by the CostSheet engine. The line's material cost is not compared with the run: a
 * quotation made by createQuotationFromInquiry copies the inquiry line's materialCost, which is the line total
 * (grandCost, with freight), not the run's materials + drums.
 */
export function quotationLineCostBase(
  lineMaterialCost: number,
  run: LineCostingRun | null | undefined,
  calculation: LineCostingCalculation | null | undefined
): SalesPriceCostBase {
  if (!run || !isRunOfCalculation(run, calculation)) return { cost: lineMaterialCost, basis: 'MATERIAL_COST' };
  const base = salesPriceCostBase({ materialCost: lineMaterialCost, manufacturingCost: run.manufacturingCost, costingEngine: costingEngineOf(calculation?.outputSnapshot) });
  return base.basis === 'COSTSHEET_COST' ? base : { cost: lineMaterialCost, basis: 'MATERIAL_COST' };
}
