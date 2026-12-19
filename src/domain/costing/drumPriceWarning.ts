/**
 * The one wording of the "No drum price for X, Y; packing was treated as 0." costing warning.
 * Written by the drum plan loaders (defaultDrumPlan.ts, costSheetReferenceLoaders.ts) into the stored costing;
 * read back by the Sales offer readiness (drumReadiness.ts) and the cost breakdown (CostSheetBreakdownView.tsx).
 * Keep the writer and the reader here together so a wording change cannot break the reading.
 */

const NO_DRUM_PRICE = /No drum price for ([^;]+);/i;

/** The warning for the drum codes that have no unit price (each code once, in the given order). */
export function formatNoDrumPriceWarning(drumCodes: Iterable<string>): string {
  const codes = Array.from(new Set(Array.from(drumCodes, (c) => c.trim()).filter(Boolean)));
  return `No drum price for ${codes.join(', ')}; packing was treated as 0.`;
}

/** The drum codes named by a "No drum price" warning, or null when the text is another warning. */
export function parseNoDrumPriceWarning(warning: string): string[] | null {
  const list = NO_DRUM_PRICE.exec(warning)?.[1];
  if (!list) return null;
  const codes = list.split(',').map((c) => c.trim()).filter(Boolean);
  return codes.length ? codes : null;
}
