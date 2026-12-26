/**
 * Multi-currency conversion for costing.
 * Company base currency: LE (alias EGP). Official RM lists and Excel use LE; EGP is the ISO alias.
 *
 * Rate resolution priority (documented):
 * 1. Same currency — multiplier 1
 * 2. Inquiry rawMaterialExchangeRate when price currency matches rawMaterialCurrency (→ inquiry target)
 * 3. Inquiry exchangeRate when converting to inquiry target currency
 * 4. Governed CostingExchangeRate table (APPROVED or ACTIVE, effective on costing date)
 * 5. FX_NOT_CONFIGURED — blocks costing (DRAFT / SUBMITTED rates are ignored)
 */

export const COMPANY_BASE_CURRENCY = 'LE';

/** Currencies seen on RM prices plus ISO/company aliases. EGP persists as LE. */
export const COSTING_PRICE_CURRENCY_CODES = ['USD', 'EUR', 'LE', 'EGP', 'SAR', 'GBP', 'AED'] as const;

export function isConsumableGovernedFxStatus(workflowStatus?: string | null): boolean {
  const s = (workflowStatus || '').toUpperCase();
  return s === 'APPROVED' || s === 'ACTIVE';
}

/** Sent for approval only from these: a typed rate starts as a draft. The server and the screen ask the same. */
export const FX_SUBMIT_FROM = ['DRAFT', 'VALIDATION'];
export const canSubmitExchangeRate = (workflowStatus?: string | null): boolean => FX_SUBMIT_FROM.includes(String(workflowStatus || '').toUpperCase());

export type FxRateSource =
  | 'SAME_CURRENCY'
  | 'INQUIRY_RAW_MATERIAL_RATE'
  | 'INQUIRY_EXCHANGE_RATE'
  | 'GOVERNED_TABLE'
  | 'GOVERNED_TABLE_INVERSE'
  | 'GOVERNED_TABLE_VIA_BASE';

export interface GovernedExchangeRateRecord {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  /** Buy side of the pair when stored (CBE buy); `rate` is the sell side. */
  buyRate?: number | null;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  workflowStatus: string;
  code?: string;
  /** When the row was approved / created: the rate's date when it has no effectiveFrom. */
  approvedAt?: Date | null;
  createdAt?: Date | null;
}

/** The day a governed rate applies from: effectiveFrom, else when it was approved, else when it was created. */
export function governedRateDate(record: Pick<GovernedExchangeRateRecord, 'effectiveFrom' | 'approvedAt' | 'createdAt'>): Date | null {
  return record.effectiveFrom ?? record.approvedAt ?? record.createdAt ?? null;
}

/**
 * The stored buy side of a CostingExchangeRate row (column buyRate, added by migration 20261219120000), or null.
 * Read without the generated Prisma type so it works before and after the client is generated again.
 */
export function storedBuyRate(row: unknown): number | null {
  const v = row && typeof row === 'object' ? (row as { buyRate?: unknown }).buyRate : undefined;
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A buy rate typed or imported with an exchange rate: undefined = not sent (leave as is), null = none (cleared),
 * else a positive number. Anything else is refused.
 */
export function parseBuyRateInput(value: unknown): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === '') return { ok: true, value: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: 'buyRate must be a positive number when it is given.' };
  return { ok: true, value: n };
}

export interface FxConversionContext {
  targetCurrency: string;
  costingDate: Date;
  companyBaseCurrency?: string;
  inquiryExchangeRate?: number;
  /** Source currency the inquiry exchangeRate was declared for (it converts that currency into targetCurrency). When known, the rate is never applied to other source currencies. */
  inquiryExchangeFromCurrency?: string;
  rawMaterialCurrency?: string;
  rawMaterialExchangeRate?: number;
  governedRates?: GovernedExchangeRateRecord[];
}

export interface FxResolution {
  rate: number;
  /** Buy side, only for a rate-table rate that stores one (the CostSheet BUY basis); absent otherwise. */
  buyRate?: number;
  source: FxRateSource;
  fromCurrency: string;
  toCurrency: string;
  governedCode?: string;
}

export interface FxSnapshotEntry {
  fromCurrency: string;
  toCurrency: string;
  rate: number;
  source: FxRateSource;
  governedCode?: string;
}

/**
 * A CBE buy rate is stored only on a rate to LE (the CBE quotes foreign currencies in pounds). Null when allowed,
 * else the reason. `buyRate` null / undefined (none) is always allowed.
 */
export function buyRateCurrencyError(toCurrency: string | null | undefined, buyRate: number | null | undefined): string | null {
  if (buyRate === null || buyRate === undefined) return null;
  return normalizeCostingCurrency(toCurrency) === 'LE' ? null : 'A buy rate can only be stored on a rate to LE (Egyptian pound).';
}

