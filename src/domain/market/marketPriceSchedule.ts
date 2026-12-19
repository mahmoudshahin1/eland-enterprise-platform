/**
 * When the market prices are fetched on their own (OneFlow server.js fetchRates / lmeTick), in Cairo time:
 *  - working days only, Sunday to Thursday;
 *  - exchange rates (Central Bank of Egypt): from FX_HOUR (09:00), tried again every 30 minutes until the page shows
 *    the day's rates (the CBE publishes on working days; on a weekend the last working day's rates are the newest),
 *    last try before FX_UNTIL_HOUR (16:00);
 *  - LME cash prices (Westmetall): from 15:00, tried again every 15 minutes until the page shows the prices of the
 *    previous London business day (Monday to Friday) or later.
 * "Refresh from market" fetches at any time. Pure domain: no Prisma / Express / React.
 */

export const FX_HOUR_DEFAULT = 9;
/** No scheduled exchange-rate try from this Cairo hour on. */
export const FX_UNTIL_HOUR_DEFAULT = 16;
export const FX_RETRY_MINUTES = 30;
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

/**
 * The newest day the Central Bank of Egypt publishes rates for, seen on a Cairo day: the day itself on a working day
 * (Sunday to Thursday), else the Thursday before (Friday and Saturday carry Thursday's rates). Bank holidays are not
 * known here.
 */
export function latestCbeRateDay(day: string): string {
  let t = Date.parse(`${day}T00:00:00Z`);
  for (;;) {
    const wd = new Date(t).getUTCDay();
    if (wd <= 4) return new Date(t).toISOString().slice(0, 10);
    t -= DAY_MS;
  }
}

/** True when the CBE page shows the newest rates for this Cairo day (latestCbeRateDay) or later. */
export function fxPageIsCurrent(pageDate: string, cairoDay: string): boolean {
  return pageDate >= latestCbeRateDay(cairoDay);
}

/** What the schedule remembers between runs (kept with the run status). */
export interface MarketScheduleState {
  /** FX: the Cairo day the schedule last ran (whatever its result); not used to decide. */
  scheduledDay?: string | null;
  /**
   * The Cairo day the page already showed the newest prices, by any successful fetch (scheduled or a press). FX: the
   * day's CBE rates (fxPageIsCurrent). LME: the previous London business day (lmePageIsCurrent).
   */
  okDay?: string | null;
  /** The last attempt (ISO), scheduled or by a user. */
  lastAttemptAt?: string | null;
}

/**
 * The exchange-rate fetch is due: a working day, from FX_HOUR and before FX_UNTIL_HOUR, and no fetch has seen the
 * day's rates yet (okDay). A failure, a page still on older rates or a run that found another one going (BUSY)
 * leaves okDay as it was, so the next 30-minute slot (fxRetrySlot) tries again.
 */
export function fxFetchDue(now: Date, state: MarketScheduleState, fxHour = FX_HOUR_DEFAULT, fxUntilHour = FX_UNTIL_HOUR_DEFAULT): boolean {
  const c = cairoClock(now);
  if (c.weekday > 4 || c.hour < fxHour || c.hour >= fxUntilHour) return false;
  return state.okDay !== c.day;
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

function retrySlot(now: Date, minutes: number): string {
  const c = cairoClock(now);
  const minute = Math.floor(c.minute / minutes) * minutes;
  return `${c.day}T${String(c.hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** One key per 15-minute slot of a Cairo day, so one scheduled LME job is queued per slot whatever the workers. */
export function lmeRetrySlot(now: Date): string {
  return retrySlot(now, LME_RETRY_MINUTES);
}

/** One key per 30-minute slot of a Cairo day, so one scheduled exchange-rate job is queued per slot. */
export function fxRetrySlot(now: Date): string {
  return retrySlot(now, FX_RETRY_MINUTES);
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
