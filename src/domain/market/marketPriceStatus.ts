/**
 * The last market price fetch per kind (exchange rates from the Central Bank of Egypt, LME cash prices from
 * Westmetall): when it ran, by whom, what it found and stored, why it failed, and the last prices fetched. Fetched
 * prices are drafts until approved (they are never used before that), and a failed fetch changes nothing. Kept as one JSON value (AdminSetting MARKET_PRICE_STATUS_KEY); the words shown on the
 * screens are made here so every screen says the same. Pure domain: no Prisma / Express / React.
 */
import { FX_UNTIL_HOUR_DEFAULT, cairoClock } from './marketPriceSchedule';

export type MarketPriceKind = 'FX' | 'LME';
export const MARKET_PRICE_KINDS: readonly MarketPriceKind[] = ['FX', 'LME'];

export const MARKET_PRICE_STATUS_KEY = 'market.prices.status';

export const MARKET_SOURCE_NAMES: Record<MarketPriceKind, string> = {
  FX: 'Central Bank of Egypt',
  LME: 'Westmetall (LME official cash prices)',
};

export type MarketRunOutcome = 'CREATED' | 'UNCHANGED' | 'FAILED';

export interface MarketLastGood {
  /** The date the source gave the prices (CBE rate date / LME price date). */
  date: string;
  /** FX: { USD: sell, … } and buy as { USD_BUY: … }; LME: { CU, AL } in USD per tonne. */
  values: Record<string, number>;
  /** When they were fetched (ISO). */
  fetchedAt: string;
  /** The run found these values already stored (UNCHANGED): no draft was made, so they are not called drafts. */
  alreadyStored?: boolean;
}

export interface MarketKindStatus {
  lastAttemptAt: string | null;
  lastTrigger: 'schedule' | 'user' | null;
  lastBy: string | null;
  lastOutcome: MarketRunOutcome | null;
  /** The plain sentence of the last run (what was created, or why nothing was). */
  lastMessage: string | null;
  /** The plain reason of the last failure; null after a run that worked. */
  error: string | null;
  lastSuccessAt: string | null;
  lastGood: MarketLastGood | null;
  /** FX: the Cairo day the schedule last ran (whatever its result). */
  scheduledDay: string | null;
  /**
   * The Cairo day the source already showed the newest prices, so the schedule stops for the day. FX: the CBE page
   * showed that day's rates (or, on a weekend, the last working day's). LME: the page showed the previous London
   * business day.
   */
  okDay: string | null;
  /** A run is going on until then (ISO): a second press or job waits for it. */
  runningUntil: string | null;
}

export type MarketPriceStatus = Record<MarketPriceKind, MarketKindStatus>;