/** Normalize LE ↔ EGP and trim. */
export function normalizeCostingCurrency(currency?: string | null): string {
  const c = (currency || '').trim().toUpperCase();
  if (!c) return '';
  if (c === 'EGP') return 'LE';
  if (c === 'EURO') return 'EUR';
  return c;
}

/** One currency under two codes (LE and EGP) is the same currency. Two empty codes are not a match. */
export function sameCurrency(a?: string | null, b?: string | null): boolean {
  const code = normalizeCostingCurrency(a);
  return code !== '' && code === normalizeCostingCurrency(b);
}

/** Every code a currency may be stored under, for a database filter: LE finds the rows saved as EGP too. */
export function currencyCodesOf(currency?: string | null): string[] {
  const raw = (currency || '').trim().toUpperCase();
  const code = normalizeCostingCurrency(raw);
  return Array.from(new Set([raw, code, ...(code === COMPANY_BASE_CURRENCY ? ['EGP'] : [])].filter(Boolean)));
}

/** True when every amount is in one currency. `exact`: LE and EGP are read as two currencies (VIP keeps this). */
export function oneCurrencyOf(currencyCodes: readonly string[], options: { exact?: boolean } = {}): { ok: true; currencyCode: string } | { ok: false } {
  const codes = currencyCodes.map((code) => String(code ?? '').trim()).filter(Boolean);
  const [first] = codes;
  if (!first || !codes.every((code) => code === first || (!options.exact && sameCurrency(code, first)))) return { ok: false };
  return { ok: true, currencyCode: first };
}

function calendarDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function isEffectiveOnDate(
  rate: GovernedExchangeRateRecord,
  costingDate: Date
): boolean {
  if (!isConsumableGovernedFxStatus(rate.workflowStatus)) return false;
  const day = calendarDay(costingDate);
  if (rate.effectiveFrom && day < calendarDay(rate.effectiveFrom)) return false;
  if (rate.effectiveTo && day > calendarDay(rate.effectiveTo)) return false;
  return true;
}

function pickGovernedRate(candidates: GovernedExchangeRateRecord[]): GovernedExchangeRateRecord | null {
  if (candidates.length === 0) return null;
  const sorted = [...candidates].sort((a, b) => {
    const ae = a.effectiveFrom?.getTime() ?? 0;
    const be = b.effectiveFrom?.getTime() ?? 0;
    if (be !== ae) return be - ae;
    return String(b.code || '').localeCompare(String(a.code || ''));
  });
  return sorted[0];
}

function findGovernedRate(
  from: string,
  to: string,
  costingDate: Date,
  governedRates: GovernedExchangeRateRecord[]
): FxResolution | null {
  const direct = pickGovernedRate(
    governedRates.filter(
      (r) =>
        normalizeCostingCurrency(r.fromCurrency) === from &&
        normalizeCostingCurrency(r.toCurrency) === to &&
        isEffectiveOnDate(r, costingDate)
    )
  );
  if (direct) {
    const buy = Number(direct.buyRate);
    return {
      rate: Number(direct.rate),
      ...(buy > 0 ? { buyRate: buy } : {}),
      source: 'GOVERNED_TABLE',
      fromCurrency: from,
      toCurrency: to,
      governedCode: direct.code,
    };
  }

  const inverse = pickGovernedRate(
    governedRates.filter(
      (r) =>
        normalizeCostingCurrency(r.fromCurrency) === to &&
        normalizeCostingCurrency(r.toCurrency) === from &&
        isEffectiveOnDate(r, costingDate)
    )
  );
  if (inverse && Number(inverse.rate) > 0) {
    const buy = Number(inverse.buyRate);
    return {
      rate: 1 / Number(inverse.rate),
      ...(buy > 0 ? { buyRate: 1 / buy } : {}),
      source: 'GOVERNED_TABLE_INVERSE',
      fromCurrency: from,
      toCurrency: to,
      governedCode: inverse.code,
    };
  }

  return null;
}

/**
 * Resolves multiplier: amountInTarget = amountInSource * rate
 */
