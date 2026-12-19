/**
 * Market data age checks for the CostSheet estimate (OneFlow CostSheet.html checklist): the LME price should be the
 * previous London business day's (Monday to Friday) and the exchange rates less than 4 calendar days old (a rate of
 * Thursday is flagged on Monday). They are warnings
 * only: they never stop the costing or Costing done. Pure domain: no Prisma / Express / React.
 */
import { governedRateDate, resolveFxRate, type FxConversionContext } from '../currencyConversion';
import { COST_SHEET_BASE_CURRENCY } from './costSheetTypes';

export type CostSheetStaleCode = 'LME_STALE' | 'FX_STALE';

export interface CostSheetStaleWarning {
  code: CostSheetStaleCode;
  message: string;
}

/** Exchange rates this many calendar days old or older are flagged. */
export const FX_MAX_AGE_DAYS = 4;

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Today's date (YYYY-MM-DD) in Cairo, the day the Costing team works in. */
export function cairoDay(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

const dayMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The London business day (Monday to Friday) before `today`: yesterday, stepping back over Saturday and Sunday. */
export function previousLondonBusinessDay(today: string): string {
  let t = dayMs(today) - DAY_MS;
  for (;;) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) return isoOf(t);
    t -= DAY_MS;
  }
}

/** Whole days between two YYYY-MM-DD days (today minus day). */
export function daysBetween(day: string, today: string): number {
  return Math.round((dayMs(today) - dayMs(day)) / DAY_MS);
}

const METAL_NAME = { AL: 'aluminium', CU: 'copper' } as const;

export interface CostSheetStalenessInput {
  /** YYYY-MM-DD (Cairo). */
  today: string;
  /** The metals the BOM prices from the LME, with the quote date of the price used (null = no date). */
  metals: ReadonlyArray<{ metal: 'AL' | 'CU'; date: string | null }>;
  /** The exchange rates used from the rate table, with the day each applies from (null = no date). */
  rates: ReadonlyArray<{ currency: string; date: string | null }>;
}

export function costSheetStalenessWarnings(input: CostSheetStalenessInput): CostSheetStaleWarning[] {
  const out: CostSheetStaleWarning[] = [];
  const due = previousLondonBusinessDay(input.today);
  for (const m of input.metals) {
    const date = m.date && ISO_DAY.test(m.date.slice(0, 10)) ? m.date.slice(0, 10) : null;
    if (!date) {
      out.push({ code: 'LME_STALE', message: `The LME ${METAL_NAME[m.metal]} price has no quote date; it should be the price of ${due}.` });
    } else if (date < due) {
      out.push({ code: 'LME_STALE', message: `The LME ${METAL_NAME[m.metal]} price is from ${date}, not the previous London business day (${due}).` });
    }
  }
  for (const r of input.rates) {
    const date = r.date && ISO_DAY.test(r.date.slice(0, 10)) ? r.date.slice(0, 10) : null;
    if (!date) continue;
    const age = daysBetween(date, input.today);
    if (age >= FX_MAX_AGE_DAYS) {
      out.push({ code: 'FX_STALE', message: `The ${r.currency} exchange rate is ${age} days old (from ${date}).` });
    }
  }
  return out;
}

/**
 * The day each exchange rate the estimate used applies from, when it came from the rate table (its effectiveFrom,
 * else the day it was approved, else created; as a Cairo day). A rate typed on the quotation has no date and is left out. A rate worked out through the base currency takes its older part's date.
 */
export function governedRateDates(
  currencies: Iterable<string>,
  fxContext: FxConversionContext
): Array<{ currency: string; date: string | null }> {
  const out: Array<{ currency: string; date: string | null }> = [];
  const records = fxContext.governedRates ?? [];
  for (const currency of new Set(currencies)) {
    const r = resolveFxRate(currency, COST_SHEET_BASE_CURRENCY, fxContext);
    if (!r.ok || !r.resolution.governedCode) continue;
    const days = r.resolution.governedCode
      .split('+')
      .map((code) => records.find((x) => x.code === code))
      .map((record) => (record ? governedRateDate(record) : null))
      .map((d) => (d ? cairoDay(d) : null));
    const date = days.includes(null) ? null : days.sort()[0] ?? null;
    out.push({ currency, date });
  }
  return out;
}
