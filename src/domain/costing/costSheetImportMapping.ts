/**
 * Pure mapping of OneFlow CostSheet master data onto Eland costing master tables.
 * No Prisma / Express / filesystem imports: the import script feeds it plain data.
 *
 * Unit conventions are preserved exactly as in OneFlow (see CostSheet.html):
 *  - PERCENT scrap values, clrPct, moh/fin/ga, margin and insurance are FRACTIONS (0.002 = 0.2 %).
 *  - addon / clearance are per tonne in the material currency; factor is a multiplier.
 */

export interface OneflowMaterial {
  code: string;
  desc?: string;
  price?: number | null;
  ccy?: string | null;
  addon?: number | string | null;
  clr?: number | string | null;
  clrPct?: number | string | null;
  factor?: number | string | null;
  metal?: string | null;
}

export interface OneflowScrapPart {
  k: string;
  v: number | string;
  g?: string[] | null;
}

export interface OneflowTier {
  min: number | string;
  adj: number | string;
}

export interface OneflowFx {
  date?: string;
  USD?: { buy?: number; sell?: number };
  EUR?: { buy?: number; sell?: number };
  GBP?: { buy?: number; sell?: number };
}

export interface OneflowDrumPlanPrice {
  size: string;
  price: number;
}

export interface OneflowDrumCatalogEntry {
  code: string;
  flange?: number;
  barrel?: number;
  width?: number;
}

/** Eland company base currency code (see COMPANY_BASE_CURRENCY in currencyConversion). */
export const ELAND_BASE_CURRENCY = 'LE';

export const SCRAP_KIND_MAP: Readonly<Record<string, ScrapPartKind>> = {
  percent: 'PERCENT',
  fixed_length_m: 'FIXED_LENGTH_M',
  per_cut_m: 'PER_CUT_M',
  fixed_mass_kg: 'FIXED_MASS_KG',
};

export type ScrapPartKind = 'PERCENT' | 'FIXED_LENGTH_M' | 'PER_CUT_M' | 'FIXED_MASS_KG';

// ---------------------------------------------------------------------------
// Numbers and codes
// ---------------------------------------------------------------------------

/** Finite number or the fallback (OneFlow rows carry numbers, but JSON/COPY text may carry strings). */
export function toFiniteNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeMaterialCode(code: string): string {
  return String(code ?? '').replace(/\s+/g, '').toUpperCase();
}

/** Eland currency code for a OneFlow currency (EGP is stored as LE). */
export function toElandCurrency(ccy: string | null | undefined): string | null {
  const c = String(ccy ?? '').trim().toUpperCase();
  if (!c) return null;
  if (c === 'EGP') return ELAND_BASE_CURRENCY;
  if (c === 'EURO') return 'EUR';
  return c;
}

// ---------------------------------------------------------------------------
// Raw material cost parameters
// ---------------------------------------------------------------------------

export interface CodeMatch {
  oneflowCode: string;
  elandCode: string;
  exact: boolean;
}

export interface CodeMatchResult {
  matched: CodeMatch[];
  /** OneFlow codes with no Eland raw material (exact or normalised). */
  unmapped: string[];
  /** OneFlow codes whose normalised form matches more than one Eland code, or that duplicate an earlier OneFlow code. */
  ambiguous: Array<{ oneflowCode: string; candidates: string[] }>;
}

