/**
 * No double freight: a line costed by the CostSheet engine already carries the container-study freight in its
 * cost (ship = containers x rate, plus insurance). The financial offer must then not add that group's freight again.
 */

/** True when a persisted costing output snapshot is a CostSheet calculation that included freight. */
export function costingIncludesFreight(outputSnapshot: unknown): boolean {
  if (!outputSnapshot || typeof outputSnapshot !== 'object') return false;
  const o = outputSnapshot as Record<string, unknown>;
  return o.costingEngine === 'COSTSHEET' && o.freightIncluded === true;
}

export interface FreightGroupCoverage {
  allocationMode: string;
  inquiryLineId: string | null;
  memberLineIds: readonly string[];
}

/** Inquiry line ids a shipment group's freight is attributed to. */
export function groupCoveredLineIds(group: FreightGroupCoverage, allInquiryLineIds: readonly string[]): string[] {
  if (group.allocationMode === 'ENTIRE_INQUIRY') return [...allInquiryLineIds];
  if (group.memberLineIds.length > 0) return [...group.memberLineIds];
  return group.inquiryLineId ? [group.inquiryLineId] : [...allInquiryLineIds];
}

/** The group's freight is already inside the cost of every line it covers. */
export function groupFreightAlreadyCosted(
  group: FreightGroupCoverage,
  allInquiryLineIds: readonly string[],
  costedLineIds: ReadonlySet<string>
): boolean {
  const covered = groupCoveredLineIds(group, allInquiryLineIds);
  return covered.length > 0 && covered.every((id) => costedLineIds.has(id));
}

export interface PricedLineCosting {
  inquiryLineId: string;
  /** The costing calculation the line's price recorded (pricing snapshot v2CostingCalculationId). */
  pricedCalculationId?: string | null;
  /** The inquiry line's current costing calculation: used only when the price recorded none (older snapshots). */
  inquiryLineCalculationId?: string | null;
}

/**
 * Inquiry lines whose price carries the container-study freight: the costing calculation the price used (else, for a
 * price that recorded none, the line's current one) is a CostSheet calculation that included freight.
 */
export function linesPricedWithCostingFreight(
  lines: readonly PricedLineCosting[],
  calculations: ReadonlyArray<{ id: string; outputSnapshot: unknown }>
): Set<string> {
  const withFreight = new Set(calculations.filter((c) => costingIncludesFreight(c.outputSnapshot)).map((c) => c.id));
  return new Set(
    lines
      .filter((l) => {
        const id = l.pricedCalculationId || l.inquiryLineCalculationId;
        return Boolean(id) && withFreight.has(id as string);
      })
      .map((l) => l.inquiryLineId)
  );
}

/**
 * The costing calculation a price used, recorded on its pricing snapshot (v2CostingCalculationId): the run's own
 * calculation when the price was built from a costing run; otherwise the calculation the line's material cost came
 * from (the inquiry line's costingCalculationId), never another calculation of the line such as the newest V2 one.
 * null when unknown, so no freight coverage is claimed for the price.
 */
export function pricedCostingCalculationId(input: {
  runCostingCalculationId?: string | null;
  pricedFromRun: boolean;
  lineCostingCalculationId?: string | null;
}): string | null {
  if (input.pricedFromRun) return input.runCostingCalculationId || null;
  return input.lineCostingCalculationId || null;
}
