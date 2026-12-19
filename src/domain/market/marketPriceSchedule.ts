/**
 * When the market prices are fetched on their own (OneFlow server.js fetchRates / lmeTick), in Cairo time:
 *  - working days only, Sunday to Thursday;
 *  - exchange rates (Central Bank of Egypt): once in the morning (from FX_HOUR);
 *  - LME cash prices (Westmetall): from 15:00, tried again every 15 minutes until the page shows the prices of the
 *    previous London business day (Monday to Friday) or later.
 * "Refresh from market" fetches at any time. Pure domain: no Prisma / Express / React.
 */

export const FX_HOUR_DEFAULT = 9;
export const LME_HOUR_DEFAULT = 15;
export const LME_RETRY_MINUTES = 15;

export interface CairoClock {
  /** YYYY-MM-DD in Cairo. */
  day: string;
  /** 0 = Sunday … 6 = Saturday, in Cairo. */
  weekday: number;
  hour: number;
  minute: number;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** The Cairo date, weekday and time of a moment. */
export function cairoClock(now: Date): CairoClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    weekday: WEEKDAYS[get('weekday')] ?? 0,
    hour: Number(get('hour')),
    minute: Number(get('minute')),
  };
}

/** Sunday to Thursday in Cairo. */
export function isCairoWorkingDay(now: Date): boolean {
  return cairoClock(now).weekday <= 4;
}

const DAY_MS = 86_400_000;

/** The London business day (Monday to Friday) before a day (YYYY-MM-DD). Bank holidays are not known here. */
export function previousLondonBusinessDay(day: string): string {
  let t = Date.parse(`${day}T00:00:00Z`) - DAY_MS;
  for (;;) {
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) return new Date(t).toISOString().slice(0, 10);
    t -= DAY_MS;
  }
}

/** True when the LME page shows the prices of the previous London business day (or later) for this Cairo day. */
export function lmePageIsCurrent(pageDate: string, cairoDay: string): boolean {
  return pageDate >= previousLondonBusinessDay(cairoDay);
}

/** What the schedule remembers between runs (kept with the run status). */
export interface MarketScheduleState {
  /** FX: the Cairo day the morning fetch ran (whatever its result). */
  scheduledDay?: string | null;
  /** LME: the Cairo day the page showed the previous London business day. */
  okDay?: string | null;
  /** The last attempt (ISO), scheduled or by a user. */
  lastAttemptAt?: string | null;
}

/** The morning exchange-rate fetch is due: a working day, from FX_HOUR, not run yet today. */
export function fxFetchDue(now: Date, state: MarketScheduleState, fxHour = FX_HOUR_DEFAULT): boolean {
  const c = cairoClock(now);
  if (c.weekday > 4 || c.hour < fxHour) return false;
  return state.scheduledDay !== c.day;
}

/**
 * The LME fetch is due: a working day, from LME_HOUR, the page has not shown the previous London business day yet
 * today, and the last attempt (by the schedule or a user) was at least 15 minutes ago.
 */
export function lmeFetchDue(now: Date, state: MarketScheduleState, lmeHour = LME_HOUR_DEFAULT): boolean {
  const c = cairoClock(now);
  if (c.weekday > 4 || c.hour < lmeHour) return false;
  if (state.okDay === c.day) return false;
  const last = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : Number.NaN;
  return !Number.isFinite(last) || now.getTime() - last >= LME_RETRY_MINUTES * 60_000;
}

/** One key per 15-minute slot of a Cairo day, so one scheduled LME job is queued per slot whatever the workers. */
export function lmeRetrySlot(now: Date): string {
  const c = cairoClock(now);
  const minute = Math.floor(c.minute / LME_RETRY_MINUTES) * LME_RETRY_MINUTES;
  return `${c.day}T${String(c.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** The schedule switch (env MARKET_PRICE_AUTO_FETCH): on unless "off", "0", "false" or "no". */
export function marketAutoFetchEnabled(value: string | undefined): boolean {
  return !/^(off|0|false|no)$/i.test(String(value ?? '').trim());
}

/** An hour from the environment (0 to 23), else the default. */
export function hourSetting(value: string | undefined, fallback: number): number {
  if (value === undefined || String(value).trim() === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : fallback;
}
