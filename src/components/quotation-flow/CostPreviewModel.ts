/**
 * Costing's cost preview on screen (pure): number and date formats, the cost parts shown as columns, and the
 * plain-words lines for prices, rates and what stops Costing done. The numbers themselves come from the server.
 */
import type { CostPreview, CostPreviewExchangeRate, CostPreviewMetal, CostPreviewParts } from '../../services/quotationFlowApiService';

export const COST_PREVIEW_LABEL = 'Preview: not saved. Costing done saves and locks it.';

/** The cost parts, in the order the cost builds up, with their column titles. */
export const COST_PART_COLUMNS: ReadonlyArray<{ key: keyof CostPreviewParts; title: string }> = [
  { key: 'metal', title: 'Copper / aluminium' },
  { key: 'otherMaterials', title: 'Other materials' },
  { key: 'scrap', title: 'Scrap' },
  { key: 'drums', title: 'Drums' },
  { key: 'overheads', title: 'Overheads' },
  { key: 'shipping', title: 'Freight & insurance' },
];

const MONEY = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PER_METRE = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const METRES = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const RATE = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

export const money = (n: number | null | undefined): string => (n == null ? '—' : MONEY.format(n));
export const perMetre = (n: number | null | undefined): string => (n == null ? '—' : PER_METRE.format(n));
export const metres = (n: number): string => `${METRES.format(n)} m`;

/** A YYYY-MM-DD day as "10 Dec 2026". */
export function dayText(day: string | null | undefined): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function metalText(m: CostPreviewMetal): string {
  const date = dayText(m.quoteDate);
  return `${m.metal}: ${MONEY.format(m.usdPerTonne)} USD per tonne (${m.source}${date ? `, quoted ${date}` : ', no quote date'})`;
}

export function rateText(r: CostPreviewExchangeRate): string {
  const date = dayText(r.date);
  return `1 ${r.currency} = ${RATE.format(r.rate)} ${r.toCurrency} (${r.source}${date ? `, from ${date}` : ''})`;
}

/** What stops Costing done, one line each (the whole quotation first). */
export function blockerLines(preview: CostPreview): string[] {
  const lines = preview.lines.filter((l) => l.blocker).map((l) => `Line ${l.lineNumber}${l.materialNumber ? ` (${l.materialNumber})` : ''}: ${l.blocker}`);
  return preview.quotationBlocker ? [preview.quotationBlocker, ...lines] : lines;
}

/** The total row's caption: the whole quotation, or only the lines that can be costed. */
export function totalCaption(preview: CostPreview): string {
  if (preview.complete) return preview.currency ? `Total for the quotation (${preview.currency})` : 'Total for the quotation';
  const priced = preview.lines.filter((l) => l.lineTotal !== null).length;
  return `Total of the lines that can be costed (${priced} of ${preview.lines.length})`;
}
