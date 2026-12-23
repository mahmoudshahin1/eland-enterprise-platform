/**
 * R13-8A: the plans of a study read are worked out once per quotation fingerprint and kept for a short time, so repeated
 * reads of the same quotation do not run the engine each time. The key carries everything the plans depend on (the
 * quotation's own fingerprint, the hash of the master data it reads and the stuffing mode); saving a plan and checking an
 * arrangement never use it. Small and in memory only.
 */
const TTL_MS = 60_000;
const MAX_ENTRIES = 100;

const entries = new Map<string, { at: number; value: unknown }>();
export const studyPlanCacheStats = { hits: 0, misses: 0 };

export function cachedStudyPlans<T>(key: string, build: () => T, nowMs: number = Date.now()): T {
  const found = entries.get(key);
  if (found && nowMs - found.at < TTL_MS) {
    studyPlanCacheStats.hits += 1;
    return found.value as T;
  }
  studyPlanCacheStats.misses += 1;
  const value = build();
  entries.delete(key);
  entries.set(key, { at: nowMs, value });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return value;
}

export function clearStudyPlanCache(): void {
  entries.clear();
  studyPlanCacheStats.hits = 0;
  studyPlanCacheStats.misses = 0;
}

export function studyPlanCacheSize(): number {
  return entries.size;
}
