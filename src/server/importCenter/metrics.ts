// Import Center (generic import framework): phase timing/memory capture.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6/10.

export interface PhaseMetric {
  name: string;
  ms: number;
  rows?: number;
  rowsPerSecond?: number;
  rssMb: number;
  heapMb: number;
}

/** Call at the start of a phase (reading a sheet, validating, writing relations, ...); call the
 * returned function when it ends, optionally with the row count it processed. */
export function startPhase(name: string): (rows?: number) => PhaseMetric {
  const startedAt = process.hrtime.bigint();
  return (rows?: number) => {
    const ms = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const mem = process.memoryUsage();
    return {
      name,
      ms,
      rows,
      rowsPerSecond: rows && ms > 0 ? rows / (ms / 1000) : undefined,
      rssMb: mem.rss / (1024 * 1024),
      heapMb: mem.heapUsed / (1024 * 1024),
    };
  };
}
