/**
 * R13-14.5 (pure): which price of a raw material counts in one quotation. The preview and Costing done both read
 * prices through priceForQuotation, so they always agree:
 *  1. an approved price valid on the costing date;
 *  2. else a price typed in this quotation that waits for approval (it counts at once, with an alarm);
 *  3. else none (the material is Missing and counts as 0, with an alarm).
 * A rejected or replaced price never counts, and no other quotation sees a price before it is approved.
 */
import { getValidRawMaterialPrice, type StoredPriceRecord } from '../../services/rawMaterialPriceGovernanceService';
import { canonicalizePriceUom } from '../priceUom';

/** A price record with the quotation family it was typed in (null: entered in Raw Material Prices). */
export type QuotationPriceRecord = StoredPriceRecord & { quotationKey?: string | null };

/** All versions of one quotation share this key. The customer is part of it: another customer's inquiry may share an old group key. */
export function quotationPriceKey(row: { customerId: string; inquiryGroupKey?: string | null; inquiryNumber: string }): string {
  return `${row.customerId}|${row.inquiryGroupKey || row.inquiryNumber}`;
}

export const isWaitingPrice = (p: { workflowStatus: string }): boolean => p.workflowStatus === 'SUBMITTED' || p.workflowStatus === 'UNDER_REVIEW';

/** The price typed in this quotation that still waits for approval and applies on the costing date (the newest one). */
export function waitingPriceOf<T extends QuotationPriceRecord>(code: string, costingDate: Date, records: readonly T[], quotationKey: string | null | undefined): T | undefined {
  if (!quotationKey) return undefined;
  const key = code.trim().toUpperCase();
  return records
    .filter(
      (p) =>
        p.quotationKey === quotationKey &&
        p.rawMaterialCode.trim().toUpperCase() === key &&
        isWaitingPrice(p) &&
        p.price != null &&
        p.price > 0 &&
        Boolean(p.currency) &&
        (!p.effectiveFrom || p.effectiveFrom <= costingDate) &&
        (!p.effectiveTo || p.effectiveTo >= costingDate)
    )
    .sort((a, b) => b.revision - a.revision)[0];
}

export function priceForQuotation(
  code: string,
  costingDate: Date,
  records: QuotationPriceRecord[],
  quotationKey?: string | null
): ReturnType<typeof getValidRawMaterialPrice> & { /** Typed in this quotation and not approved yet. */ waiting: boolean } {
  const approved = getValidRawMaterialPrice(code, costingDate, 'kg', undefined, 'PER_KG', records, true);
  if (approved.code === 'PRICE_VALID') return { ...approved, waiting: false };
  const own = waitingPriceOf(code, costingDate, records, quotationKey);
  if (!own) return { ...approved, waiting: false };
  return { code: 'PRICE_VALID', priceRecord: own, price: own.price!, currency: own.currency!, message: notApprovedYetText(code, own), waiting: true };
}

const AMOUNT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });

/** "2,150 USD per tonne" */
export function priceAmountText(p: Pick<StoredPriceRecord, 'price' | 'currency' | 'uom'>): string {
  return `${AMOUNT.format(p.price ?? 0)} ${p.currency ?? ''} per ${canonicalizePriceUom(p.uom) === 'MT' ? 'tonne' : 'kg'}`;
}

/** "PVC-01: 2,150 USD per tonne, not approved yet." */
export const notApprovedYetText = (code: string, p: Pick<StoredPriceRecord, 'price' | 'currency' | 'uom'>): string => `${code}: ${priceAmountText(p)}, not approved yet.`;

export interface TypedPriceInput {
  materialCode: string;
  price: number;
  currency: string;
  /** Per kg or per tonne. */
  per: 'kg' | 'tonne';
  /** The waiting price it takes the place of, as the person saw it; null when they saw none. */
  replaces: string | null;
  /** Who sells it, when Procurement gave the price. */
  supplier?: string | null;
}

export const TYPED_PRICE_CURRENCIES = ['USD', 'EUR', 'LE', 'GBP', 'SAR', 'AED'] as const;