export function emptyKindStatus(): MarketKindStatus {
  return {
    lastAttemptAt: null,
    lastTrigger: null,
    lastBy: null,
    lastOutcome: null,
    lastMessage: null,
    error: null,
    lastSuccessAt: null,
    lastGood: null,
    scheduledDay: null,
    okDay: null,
    runningUntil: null,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

function readLastGood(v: unknown): MarketLastGood | null {
  if (!isRecord(v) || !str(v.date) || !str(v.fetchedAt) || !isRecord(v.values)) return null;
  const values: Record<string, number> = {};
  for (const [k, raw] of Object.entries(v.values)) {
    const n = Number(raw);
    if (Number.isFinite(n) && n > 0) values[k] = n;
  }
  return { date: v.date as string, fetchedAt: v.fetchedAt as string, values, ...(v.alreadyStored === true ? { alreadyStored: true } : {}) };
}

/** How the last fetched prices stand: drafts until approved, or already stored when the run made no draft. */
const lastGoodState = (lastGood: MarketLastGood) => (lastGood.alreadyStored ? '(already stored)' : '(drafts until approved)');

function readKind(v: unknown): MarketKindStatus {
  if (!isRecord(v)) return emptyKindStatus();
  const outcome = v.lastOutcome === 'CREATED' || v.lastOutcome === 'UNCHANGED' || v.lastOutcome === 'FAILED' ? v.lastOutcome : null;
  return {
    lastAttemptAt: str(v.lastAttemptAt),
    lastTrigger: v.lastTrigger === 'schedule' || v.lastTrigger === 'user' ? v.lastTrigger : null,
    lastBy: str(v.lastBy),
    lastOutcome: outcome,
    lastMessage: str(v.lastMessage),
    error: str(v.error),
    lastSuccessAt: str(v.lastSuccessAt),
    lastGood: readLastGood(v.lastGood),
    scheduledDay: str(v.scheduledDay),
    okDay: str(v.okDay),
    runningUntil: str(v.runningUntil),
  };
}

/** The stored status, whatever was stored (missing or broken parts read as "never fetched"). */
export function readMarketPriceStatus(value: unknown): MarketPriceStatus {
  const v = isRecord(value) ? value : {};
  return { FX: readKind(v.FX), LME: readKind(v.LME) };
}

/** "20 Dec 2026 09:05" in Cairo. */
export function cairoDateTime(iso: string): string {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return iso;
  const c = cairoClock(t);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m, d] = c.day.split('-').map(Number);
  return `${d} ${months[m - 1]} ${y} ${String(c.hour).padStart(2, '0')}:${String(c.minute).padStart(2, '0')}`;
}

/**
 * The plain reason of a failed fetch. A refused request (HTTP 401/403/429, or a page without the prices, which is
 * what a block page looks like) is said as such; anything else keeps its own words.
 */
export function plainFetchError(kind: MarketPriceKind, raw: string): string {
  const source = kind === 'FX' ? 'The Central Bank of Egypt page' : 'The Westmetall page';
  const http = /HTTP (\d{3})/.exec(raw);
  if (http && ['401', '403', '429'].includes(http[1])) return `${source} refused the request (HTTP ${http[1]}).`;
  if (http) return `${source} answered with an error (HTTP ${http[1]}).`;
  if (/not found in the page|was not found/i.test(raw)) return `${source} did not show the prices (${raw})`;
  if (/timeout|aborted/i.test(raw)) return `${source} did not answer in time.`;
  return `${source} could not be read: ${raw}`;
}

const pricesNoun = (kind: MarketPriceKind) => (kind === 'FX' ? 'rates' : 'prices');

/**
 * The "last updated" line of a screen: the date of the prices last fetched, their source and when they were fetched.
 * Fetched prices are drafts until approved, so the line never says they are in use; prices a run found already stored
 * are said to be already stored.
 */
export function lastUpdatedLine(kind: MarketPriceKind, status: MarketKindStatus): string {
  const source = MARKET_SOURCE_NAMES[kind];
  if (!status.lastGood) return `Not fetched from ${source} yet.`;
  return `Last fetched: ${pricesNoun(kind)} of ${status.lastGood.date} from ${source}, on ${cairoDateTime(status.lastGood.fetchedAt)} (Cairo time) ${lastGoodState(status.lastGood)}.`;
}

/**
 * What a failed fetch leaves: nothing was changed, and the last prices fetched (drafts until approved). Said the same
 * on the screen and in the result of the run.
 */
export function keptAfterFailure(kind: MarketPriceKind, status: Pick<MarketKindStatus, 'lastGood'>): string {
  const source = MARKET_SOURCE_NAMES[kind];
  return status.lastGood
    ? `Nothing was changed. The last ${pricesNoun(kind)} fetched from ${source} are of ${status.lastGood.date} ${lastGoodState(status.lastGood)}.`
    : `Nothing was changed. No ${pricesNoun(kind)} were fetched from ${source} yet.`;
}

/** The failure line, when the last fetch failed: when, why, and that nothing was changed. */
export function failureLine(kind: MarketPriceKind, status: MarketKindStatus): string | null {
  if (status.lastOutcome !== 'FAILED' || !status.error || !status.lastAttemptAt) return null;
  return `The last fetch (${cairoDateTime(status.lastAttemptAt)}) failed: ${status.error} ${keptAfterFailure(kind, status)}`;
}

/** When the prices are fetched on their own, as one line (or that the daily fetch is off). */
export function scheduleLine(
  kind: MarketPriceKind,
  schedule: { enabled: boolean; fxHour: number; lmeHour: number; fxUntilHour?: number }
): string {
  if (!schedule.enabled) return 'The daily fetch is off. Use Refresh from market to fetch now.';
  return kind === 'FX'
    ? `Fetched on its own Sunday to Thursday from ${schedule.fxHour}:00 (Cairo time), every 30 minutes until the day's rates show, last try before ${schedule.fxUntilHour ?? FX_UNTIL_HOUR_DEFAULT}:00. New rates are saved as drafts and submitted for approval.`
    : `Fetched on its own Sunday to Thursday from ${schedule.lmeHour}:00 (Cairo time), every 15 minutes until the new prices show. New prices are saved as an import in review.`;
}