export function matchMaterialCodes(oneflowCodes: readonly string[], elandCodes: readonly string[]): CodeMatchResult {
  const elandSet = new Set(elandCodes);
  const byNormalised = new Map<string, string[]>();
  for (const code of elandCodes) {
    const key = normalizeMaterialCode(code);
    byNormalised.set(key, [...(byNormalised.get(key) ?? []), code]);
  }
  const result: CodeMatchResult = { matched: [], unmapped: [], ambiguous: [] };
  const claimed = new Set<string>();
  // Pass 1: exact matches claim their Eland code first, so a fuzzy duplicate can never steal it.
  const exactSet = new Set<string>();
  for (const oneflowCode of oneflowCodes) {
    if (elandSet.has(oneflowCode) && !claimed.has(oneflowCode)) {
      claimed.add(oneflowCode);
      exactSet.add(oneflowCode);
    }
  }
  const exactSeen = new Set<string>();
  for (const oneflowCode of oneflowCodes) {
    if (!exactSet.has(oneflowCode)) continue;
    if (exactSeen.has(oneflowCode)) {
      result.ambiguous.push({ oneflowCode, candidates: [oneflowCode] }); // same OneFlow code listed twice
      continue;
    }
    exactSeen.add(oneflowCode);
    result.matched.push({ oneflowCode, elandCode: oneflowCode, exact: true });
  }
  // Pass 2: case / whitespace-normalised matches for the remaining codes.
  for (const oneflowCode of oneflowCodes) {
    if (exactSet.has(oneflowCode)) continue;
    const candidates = byNormalised.get(normalizeMaterialCode(oneflowCode)) ?? [];
    if (candidates.length === 0) {
      result.unmapped.push(oneflowCode);
    } else if (candidates.length > 1 || claimed.has(candidates[0])) {
      result.ambiguous.push({ oneflowCode, candidates });
    } else {
      claimed.add(candidates[0]);
      result.matched.push({ oneflowCode, elandCode: candidates[0], exact: false });
    }
  }
  return result;
}

export interface MaterialCostParameterRow {
  rawMaterialCode: string;
  addon: number;
  addonCurrency: string | null;
  clearance: number;
  clearancePct: number;
  factor: number;
}

/** Missing / non-numeric values fall back to addon 0, clearance 0, clearancePct 0, factor 1. */
export function mapMaterialCostParameter(mat: OneflowMaterial, elandCode: string): MaterialCostParameterRow {
  const factor = toFiniteNumber(mat.factor, 1);
  return {
    rawMaterialCode: elandCode,
    addon: toFiniteNumber(mat.addon, 0),
    addonCurrency: toElandCurrency(mat.ccy),
    clearance: toFiniteNumber(mat.clr, 0),
    clearancePct: toFiniteNumber(mat.clrPct, 0),
    factor: factor > 0 ? factor : 1,
  };
}

// ---------------------------------------------------------------------------
// Scrap rules
// ---------------------------------------------------------------------------

export interface ScrapRulePartRow {
  kind: ScrapPartKind;
  value: number;
  materialGroup: string[];
  sortOrder: number;
}

export interface ScrapRuleRow {
  ruleName: string;
  /** Eland scrap rule code, `OF-<RULENAME>`. */
  code: string;
  parts: ScrapRulePartRow[];
  /** Parts that could not be mapped (unknown kind / non-numeric value), kept for the report. */
  skipped: Array<{ index: number; reason: string }>;
}