const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** A typed amount: a number above zero, or a plain decimal text ("2150" or "2150.5"). A comma is refused, never guessed. */
export function typedAmount(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Checks the prices a person typed; the first problem in words, or the clean list. */
export function checkTypedPrices(body: unknown): { ok: true; prices: TypedPriceInput[] } | { ok: false; error: string } {
  const list = record(body).prices;
  if (!Array.isArray(list) || list.length === 0) return { ok: false, error: 'Enter at least one price.' };
  const prices: TypedPriceInput[] = [];
  for (const item of list) {
    const row = record(item);
    const materialCode = String(row.materialCode ?? '').trim();
    if (!materialCode) return { ok: false, error: 'Name the material of each price.' };
    if (prices.some((p) => p.materialCode.toUpperCase() === materialCode.toUpperCase())) return { ok: false, error: `${materialCode} is in the list twice.` };
    const price = typedAmount(row.price);
    if (price === null) return { ok: false, error: `Enter a price above zero for ${materialCode}, in digits with a point for decimals.` };
    const currency = String(row.currency ?? '').trim().toUpperCase();
    if (!(TYPED_PRICE_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, error: `Choose a currency for ${materialCode}.` };
    if (row.per !== 'kg' && row.per !== 'tonne') return { ok: false, error: `Say whether the price of ${materialCode} is per kg or per tonne.` };
    prices.push({ materialCode, price, currency, per: row.per, replaces: typeof row.replaces === 'string' && row.replaces ? row.replaces : null });
  }
  return { ok: true, prices };
}

/** Checks one drum's typed price. */
export function checkTypedDrumPrice(body: unknown): { ok: true; drumCode: string; price: number; currency: string } | { ok: false; error: string } {
  const row = record(body);
  const drumCode = String(row.drumCode ?? '').trim();
  if (!drumCode) return { ok: false, error: 'Name the drum.' };
  const price = typedAmount(row.price);
  if (price === null) return { ok: false, error: `Enter a price above zero for drum ${drumCode}, in digits with a point for decimals.` };
  const currency = String(row.currency ?? '').trim().toUpperCase();
  if (!(TYPED_PRICE_CURRENCIES as readonly string[]).includes(currency)) return { ok: false, error: `Choose a currency for drum ${drumCode}.` };
  return { ok: true, drumCode, price, currency };
}

/**
 * How a typed price is stored. The price lookup prefers a material's per-kg prices over its per-tonne ones, also when the
 * per-kg one has ended, so a price typed per tonne for a material that has an approved per-kg price is kept per kg: the
 * same money, and approving it keeps the quotation's total.
 */
export function storedAmount(input: Pick<TypedPriceInput, 'price' | 'per'>, approved: ReadonlyArray<{ uom?: string | null }>): { price: number; uom: 'kg' | 'MT' } {
  if (input.per === 'kg') return { price: input.price, uom: 'kg' };
  if (approved.some((p) => canonicalizePriceUom(p.uom) === 'KG')) return { price: Number((input.price / 1000).toFixed(8)), uom: 'kg' };
  return { price: input.price, uom: 'MT' };
}

const DAY_MS = 86_400_000;

/**
 * The days a price typed for this costing date applies: from the costing date, up to the day before the next approved
 * price of the material starts (no end when there is none).
 */
export function typedPricePeriod(costingDate: Date, approved: ReadonlyArray<{ effectiveFrom?: Date | null }>): { effectiveFrom: Date; effectiveTo: Date | null } {
  const next = approved
    .map((p) => p.effectiveFrom?.getTime() ?? null)
    .filter((t): t is number => t !== null && t > costingDate.getTime())
    .sort((a, b) => a - b)[0];
  if (next === undefined) return { effectiveFrom: costingDate, effectiveTo: null };
  const dayBefore = new Date(new Date(next).toISOString().slice(0, 10)).getTime() - DAY_MS;
  return { effectiveFrom: costingDate, effectiveTo: new Date(Math.max(dayBefore, costingDate.getTime())) };
}

/** The prices a locked costing used before they were approved (a costing locked before R13-14.5 names none). */
export function notApprovedPricesOfCosting(outputSnapshot: unknown): Array<{ materialCode: string; priceId: string }> {
  const materials = record(record(record(outputSnapshot).costSheet).input).materials;
  if (!Array.isArray(materials)) return [];
  return materials
    .map(record)
    .filter((m) => m.priceApproved === false && typeof m.priceId === 'string')
    .map((m) => ({ materialCode: String(m.code ?? ''), priceId: String(m.priceId) }));
}

/** Costing reads the material's name; every other reader (Sales) does not. */
export const priceRejectedAfterCosting = (materialCode: string | null): string =>
  materialCode
    ? `${materialCode} price was rejected after Costing done. Calculate again.`
    : 'A raw material price was rejected after Costing done. Costing has to calculate again.';

/** One price Costing asked Procurement for. */
export interface OpenPriceRequest {
  id: string;
  materialCode: string;
  description: string | null;
  quotation: string;
  askedBy: string;
  askedAt: string;
  note: string | null;
  appliesFrom: string;
}
