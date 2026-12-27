/**
 * Delivery and VAT choices of an ordinary quotation (owner, 27 Dec 2026). Sales chooses how the cables are delivered,
 * Costing enters the transport and insurance amounts, Admin and Costing give the VAT rate. Every field is optional:
 * with nothing chosen the figures are exactly what they were before. VIP requests never come here. Pure domain.
 */
import { sameCurrency } from './currencyConversion';
import { quotationFreightTotal } from './costing/quotationFreight';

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
export const INSURANCE_META_KEY = 'quotationInsurance';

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

/** The insurance Costing entered, in the quotation's currency; null when none (never read as free). */
export function readQuotationInsurance(metadata: unknown, currency?: string | null): number | null {
  const raw = isRecord(metadata) && isRecord(metadata[INSURANCE_META_KEY]) ? (metadata[INSURANCE_META_KEY] as Record<string, unknown>) : null;
  if (!raw || typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount < 0) return null;
  if (currency && raw.currency && !sameCurrency(String(raw.currency), currency)) return null;
  return raw.amount;
}

export interface QuotationVat {
  ratePercent: number;
  /** COSTING: typed for this quotation only; the others are copied from the settings when it is priced. */
  source: 'GENERAL' | 'CUSTOMER' | 'COSTING';
  by?: string;
  at?: string;
}

export function readQuotationVat(metadata: unknown): QuotationVat | null {
  const raw = isRecord(metadata) && isRecord(metadata[QUOTATION_VAT_META_KEY]) ? (metadata[QUOTATION_VAT_META_KEY] as Record<string, unknown>) : null;
  const rate = raw ? vatRate(raw.ratePercent) : null;
  return raw && rate !== null ? ({ ...raw, ratePercent: rate } as unknown as QuotationVat) : null;
}

/** What the chosen delivery or incoterm still waits for, in words for whoever reads the price; empty on collection, EXW or FCA. */
export function missingCarriageWarnings(metadata: unknown, currency?: string | null): string[] {
  const { delivery, incoterm } = readSalesTerms(metadata);
  const delivers = incoterm ? !NO_CARRIAGE.includes(incoterm) : delivery === 'SITE_INSIDE' || delivery === 'SITE_SEPARATE';
  const warnings: string[] = [];
  if (delivers && quotationFreightTotal(metadata, currency) === null) warnings.push('The transport amount is not in this price yet.');
  if (incoterm && INSURED.includes(incoterm) && readQuotationInsurance(metadata, currency) === null) warnings.push('The insurance amount is not in this price yet.');
  return warnings;
}

/** Whether Sales chose anything: with nothing chosen every figure and word stays as before. */
export const hasSalesTerms = (terms: SalesTerms) => Boolean(terms.delivery || terms.vatMode || terms.incoterm);

/**
 * The choices applied to a quotation read from its metadata. Sales saves an incoterm only on an export quotation and
 * delivery and VAT only on a Local one, so the incoterm tells which of the two it is.
 */
export function quotationTermsResult(lineTotals: readonly number[], metadata: unknown, currency?: string | null, fallbackTransport: number | null = null): TermsResult {
  const terms = readSalesTerms(metadata);
  return applySalesTerms({
    marketRegion: terms.incoterm ? 'EXPORT' : 'LOCAL',
    terms,
    lineTotals,
    transport: quotationFreightTotal(metadata, currency) ?? fallbackTransport,
    insurance: readQuotationInsurance(metadata, currency),
    vatRatePercent: readQuotationVat(metadata)?.ratePercent ?? null,
  });
}

/**
 * What comes on top of the cables' priced total: transport, insurance and VAT. With nothing chosen it is Costing's
 * freight alone, as before (null when none was entered).
 */
export function quotationExtrasTotal(cables: number, metadata: unknown, currency?: string | null): number | null {
  if (!hasSalesTerms(readSalesTerms(metadata))) return quotationFreightTotal(metadata, currency);
  return (cents(quotationTermsResult([cables], metadata, currency).grandTotal) - cents(cables)) / 100;
}

/** The metadata without Costing's freight: an order of a quotation whose freight another of its orders carries. */
export function withoutFreightEntry(metadata: unknown): unknown {
  if (!isRecord(metadata)) return metadata;
  const { quotationFreight: _freight, ...rest } = metadata;
  return rest;
}
