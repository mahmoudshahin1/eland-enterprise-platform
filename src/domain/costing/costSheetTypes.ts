/**
 * Types for the CostSheet cost estimate engine (port of OneFlow CostSheet.html calc()).
 * Pure domain: no Prisma / Express / React imports.
 *
 * Unit conventions follow the original exactly:
 *  - material prices, add-ons and clearances are per tonne in the material currency;
 *  - percentages (scrap percent, clrPct, moh / fin / ga, margin, insurance) are FRACTIONS (0.002 = 0.2 %);
 *  - exchange rates are base-currency (LE) per one unit of the foreign currency, SELL or BUY side;
 *  - order length is in metres, BOM quantities are kg per km.
 */

export const COST_SHEET_BASE_CURRENCY = 'LE';

export type CostSheetFxBasis = 'SELL' | 'BUY';
export type CostSheetMarginMode = 'MARGIN_ON_PRICE' | 'MARKUP_ON_COST';
export type CostSheetMetal = '' | 'AL' | 'CU';
export type CostSheetScrapKind = 'percent' | 'fixed_length_m' | 'per_cut_m' | 'fixed_mass_kg';

export type CostSheetGateCode =
  | 'INVALID_ORDER'
  | 'FX_NOT_CONFIGURED'
  /** The quotation currency has no exchange rate: the figures were converted at 1. */
  | 'QUOTE_FX_NOT_CONFIGURED'
  | 'NO_DRUMS'
  | 'MATERIAL_NOT_FOUND'
  | 'MISSING_PRICE'
  /** R13-14.5: a price typed in this quotation counts and is not approved yet. */
  | 'PRICE_NOT_APPROVED'
  | 'MISSING_LME'
  | 'FIXED_METAL_BASE_MISSING'
  | 'SCRAP_RULE_NOT_FOUND'
  | 'SCRAP_RULE_INVALID'
  | 'INVALID_BOM_LINE'
  | 'BOM_UNIT_NOT_KG'
  | 'MARGIN_INVALID'
  | 'SHIPPING_RATE_MISSING'
  | 'SETTINGS_MISSING';

export interface CostSheetGateError {
  code: CostSheetGateCode;
  message: string;
  materialCode?: string;
}

export interface CostSheetFxRate {
  sell: number;
  buy: number;
}

export interface CostSheetMaterial {
  code: string;
  description?: string;
  /** Per tonne in `currency`. Ignored for metals (LME is used). */
  price: number | null;
  currency: string;
  addon: number;
  clr: number;
  clrPct: number;
  factor: number;
  metal: CostSheetMetal;
  /** The raw material price record used, and whether it was approved when it was used (kept in the locked costing). */
  priceId?: string;
  priceApproved?: boolean;
}

export interface CostSheetScrapPart {
  kind: CostSheetScrapKind;
  value: number;
  /** Material codes whose combined kg/km is used by fixed_mass_kg. */
  group: readonly string[];
}

export type CostSheetScrapRules = Readonly<Record<string, readonly CostSheetScrapPart[]>>;

export interface CostSheetTier {
  /** Minimum order length in metres. */
  min: number;
  /** Fraction applied to the add-on (e.g. -0.02). */
  adj: number;
}

export interface CostSheetBomLine {
  materialCode: string;
  /** kg per km. */
  kg: number;
  /** Scrap rule name; empty string = no scrap rule. */
  rule: string;
  /** True = scrap derived from the drum plan (cut - len) instead of the rule. */
  drum: boolean;
}

export interface CostSheetDrumRow {
  size: string;
  count: number;
  /** Length wound on each drum, metres. */
  len: number;
  /** Cutting length per drum, metres. */
  cut: number;
  /** Price per empty drum in base currency (or `priceCurrency` when given). */
  price: number;
  priceCurrency?: string;
}

export interface CostSheetMetalBase {
  mode: 'current' | 'fixed';
  AL?: { v: number; ccy: string };
  CU?: { v: number; ccy: string };
}

export interface CostSheetShippingInput {
  /** Container counts. */
  c20: number;
  c40: number;
  /** Freight per container in USD; null = missing. */
  r20: number | null;
  r40: number | null;
  /** Incoterm text, used for the insurance rule. */
  term: string;
  /** Insurance as a fraction of the selling value. */
  ins: number;
}

export interface CostSheetEstimateInput {
  orderMeters: number;
  /** Cutting length used by per_cut_m scrap, metres. */
  cutMeters: number;
  quoteCurrency: string;
  basis: CostSheetFxBasis;
  fx: Readonly<Record<string, CostSheetFxRate>>;
  /** LME cash USD per tonne. */
  lme: { AL: number; CU: number };
  metalBase: CostSheetMetalBase;
  materials: readonly CostSheetMaterial[];
  rules: CostSheetScrapRules;
  tiers: readonly CostSheetTier[];
  bom: readonly CostSheetBomLine[];
  drums: readonly CostSheetDrumRow[];
  mohPct: number;
  finPct: number;
  gaPct: number;
  margin: number;
  marginMode: CostSheetMarginMode;
  shipping: CostSheetShippingInput;
  /** Incoterm -> insurance charged. Unknown incoterm = charged. */
  insuranceMap: Readonly<Record<string, boolean>>;
}

export interface CostSheetLineBreakdown {
  materialCode: string;
  description?: string;
  kgPerKm: number;
  scrapFraction: number;
  scrapSource: 'DRUM_PLAN' | 'RULE' | 'NONE';
  rule: string;
  /** Base-currency (LE) per kg. */
  costPerKg: number;
  /** Base-currency per km. */
  lineValue: number;
}

export interface CostSheetEstimateResult {
  lines: CostSheetLineBreakdown[];
  /** Drum cost, base currency per km. */
  drumCostPerKm: number;
  /** Materials + drums per km, quote currency. */
  materialPerKmQuote: number;
  /** Materials + drums per km, base currency. */
  materialPerKmBase: number;
  overheadFraction: number;
  /** Cost per km (incl. overheads), quote currency. */
  costPerKm: number;
  /** Selling price per km, quote currency. */
  pricePerKm: number;
  km: number;
  totalPrice: number;
  totalCost: number;
  /** Shipping + insurance, quote currency. */
  shipping: number;
  insuranceCharged: boolean;
  grandPrice: number;
  grandCost: number;
  /** Equivalent markup on cost. */
  markup: number;
  quoteRate: number;
  usdRate: number;
  tier: CostSheetTier | null;
  tierAdj: number;
  basis: CostSheetFxBasis;
  quoteCurrency: string;
  marginMode: CostSheetMarginMode;
  margin: number;
  /** Rates (base per unit, on `basis`) of every currency that was needed. */
  ratesUsed: Record<string, number>;
  /**
   * A material line costed at 0 because its own price could not be resolved (missing LME, missing raw-material
   * price, a missing fixed metal base or FX rate): never blocks the estimate, costed at 0 and continued, but kept
   * here so the caller can raise it as an alarm (R13-0 item 6) instead of silently losing it. A quotation currency
   * without a rate is raised here too (QUOTE_FX_NOT_CONFIGURED): its figures were converted at 1.
   */
  priceAlarms: CostSheetGateError[];
}

export type CostSheetEstimateOutcome =
  | { ok: true; result: CostSheetEstimateResult }
  | { ok: false; errors: CostSheetGateError[] };
