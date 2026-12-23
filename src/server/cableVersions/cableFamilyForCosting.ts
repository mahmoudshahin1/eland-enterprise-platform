/**
 * R13-10A review: the cable family that picks the margin rule and the scrap rules of a costing. A line pinned to a cable version is costed
 * with the family of THAT version (the family it was made with), never today's engineering mapping or today's cable. Only an unpinned
 * line uses the current mapping, then the current cable.
 */
export function cableFamilyForCosting(
  pinned: { snapshot: Record<string, string | number | null> } | null | undefined,
  mapping: { family?: string | null } | null | undefined,
  cable: { family?: string | null } | null | undefined
): string | null {
  // A version that states a family keeps it; one that states none falls back to the mapping's family (the old rule).
  if (pinned) return String(pinned.snapshot.family ?? '').trim() || mapping?.family || null;
  return mapping?.family || cable?.family || null;
}
