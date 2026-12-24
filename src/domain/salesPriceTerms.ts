/**
 * The margin and discount Sales enters on its own quotation (owner decision, 24 Dec), for every cable or for one. Pure.
 * Margin is on the price, as the pricing rules' gross margin: price = cost / (1 - margin). The discount is taken off that
 * price. Nothing entered: the approved pricing rule decides the margin and there is no discount, as before.
 */

/** The highest discount Sales gives without a Sales manager's reasoned approval, when the pricing rule sets no other. */
export const DEFAULT_MAX_DISCOUNT_PERCENT = 15;

export interface PriceTerms {
  /** Percent of the price; null = not entered. */
  marginPercent: number | null;
  /** Percent off the price; null = not entered. */
  discountPercent: number | null;
}

export interface SalesPriceTerms extends PriceTerms {
  /** One cable's own values, by quotation line id; a value left out (null) follows the quotation's. */
  lines: Array<PriceTerms & { lineId: string }>;
}

export const NO_TERMS: PriceTerms = { marginPercent: null, discountPercent: null };

/** What one cable is priced with: its own value, else the quotation's. */
export function termsForLine(quotation: PriceTerms, line: PriceTerms): PriceTerms {
  return { marginPercent: line.marginPercent ?? quotation.marginPercent, discountPercent: line.discountPercent ?? quotation.discountPercent };
}

function percentOf(value: unknown, name: string, where: string, max: number): { value: number | null } | { error: string } {
  if (value === null || value === undefined || value === '') return { value: null };
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN;
  if (!Number.isFinite(n) || n < 0 || n > max) return { error: `${name}${where} must be a number from 0 to ${max}.` };
  return { value: Math.round(n * 10000) / 10000 };
}

function readTerms(input: Record<string, unknown>, where: string): { terms: PriceTerms } | { error: string } {
  const margin = percentOf(input.marginPercent, 'Margin %', where, 99);
  if ('error' in margin) return margin;
  const discount = percentOf(input.discountPercent, 'Discount %', where, 100);
  if ('error' in discount) return discount;
  return { terms: { marginPercent: margin.value, discountPercent: discount.value } };
}

/** The terms as a request sent them, checked; `lines` names the quotation's lines by id. */
export function parseSalesPriceTerms(input: unknown, quotationLines: ReadonlyArray<{ id: string; lineNumber: number }>): { terms: SalesPriceTerms } | { error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: 'The margin and discount are not readable.' };
  const body = input as Record<string, unknown>;
  const head = readTerms(body, '');
  if ('error' in head) return head;
  const lines: SalesPriceTerms['lines'] = [];
  for (const raw of Array.isArray(body.lines) ? body.lines : []) {
    const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const line = quotationLines.find((l) => l.id === row.lineId);
    if (!line) return { error: 'A cable of the margin and discount is not on this quotation. Refresh and try again.' };
    if (lines.some((l) => l.lineId === line.id)) return { error: `Line ${line.lineNumber} is given twice.` };
    const own = readTerms(row, ` of line ${line.lineNumber}`);
    if ('error' in own) return own;
    lines.push({ lineId: line.id, ...own.terms });
  }
  return { terms: { ...head.terms, lines } };
}

/** Where a quotation sent back to Costing keeps the margin and discount of its removed draft offer (inquiry commercialMetadata; never sent to customers). */
export const KEPT_SALES_PRICE_TERMS_KEY = 'keptSalesPriceTerms';

export interface KeptSalesPriceTerms extends PriceTerms {
  /** By inquiry line id: the offer's own lines are made again. */
  byInquiryLine: Record<string, PriceTerms>;
}

export function keepSalesPriceTerms(offer: StoredTermsRow & { lines: ReadonlyArray<StoredTermsRow & { inquiryLineId?: string | null }> }): KeptSalesPriceTerms {
  return { ...storedTerms(offer), byInquiryLine: Object.fromEntries(offer.lines.filter((l) => l.inquiryLineId).map((l) => [l.inquiryLineId as string, storedTerms(l)])) };
}

/** The columns a new draft starts with (for the quotation, or for one inquiry line): what the removed draft had, else nothing. */
export function keptTermsData(metadata: unknown, inquiryLineId?: string): { salesMarginPercent: number | null; salesDiscountPercent: number | null } {
  const kept = metadata && typeof metadata === 'object' ? ((metadata as Record<string, unknown>)[KEPT_SALES_PRICE_TERMS_KEY] as KeptSalesPriceTerms | undefined) : undefined;
  const terms = inquiryLineId === undefined ? kept : kept?.byInquiryLine?.[inquiryLineId];
  return { salesMarginPercent: terms?.marginPercent ?? null, salesDiscountPercent: terms?.discountPercent ?? null };
}

/** The margin and discount boxes as typed, for every cable and per cable (by quotation line id); '' = not entered. */
export interface PriceTermsDraft {
  margin: string;
  discount: string;
  lines: Record<string, { margin: string; discount: string }>;
}

/** The typed boxes as the request the server checks; the same check, so the page says what is wrong before sending. */
export function readPriceTermsDraft(draft: PriceTermsDraft, quotationLines: ReadonlyArray<{ id: string; lineNumber: number }>): { terms: SalesPriceTerms } | { error: string } {
  return parseSalesPriceTerms(
    {
      marginPercent: draft.margin,
      discountPercent: draft.discount,
      lines: quotationLines.map((l) => ({ lineId: l.id, marginPercent: draft.lines[l.id]?.margin, discountPercent: draft.lines[l.id]?.discount })),
    },
    quotationLines
  );
}

/** The boxes filled with what is saved on the quotation. */
export function savedPriceTermsDraft(quotation: StoredTermsRow & { lines: ReadonlyArray<StoredTermsRow & { id: string }> }): PriceTermsDraft {
  const text = (value: unknown) => String(storedPercent(value) ?? '');
  const boxes = (row: StoredTermsRow) => ({ margin: text(row.salesMarginPercent), discount: text(row.salesDiscountPercent) });
  return { ...boxes(quotation), lines: Object.fromEntries(quotation.lines.map((l) => [l.id, boxes(l)])) };
}

/** A row holding the percentages Sales entered (the quotation or one of its lines). */
interface StoredTermsRow {
  salesMarginPercent?: unknown;
  salesDiscountPercent?: unknown;
}

/** A stored percent (a Prisma Decimal, a string or a number) as a number; null when not entered. */
export function storedPercent(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** The terms saved on a quotation or one of its lines. */
export function storedTerms(row: StoredTermsRow): PriceTerms {
  return { marginPercent: storedPercent(row.salesMarginPercent), discountPercent: storedPercent(row.salesDiscountPercent) };
}
