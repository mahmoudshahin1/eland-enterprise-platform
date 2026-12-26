/** The figure a KPI tile shows, read from the answer of the tile's own source. */
export interface KpiReading {
  value: string;
  /** What the figure leaves out, when it is only part of the whole. */
  note?: string;
}

type Answer = {
  total?: unknown;
  customers?: unknown;
  kpis?: object | null;
  summary?: Record<string, unknown> | null;
};

const TOTAL_KEYS = ['totalUsers', 'userCount', 'users', 'total', 'ready'];

export function readKpi(kpiId: string, answer: Answer): KpiReading {
  const summary = answer.summary && typeof answer.summary === 'object' ? answer.summary : null;
  // Users and Roles read one and the same security summary: each takes its own figure from it.
  if (kpiId === 'users' && summary?.activeUsers != null) {
    return { value: String(summary.activeUsers), note: `Active users. ${summary.lockedUsers ?? 0} locked, ${summary.inactiveUsers ?? 0} inactive.` };
  }
  if (kpiId === 'roles' && summary?.roleCount != null) return { value: String(summary.roleCount) };

  if (typeof answer.total === 'number') return { value: String(answer.total) };
  const key = TOTAL_KEYS.find((name) => summary?.[name] != null);
  if (summary && key) return { value: String(summary[key]) };
  if (answer.kpis) return { value: String(Object.keys(answer.kpis).length) };
  if (Array.isArray(answer.customers)) return { value: String(answer.customers.length) };
  // An answer with no figure this tile knows: say that it came, never show a figure of something else.
  return { value: 'LOADED' };
}
