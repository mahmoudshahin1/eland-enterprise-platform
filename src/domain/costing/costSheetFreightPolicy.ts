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
