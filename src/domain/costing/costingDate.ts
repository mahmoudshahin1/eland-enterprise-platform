/** The day a costing or a price counts from, as YYYY-MM-DD; today when none is given. */
export function normalizeCostingDate(value?: string | Date | null): string {
  if (!value) return new Date().toISOString().slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value.slice(0, 10);
}
