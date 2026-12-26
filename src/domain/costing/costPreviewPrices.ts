/**
 * Costing's screen (pure): the price behind each BOM material, in the words Costing reads, and the strip with both
 * metals and the exchange rates. The price is the one the costing engine looks up (getValidRawMaterialPrice); nothing
 * is worked out again here, and a missing figure is always said, never shown as 0.
 */
import type { PriceValidationResultCode, StoredPriceRecord } from '../../services/rawMaterialPriceGovernanceService';
import { canonicalizePriceUom } from '../priceUom';
import { isWaitingPrice, type QuotationPriceRecord } from './quotationPrice';
import type { CostPreviewExchangeRate, CostPreviewMetal } from './costPreview';

export type BomPriceState = 'LME' | 'APPROVED' | 'NOT_APPROVED' | 'MISSING' | 'EXPIRED' | 'UNIT_NOT_USABLE' | 'OVERLAP';

export const BOM_PRICE_STATE_LABEL: Readonly<Record<BomPriceState, string>> = {
  LME: 'LME',
  APPROVED: 'Approved',
  NOT_APPROVED: 'Not approved yet',
  MISSING: 'Missing',
  EXPIRED: 'Expired',
  UNIT_NOT_USABLE: 'Approved, but its unit cannot be used',
  OVERLAP: 'Two approved prices overlap',
};

/** The price of one BOM material on the quotation's costing date. */
export interface CostPreviewBomPrice {
  state: BomPriceState;
  /** Null when there is no figure to show (never 0 in its place). */
  price: number | null;
  currency: string | null;
  /** "tonne", "kg", or the unit as it is stored. */
  per: string | null;
  source: string | null;
  /** The day the price applies from; for an expired price the day it ended. YYYY-MM-DD. */
  date: string | null;
  /** One line more when the state alone does not say it. */
  note: string | null;
  /** R13-14.5: the price typed in this quotation that waits for approval. */
  waiting?: { priceId: string; typedBy: string | null; typedAt: string } | null;
  /** A market metal: its price is the LME's, entered in the metal prices, never here and never asked from Procurement. */
  metal?: boolean;
}

const dayOf = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);

/** "tonne" and "kg" for the two units the costing converts; any other unit as stored. */
export function pricePerText(uom: string | null | undefined): string | null {
  const unit = canonicalizePriceUom(uom);
  if (unit === 'MT') return 'tonne';
  if (unit === 'KG') return 'kg';
  return uom?.trim() || null;
}

const newestFirst = (a: StoredPriceRecord, b: StoredPriceRecord) => (b.effectiveFrom?.getTime() ?? 0) - (a.effectiveFrom?.getTime() ?? 0);

function shown(state: BomPriceState, r: StoredPriceRecord | undefined, note: string | null = null, date = dayOf(r?.effectiveFrom)): CostPreviewBomPrice {
  const price = r?.price != null && r.price > 0 ? r.price : null;
  return {
    state,
    price,
    currency: price != null ? r?.currency ?? null : null,
    per: price != null ? pricePerText(r?.uom) : null,
    source: r?.supplier || r?.source || null,
    date,
    note,
  };
}

const missing = (note: string | null): CostPreviewBomPrice => ({ state: 'MISSING', price: null, currency: null, per: null, source: null, date: null, note });

/**
 * The state of a raw material that is not a market metal, from the engine's own lookup and the material's current
 * price records (approved or not).
 */
