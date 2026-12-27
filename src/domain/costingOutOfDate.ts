/**
 * What an edit does to a line's costing. Only a line that was costed can be out of date: one that never was keeps its
 * status, so Sales does not read STALE on a cable Costing has not priced yet.
 */
export function outOfDateCosting(line: { costingCalculationId?: unknown; costingRunId?: unknown; materialCost?: unknown }) {
  if (!line.costingCalculationId && !line.costingRunId && line.materialCost == null) return {};
  return { costingReadinessStatus: 'STALE', materialCost: null, costingCalculationId: null, costingRunId: null };
}
