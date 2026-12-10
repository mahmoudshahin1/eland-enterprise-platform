/**
 * Optional per-run inputs a costing user may change on the calculate-cost call: quote currency, costing date and the
 * LME copper / aluminium prices (USD per metric tonne). Pure helpers: they only reshape the costing request.
 */
import type { StructuredCostingRequest } from '../../services/costingRequestService';

export interface CostingInputOverrides {
  currency?: string;
  /** YYYY-MM-DD */
  costingDate?: string;
  /** LME copper, USD per metric tonne. */
  copperUsdPerMt?: number;
  /** LME aluminium, USD per metric tonne. */
  aluminiumUsdPerMt?: number;
}

export type ParsedCostingOverrides = { ok: true; overrides: CostingInputOverrides } | { ok: false; error: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function positive(value: unknown, label: string): { value?: number; error?: string } {
  if (value === undefined || value === null || value === '') return {};
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return { error: `${label} must be a number greater than zero.` };
  return { value: n };
}

/** Reads the optional override fields of a request body; an absent body or absent fields mean "no override". */
export function parseCostingOverrides(body: unknown): ParsedCostingOverrides {
  if (!isRecord(body)) return { ok: true, overrides: {} };
  const overrides: CostingInputOverrides = {};
  if (body.currency !== undefined && body.currency !== null && body.currency !== '') {
    const currency = String(body.currency).trim().toUpperCase();
    if (!/^[A-Z]{2,4}$/.test(currency)) return { ok: false, error: 'currency must be a currency code such as USD.' };
    overrides.currency = currency;
  }
  if (body.costingDate !== undefined && body.costingDate !== null && body.costingDate !== '') {
    const date = String(body.costingDate).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
      return { ok: false, error: 'costingDate must be a date in YYYY-MM-DD format.' };
    }
    overrides.costingDate = date;
  }
  const cu = positive(body.copperUsdPerMt, 'copperUsdPerMt');
  if (cu.error) return { ok: false, error: cu.error };
  if (cu.value !== undefined) overrides.copperUsdPerMt = cu.value;
  const al = positive(body.aluminiumUsdPerMt, 'aluminiumUsdPerMt');
  if (al.error) return { ok: false, error: al.error };
  if (al.value !== undefined) overrides.aluminiumUsdPerMt = al.value;
  return { ok: true, overrides };
}

export function hasCostingOverrides(overrides: CostingInputOverrides | undefined): boolean {
  return Boolean(overrides && Object.values(overrides).some((v) => v !== undefined));
}

/** Returns a copy of the request with the overrides applied (metal prices become INQUIRY_OVERRIDE USD/MT header prices). */
export function applyCostingOverrides(request: StructuredCostingRequest, overrides: CostingInputOverrides | undefined): StructuredCostingRequest {
  if (!overrides || !hasCostingOverrides(overrides)) return request;
  const meta: Record<string, unknown> = { ...((request.commercialMetadata as Record<string, unknown> | undefined) || {}) };
  if (overrides.copperUsdPerMt !== undefined) {
    Object.assign(meta, { copperPriceRate: overrides.copperUsdPerMt, copperPriceUom: 'MT', copperPriceCurrency: 'USD', copperPriceSource: 'INQUIRY_OVERRIDE' });
  }
  if (overrides.aluminiumUsdPerMt !== undefined) {
    Object.assign(meta, { aluminiumPriceRate: overrides.aluminiumUsdPerMt, aluminiumPriceUom: 'MT', aluminiumPriceCurrency: 'USD', aluminiumPriceSource: 'INQUIRY_OVERRIDE' });
  }
  return {
    ...request,
    currency: overrides.currency ?? request.currency,
    costingDate: overrides.costingDate ?? request.costingDate,
    commercialMetadata: meta,
  };
}

export interface CostingInputDefaults {
  currency: string;
  /** YYYY-MM-DD */
  costingDate: string;
  /** From the inquiry header when it is stated in USD (per MT or per kg); null = the engine uses its market default. */
  copperUsdPerMt: number | null;
  aluminiumUsdPerMt: number | null;
}

function usdPerMt(rate: unknown, uom: unknown, currency: unknown): number | null {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (String(currency || 'USD').trim().toUpperCase() !== 'USD') return null;
  return String(uom || 'MT').trim().toLowerCase() === 'kg' ? n * 1000 : n;
}

/** Prefill values of the costing form, read from the inquiry header (never invents a metal price). */
export function inquiryCostingDefaults(
  inquiry: { currency: string | null; inquiryDate: Date | string | null; commercialMetadata: unknown },
  today: Date = new Date()
): CostingInputDefaults {
  const meta = (inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object' ? inquiry.commercialMetadata : {}) as Record<string, unknown>;
  const date = inquiry.inquiryDate ? new Date(inquiry.inquiryDate) : today;
  return {
    currency: (inquiry.currency || 'USD').toUpperCase(),
    costingDate: date.toISOString().slice(0, 10),
    copperUsdPerMt: usdPerMt(meta.copperPriceRate, meta.copperPriceUom, meta.copperPriceCurrency),
    aluminiumUsdPerMt: usdPerMt(meta.aluminiumPriceRate, meta.aluminiumPriceUom, meta.aluminiumPriceCurrency),
  };
}