export function bomPriceFromLookup(
  lookup: { code: PriceValidationResultCode; priceRecord?: StoredPriceRecord; waiting?: boolean },
  records: readonly QuotationPriceRecord[],
  costingDate: Date
): CostPreviewBomPrice {
  const approved = records.filter((r) => r.workflowStatus === 'APPROVED').sort(newestFirst);
  switch (lookup.code) {
    case 'PRICE_VALID':
      return shown(lookup.waiting ? 'NOT_APPROVED' : 'APPROVED', lookup.priceRecord);
    case 'PRICE_EXPIRED': {
      const ended = approved
        .filter((r) => r.effectiveTo && r.effectiveTo < costingDate)
        .sort((a, b) => b.effectiveTo!.getTime() - a.effectiveTo!.getTime())[0];
      return shown('EXPIRED', ended, null, dayOf(ended?.effectiveTo));
    }
    case 'PRICE_UOM_INCOMPATIBLE':
    case 'PRICE_UOM_MISMATCH':
    case 'PRICE_UOM_REQUIRED':
      return shown('UNIT_NOT_USABLE', approved[0]);
    case 'PRICE_PERIOD_OVERLAP':
      return { ...missing(null), state: 'OVERLAP' };
    case 'PRICE_CURRENCY_MISMATCH':
      return missing('The approved price has no currency.');
    case 'RAW_MATERIAL_NOT_FOUND':
      return missing('Not in Raw Materials.');
    default: {
      const later = [...approved].reverse().find((r) => r.effectiveFrom && r.effectiveFrom > costingDate);
      if (later) return missing(`An approved price starts on ${dayOf(later.effectiveFrom)}, after the costing date.`);
      if (records.some(isWaitingPrice)) {
        return missing('A price is waiting for approval in Raw Material Prices.');
      }
      return missing(null);
    }
  }
}

/** What Costing may enter and decide from inside the quotation (R13-14.5); the server checks each of them again. */
export interface CostPreviewPriceEntry {
  /** The quotation's costing date: a typed price applies from this day. YYYY-MM-DD. */
  appliesFrom: string;
  canType: boolean;
  canApprove: boolean;
  canPriceDrums: boolean;
  currencies: string[];
  /** Drums of the quotation with no price in the Drum Master. */
  drums: Array<{ drumCode: string; lineNumbers: number[] }>;
  /** What was asked from Procurement on this quotation: the newest request of each material. */
  requests?: CostPreviewPriceRequest[];
}

/** One price asked from Procurement, as Costing sees it. */
export interface CostPreviewPriceRequest {
  materialCode: string;
  status: 'OPEN' | 'ANSWERED' | 'DECLINED';
  askedBy: string;
  askedAt: string;
  note: string | null;
  answeredBy: string | null;
  answeredAt: string | null;
  /** Why Procurement cannot supply a price. */
  reason: string | null;
}

/** The materials whose price can be entered from the quotation. */
export const canEnterPrice = (state: BomPriceState): boolean => state === 'MISSING' || state === 'EXPIRED' || state === 'NOT_APPROVED';

/** One metal of the strip; usdPerTonne is null when no price is on the quotation or published. */
export interface CostPreviewMetalRate extends Omit<CostPreviewMetal, 'usdPerTonne' | 'source'> {
  usdPerTonne: number | null;
  source: string | null;
  /** False when no cable of the quotation uses the metal. */
  used: boolean;
  /** Why there is no figure, when it is more than "no published price". */
  note: string | null;
}

/** One exchange rate of the strip; rate is null when none is set. */
export interface CostPreviewExchangeRateRow extends Omit<CostPreviewExchangeRate, 'rate' | 'source'> {
  rate: number | null;
  source: string | null;
}

/** Copper, aluminium and the exchange rates of the quotation, shown whether or not a cable can be costed. */
export interface CostPreviewRateStrip {
  metals: CostPreviewMetalRate[];
  exchangeRates: CostPreviewExchangeRateRow[];
}

/** The strip from the quotation, with the engine's own figures wherever the engine ran. */
export function rateStripWithEngine(
  strip: CostPreviewRateStrip,
  metals: readonly CostPreviewMetal[],
  exchangeRates: readonly CostPreviewExchangeRate[]
): CostPreviewRateStrip {
  const known = new Set(strip.exchangeRates.map((r) => r.currency));
  return {
    metals: strip.metals.map((m) => {
      const engine = metals.find((e) => e.metal === m.metal && e.usdPerTonne > 0);
      return engine ? { ...m, ...engine, used: true, note: null } : m;
    }),
    exchangeRates: [
      ...strip.exchangeRates.map((r) => exchangeRates.find((e) => e.currency === r.currency) ?? r),
      ...exchangeRates.filter((e) => !known.has(e.currency)),
    ],
  };
}

/** A market metal's price is the one of the strip. */
export function bomPriceFromMetal(rate: CostPreviewMetalRate | undefined): CostPreviewBomPrice {
  if (!rate || rate.usdPerTonne == null) return { ...missing(rate?.note ?? 'No published price.'), metal: true };
  return { state: 'LME', price: rate.usdPerTonne, currency: 'USD', per: 'tonne', source: rate.source, date: rate.quoteDate, note: null };
}
