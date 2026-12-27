/**
 * Delivery and VAT choices of an ordinary quotation (owner, 27 Dec 2026). Sales chooses how the cables are delivered,
 * Costing enters the transport and insurance amounts, Admin and Costing give the VAT rate. Every field is optional:
 * with nothing chosen the figures are exactly what they were before. VIP requests never come here. Pure domain.
 */

export type DeliveryChoice = 'COLLECT' | 'SITE_INSIDE' | 'SITE_SEPARATE';
export type VatMode = 'INCLUDED' | 'ADDED';

export const EXPORT_INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CPT', 'CIF', 'CIP', 'DAP', 'DDP'] as const;
/** The seller pays no carriage: a transport amount is not charged. */
const NO_CARRIAGE: readonly string[] = ['EXW'];
const INSURED: readonly string[] = ['CIF', 'CIP'];

export interface SalesTerms {
  delivery: DeliveryChoice | null;
  vatMode: VatMode | null;
  /** Export only: the incoterm Sales chose here. An incoterm the quotation already had, not chosen here, changes nothing. */
  incoterm: string | null;
}

export const NO_SALES_TERMS: SalesTerms = { delivery: null, vatMode: null, incoterm: null };
export const SALES_TERMS_META_KEY = 'salesTerms';
export const QUOTATION_VAT_META_KEY = 'quotationVat';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): T | null => (list.includes(v as T) ? (v as T) : null);

export function readSalesTerms(metadata: unknown): SalesTerms {
  const raw = isRecord(metadata) && isRecord(metadata[SALES_TERMS_META_KEY]) ? (metadata[SALES_TERMS_META_KEY] as Record<string, unknown>) : {};
  return {
    delivery: oneOf(raw.delivery, ['COLLECT', 'SITE_INSIDE', 'SITE_SEPARATE'] as const),
    vatMode: oneOf(raw.vatMode, ['INCLUDED', 'ADDED'] as const),
    incoterm: oneOf(String(raw.incoterm ?? '').toUpperCase(), EXPORT_INCOTERMS),
  };
}

/** A VAT rate in percent. Empty is null (no VAT is worked out); 0 is a real rate. */
export function vatRate(value: unknown): number | null {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

const cents = (n: number) => Math.round((n + Number.EPSILON) * 100);

/** Shares `total` over `weights` to the cent, so the parts add up to it exactly (largest remainder). */
export function allocate(total: number, weights: readonly number[]): number[] {
  const all = cents(total);
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0);
  if (!weights.length) return [];
  const exact = weights.map((w) => (sum > 0 ? (all * Math.max(0, w)) / sum : all / weights.length));
  const parts = exact.map(Math.floor);
  let left = all - parts.reduce((a, p) => a + p, 0);
  for (const i of exact.map((x, i) => [x - parts[i], i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((p) => p[1])) {
    if (left <= 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts.map((p) => p / 100);
}

export interface TermsInput {
  marketRegion: string | null | undefined;
  terms: SalesTerms;
  /** The priced total of each cable line. */
  lineTotals: readonly number[];
  /** Costing's amounts; null when not entered (never read as free). */
  transport: number | null;
  insurance: number | null;
  /** The rate that applies to this quotation. */
  vatRatePercent: number | null;
}

export interface TermsResult {
  /** The cable lines as the offer shows them (transport inside the price and included VAT are in them). */
  lineTotals: number[];
  productsTotal: number;
  /** The transport and insurance lines of their own; null when there is no such line. */
  transportLine: number | null;
  insuranceLine: number | null;
  /** True when the transport is inside the cable prices. */
  transportInside: boolean;
  vat: { ratePercent: number; amount: number; mode: VatMode } | null;
  grandTotal: number;
  /** What Costing still has to enter or check, in words. */
  reminders: string[];
}

export function applySalesTerms(input: TermsInput): TermsResult {
  const { terms } = input;
  const local = input.marketRegion === 'LOCAL';
  const delivery = local ? terms.delivery : null;
  const incoterm = !local && input.marketRegion ? terms.incoterm : null;
  const reminders: string[] = [];

  const noCarriage = delivery === 'COLLECT' || (incoterm !== null && NO_CARRIAGE.includes(incoterm));
  const delivers = delivery === 'SITE_INSIDE' || delivery === 'SITE_SEPARATE' || (incoterm !== null && !NO_CARRIAGE.includes(incoterm));
  if (delivers && input.transport === null) reminders.push('Enter the transport amount: it is not in the price yet.');
  const insured = incoterm !== null && INSURED.includes(incoterm);
  if (insured && input.insurance === null) reminders.push(`${incoterm} needs an insurance amount: none is in the price yet.`);

  const transport = noCarriage ? 0 : (input.transport ?? 0);
  const insurance = insured ? (input.insurance ?? 0) : 0;
  const inside = delivery === 'SITE_INSIDE' && input.transport !== null;

  const cables = input.lineTotals.reduce((a, n) => a + n, 0);
  let lineTotals = inside ? allocate(cables + transport, input.lineTotals) : [...input.lineTotals];
  let transportLine = !inside && !noCarriage && input.transport !== null ? transport : null;
  let insuranceLine = insured && input.insurance !== null ? insurance : null;
  const base = (cents(cables) + cents(transport) + cents(insurance)) / 100;

  let vat: TermsResult['vat'] = null;
  let grandTotal = base;
  const rate = local ? input.vatRatePercent : null;
  if (rate !== null && !terms.vatMode) reminders.push('Sales has not chosen whether the price includes VAT: no VAT is worked out.');
  if (rate !== null && terms.vatMode) {
    const gross = cents(base * (1 + rate / 100)) / 100;
    vat = { ratePercent: rate, amount: (cents(gross) - cents(base)) / 100, mode: terms.vatMode };
    grandTotal = gross;
    if (terms.vatMode === 'INCLUDED') {
      const parts = [...lineTotals, ...(transportLine === null ? [] : [transportLine]), ...(insuranceLine === null ? [] : [insuranceLine])];
      const shown = allocate(gross, parts);
      lineTotals = shown.slice(0, lineTotals.length);
      let next = lineTotals.length;
      if (transportLine !== null) transportLine = shown[next++];
      if (insuranceLine !== null) insuranceLine = shown[next];
    }
  }
  return {
    lineTotals,
    productsTotal: lineTotals.reduce((a, n) => a + cents(n), 0) / 100,
    transportLine,
    insuranceLine,
    transportInside: inside,
    vat,
    grandTotal,
    reminders,
  };
}
