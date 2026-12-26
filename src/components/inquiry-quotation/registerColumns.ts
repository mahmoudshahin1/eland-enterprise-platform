/**
 * How the staff register shares its columns (shape A): a short fact stands under the one it belongs to, so ten columns
 * hold what fifteen did and long names keep room to wrap. What a user shows or hides stays theirs: a companion whose main
 * column is hidden gets a column of its own.
 */
const COMPANIONS: Record<string, readonly string[]> = {
  inquiryNumber: ['versionNo', 'inquiryDate'],
  customerName: ['projectName'],
  estimatedValue: ['currency'],
  quotationOwner: ['salesAgent'],
  updatedAt: ['modifiedBy'],
};

/** Companions that need their name beside them, because the value alone could be read as the main one's. */
const NAMED = new Set(['salesAgent']);

export interface RegisterColumn<C> {
  col: C;
  under: Array<{ col: C; named: boolean }>;
}

export function registerColumns<C extends { id: string }>(visible: readonly C[]): RegisterColumn<C>[] {
  const byId = new Map(visible.map((c) => [c.id, c] as const));
  const taken = new Set(visible.flatMap((c) => COMPANIONS[c.id] ?? []).filter((id) => byId.has(id)));
  return visible
    .filter((c) => !taken.has(c.id))
    .map((col) => ({
      col,
      under: (COMPANIONS[col.id] ?? []).flatMap((id) => (byId.has(id) ? [{ col: byId.get(id)!, named: NAMED.has(id) }] : [])),
    }));
}