export function resolveFxRate(
  fromCurrency: string,
  toCurrency: string,
  context: FxConversionContext
): { ok: true; resolution: FxResolution } | { ok: false; code: 'FX_NOT_CONFIGURED'; message: string } {
  const from = normalizeCostingCurrency(fromCurrency);
  const to = normalizeCostingCurrency(toCurrency || context.targetCurrency);

  if (!from || !to) {
    return {
      ok: false,
      code: 'FX_NOT_CONFIGURED',
      message: 'Source or target currency is missing for FX conversion.',
    };
  }

  if (from === to) {
    return {
      ok: true,
      resolution: { rate: 1, source: 'SAME_CURRENCY', fromCurrency: from, toCurrency: to },
    };
  }

  const rmCur = normalizeCostingCurrency(context.rawMaterialCurrency);
  const target = normalizeCostingCurrency(context.targetCurrency);
  const declaredFrom = normalizeCostingCurrency(context.inquiryExchangeFromCurrency || context.rawMaterialCurrency);

  if (
    from === rmCur &&
    to === target &&
    context.rawMaterialExchangeRate != null &&
    context.rawMaterialExchangeRate > 0
  ) {
    return {
      ok: true,
      resolution: {
        rate: context.rawMaterialExchangeRate,
        source: 'INQUIRY_RAW_MATERIAL_RATE',
        fromCurrency: from,
        toCurrency: to,
      },
    };
  }

  if (
    to === target &&
    context.inquiryExchangeRate != null &&
    context.inquiryExchangeRate > 0 &&
    from !== to &&
    (!declaredFrom || from === declaredFrom)
  ) {
    return {
      ok: true,
      resolution: {
        rate: context.inquiryExchangeRate,
        source: 'INQUIRY_EXCHANGE_RATE',
        fromCurrency: from,
        toCurrency: to,
      },
    };
  }

  const governed = findGovernedRate(from, to, context.costingDate, context.governedRates || []);
  if (governed) {
    return { ok: true, resolution: governed };
  }

  const base = normalizeCostingCurrency(context.companyBaseCurrency) || COMPANY_BASE_CURRENCY;
  if (base && from !== base && to !== base) {
    const toBase = findGovernedRate(from, base, context.costingDate, context.governedRates || []);
    const fromBase = findGovernedRate(base, to, context.costingDate, context.governedRates || []);
    if (toBase && fromBase) {
      return {
        ok: true,
        resolution: {
          rate: Number(toBase.rate) * Number(fromBase.rate),
          ...(toBase.buyRate != null && fromBase.buyRate != null ? { buyRate: toBase.buyRate * fromBase.buyRate } : {}),
          source: 'GOVERNED_TABLE_VIA_BASE',
          fromCurrency: from,
          toCurrency: to,
          governedCode: [toBase.governedCode, fromBase.governedCode].filter(Boolean).join('+'),
        },
      };
    }
  }

  return {
    ok: false,
    code: 'FX_NOT_CONFIGURED',
    message: `No FX rate configured for ${from} → ${to} on ${context.costingDate.toISOString().slice(0, 10)}.`,
  };
}

export function convertAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  context: FxConversionContext
):
  | { ok: true; converted: number; resolution: FxResolution; snapshot: FxSnapshotEntry }
  | { ok: false; code: 'FX_NOT_CONFIGURED'; message: string } {
  const resolved = resolveFxRate(fromCurrency, toCurrency, context);
  if (resolved.ok === false) {
    return { ok: false, code: resolved.code, message: resolved.message };
  }

  const converted = Math.round((amount * resolved.resolution.rate + Number.EPSILON) * 100) / 100;
  return {
    ok: true,
    converted,
    resolution: resolved.resolution,
    snapshot: {
      fromCurrency: resolved.resolution.fromCurrency,
      toCurrency: resolved.resolution.toCurrency,
      rate: resolved.resolution.rate,
      source: resolved.resolution.source,
      governedCode: resolved.resolution.governedCode,
    },
  };
}

export function buildFxContextFromCommercialMetadata(
  targetCurrency: string,
  costingDate: Date,
  metadata?: Record<string, unknown> | null,
  governedRates?: GovernedExchangeRateRecord[]
): FxConversionContext {
  const exchangeRate =
    metadata?.exchangeRate != null && metadata.exchangeRate !== ''
      ? Number(metadata.exchangeRate)
      : undefined;
  const rawMaterialExchangeRate =
    metadata?.rawMaterialExchangeRate != null && metadata.rawMaterialExchangeRate !== ''
      ? Number(metadata.rawMaterialExchangeRate)
      : undefined;

  return {
    targetCurrency: normalizeCostingCurrency(targetCurrency) || 'USD',
    costingDate,
    companyBaseCurrency: COMPANY_BASE_CURRENCY,
    inquiryExchangeFromCurrency: metadata?.exchangeRateFromCurrency
      ? normalizeCostingCurrency(String(metadata.exchangeRateFromCurrency))
      : undefined,
    inquiryExchangeRate:
      exchangeRate != null && Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : undefined,
    rawMaterialCurrency: metadata?.rawMaterialCurrency
      ? normalizeCostingCurrency(String(metadata.rawMaterialCurrency))
      : undefined,
    rawMaterialExchangeRate:
      rawMaterialExchangeRate != null && Number.isFinite(rawMaterialExchangeRate) && rawMaterialExchangeRate > 0
        ? rawMaterialExchangeRate
        : undefined,
    governedRates,
  };
}