export function scrapRuleCode(ruleName: string): string {
  return `OF-${ruleName.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
}

export function mapScrapRules(rules: Readonly<Record<string, readonly OneflowScrapPart[]>>): ScrapRuleRow[] {
  return Object.entries(rules).map(([name, parts]) => {
    const row: ScrapRuleRow = { ruleName: name.trim(), code: scrapRuleCode(name), parts: [], skipped: [] };
    parts.forEach((part, index) => {
      const kind = SCRAP_KIND_MAP[String(part.k ?? '').trim().toLowerCase()];
      if (!kind) {
        row.skipped.push({ index, reason: `unknown scrap kind "${String(part.k)}"` });
        return;
      }
      const value = toFiniteNumber(part.v, Number.NaN);
      if (!Number.isFinite(value) || value < 0) {
        row.skipped.push({ index, reason: `invalid value "${String(part.v)}"` });
        return;
      }
      row.parts.push({
        kind,
        value,
        materialGroup: kind === 'FIXED_MASS_KG' ? (part.g ?? []).map((g) => String(g).trim()).filter(Boolean) : [],
        sortOrder: index,
      });
    });
    return row;
  });
}

// ---------------------------------------------------------------------------
// Volume tiers, engine settings, incoterms, FX
// ---------------------------------------------------------------------------

export interface VolumeTierRow {
  minMeters: number;
  adjFraction: number;
}

export function mapVolumeTiers(tiers: readonly OneflowTier[]): VolumeTierRow[] {
  return tiers
    .map((t) => ({ minMeters: toFiniteNumber(t.min, Number.NaN), adjFraction: toFiniteNumber(t.adj, Number.NaN) }))
    .filter((t) => Number.isFinite(t.minMeters) && Number.isFinite(t.adjFraction))
    .sort((a, b) => a.minMeters - b.minMeters);
}

export interface EstimateSettingRow {
  mohPct: number;
  finPct: number;
  gaPct: number;
  insuranceRate: number;
  fxBasis: 'SELL' | 'BUY';
  marginMode: 'MARGIN_ON_PRICE' | 'MARKUP_ON_COST';
  defaultMarginPct: number | null;
}

export interface OneflowEngineDefaults {
  moh?: unknown;
  fin?: unknown;
  ga?: unknown;
  ins?: unknown;
  mode?: unknown;
  margin?: unknown;
}

export const DEFAULT_INSURANCE_RATE = 0.003;

/** OneFlow work defaults; anything not found falls back to 0 (or 0.003 insurance, SELL basis, margin on price). */
export function mapEstimateSetting(defaults: OneflowEngineDefaults | null | undefined): EstimateSettingRow {
  const d = defaults ?? {};
  const mode = String(d.mode ?? '').toLowerCase();
  const margin = toFiniteNumber(d.margin, Number.NaN);
  return {
    mohPct: toFiniteNumber(d.moh, 0),
    finPct: toFiniteNumber(d.fin, 0),
    gaPct: toFiniteNumber(d.ga, 0),
    insuranceRate: toFiniteNumber(d.ins, DEFAULT_INSURANCE_RATE),
    fxBasis: 'SELL',
    marginMode: mode === 'markup' || mode === 'markup_on_cost' ? 'MARKUP_ON_COST' : 'MARGIN_ON_PRICE',
    defaultMarginPct: Number.isFinite(margin) && margin > 0 ? margin : null,
  };
}

export interface IncotermInsuranceResult {
  /** Eland incoterm code -> insurance charged flag, for the OneFlow keys that matched. */
  updates: Array<{ elandCode: string; oneflowKey: string; insuranceCharged: boolean }>;
  /** OneFlow keys with no Eland incoterm (and no alias already covered). */
  unmatched: string[];
  /** OneFlow keys skipped because an equivalent key already matched (e.g. "EX WORK" -> EXW). */
  aliases: Array<{ oneflowKey: string; elandCode: string }>;
  /** Eland incoterms with no OneFlow entry (left null = treated as insurance charged). */
  notInOneflow: string[];
}

const INCOTERM_ALIASES: Readonly<Record<string, string>> = { 'EX WORK': 'EXW', 'EX WORKS': 'EXW' };

export function mapIncotermInsurance(
  insMap: Readonly<Record<string, unknown>>,
  elandCodes: readonly string[]
): IncotermInsuranceResult {
  const eland = new Map(elandCodes.map((c) => [c.trim().toUpperCase(), c]));
  const out: IncotermInsuranceResult = { updates: [], unmatched: [], aliases: [], notInOneflow: [] };
  const matchedEland = new Set<string>();
  for (const [key, flag] of Object.entries(insMap)) {
    const normalised = key.trim().toUpperCase();
    const direct = eland.get(normalised);
    if (direct) {
      out.updates.push({ elandCode: direct, oneflowKey: key, insuranceCharged: Boolean(Number(flag)) });
      matchedEland.add(direct);
      continue;
    }
    const aliasTarget = INCOTERM_ALIASES[normalised];
    const aliasEland = aliasTarget ? eland.get(aliasTarget) : undefined;
    if (aliasEland) out.aliases.push({ oneflowKey: key, elandCode: aliasEland });
    else out.unmatched.push(key);
  }
  out.notInOneflow = elandCodes.filter((c) => !matchedEland.has(c));
  return out;
}

export interface FxRateRow {
  code: string;
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  /** The CBE buy side of the pair when OneFlow has it (stored next to the sell rate). */
  buyRate: number | null;
  basis: 'SELL' | 'BUY';
  rateDate: string | null;
}

/**
 * The rate table rows of OneFlow's CBE rates: `rate` is always the CBE sell rate and `buyRate` the buy rate (when
 * given). basis 'BUY' is refused: the buy side is never written into `rate`.
 */
export function mapFxRates(fx: OneflowFx | null | undefined, basis: 'SELL' | 'BUY' = 'SELL'): FxRateRow[] {
  if (basis !== 'SELL') throw new Error('The rate table stores the CBE sell rate in rate; the buy rate goes to buyRate.');
  if (!fx) return [];
  const rows: FxRateRow[] = [];
  for (const ccy of ['USD', 'EUR', 'GBP'] as const) {
    const rate = toFiniteNumber(fx[ccy]?.sell, Number.NaN);
    if (!Number.isFinite(rate) || rate <= 0) continue;
    const buy = toFiniteNumber(fx[ccy]?.buy, Number.NaN);
    rows.push({
      code: `FX-${ccy}-${ELAND_BASE_CURRENCY}`,
      fromCurrency: ccy,
      toCurrency: ELAND_BASE_CURRENCY,
      rate,
      buyRate: Number.isFinite(buy) && buy > 0 ? buy : null,
      basis,
      rateDate: fx.date ?? null,
    });
  }
  return rows;
}

/** The day an imported CBE rate applies from: its CBE date (YYYY-MM-DD, as UTC midnight), else `fallback`. */
export function fxEffectiveFrom(rateDate: string | null | undefined, fallback: Date): Date {
  const day = String(rateDate ?? '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return fallback;
  const d = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day ? fallback : d;
}

// ---------------------------------------------------------------------------
// Drum prices
// ---------------------------------------------------------------------------

export function parseDrumSize(size: string): { flange: number; barrel: number; width: number } | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*[xX*]\s*(\d+(?:\.\d+)?)\s*[xX*]\s*(\d+(?:\.\d+)?)\s*$/.exec(size);
  if (!m) return null;
  return { flange: Number(m[1]), barrel: Number(m[2]), width: Number(m[3]) };
}

export interface DrumPriceMatch {
  size: string;
  price: number;
  oneflowCodes: string[];
  elandCode: string | null;
  status: 'MATCHED' | 'UNMATCHED' | 'AMBIGUOUS' | 'CONFLICTING_PRICES' | 'UNPARSEABLE_SIZE';
  detail?: string;
}

/**
 * OneFlow prices drums per job (drum plan row: size "flange X barrel X width", price in EGP). A price is applied to an Eland
 * DrumMaster only when the size resolves, through the OneFlow drum catalogue, to exactly one drum code that exists in Eland.
 */
export function matchDrumPrices(
  plans: readonly OneflowDrumPlanPrice[],
  oneflowCatalog: readonly OneflowDrumCatalogEntry[],
  elandDrumCodes: readonly string[]
): DrumPriceMatch[] {
  const eland = new Set(elandDrumCodes);
  const grouped = new Map<string, number[]>();
  for (const p of plans) {
    if (!Number.isFinite(p.price) || p.price <= 0) continue;
    const key = p.size.trim();
    grouped.set(key, [...(grouped.get(key) ?? []), p.price]);
  }
  const out: DrumPriceMatch[] = [];
  for (const [size, prices] of grouped) {
    const distinct = [...new Set(prices)];
    const dims = parseDrumSize(size);
    if (!dims) {
      out.push({ size, price: distinct[0], oneflowCodes: [], elandCode: null, status: 'UNPARSEABLE_SIZE' });
      continue;
    }
    const codes = oneflowCatalog
      .filter((d) => d.flange === dims.flange && d.barrel === dims.barrel && d.width === dims.width)
      .map((d) => d.code);
    if (distinct.length > 1) {
      out.push({
        size,
        price: distinct[0],
        oneflowCodes: codes,
        elandCode: null,
        status: 'CONFLICTING_PRICES',
        detail: `prices ${distinct.join(', ')}`,
      });
      continue;
    }
    const inEland = [...new Set(codes.filter((c) => eland.has(c)))];
    if (inEland.length === 1) {
      out.push({ size, price: distinct[0], oneflowCodes: codes, elandCode: inEland[0], status: 'MATCHED' });
    } else if (inEland.length > 1) {
      out.push({ size, price: distinct[0], oneflowCodes: codes, elandCode: null, status: 'AMBIGUOUS', detail: inEland.join(', ') });
    } else {
      out.push({ size, price: distinct[0], oneflowCodes: codes, elandCode: null, status: 'UNMATCHED' });
    }
  }
  return out;
}
