/**
 * Team follow-up metrics of the Technical Office (item 32) and the manager's forecast (item 36).
 * Pure functions over path steps: no database, no React. Working time counts Sunday to Thursday,
 * Cairo time, and leaves hold time out (the same rule as the quotation counters).
 */
import {
  TECHNICAL_OFFICE_DUE_WORKING_DAYS,
  computeFlowCounters,
  isCairoWorkingDay,
  workingMsBetween,
  type FlowEventLike,
} from './quotationFlow';

export const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;

const ymdFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The Cairo calendar day of a moment, YYYY-MM-DD. */
export function cairoYmd(at: Date): string {
  return ymdFormat.format(at);
}

/** A YYYY-MM-DD day moved by `days` calendar days. */
export function shiftYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function weekdayOfYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** The Sunday that starts the Cairo working week holding `now`. */
export function cairoWeekStartYmd(now: Date): string {
  const today = cairoYmd(now);
  return shiftYmd(today, -weekdayOfYmd(today));
}

export function cairoMonthStartYmd(now: Date): string {
  return `${cairoYmd(now).slice(0, 7)}-01`;
}

/** The last `n` working days (Sunday to Thursday), oldest first, ending today or the last working day before it. */
export function lastWorkingDays(now: Date, n: number): string[] {
  const out: string[] = [];
  let ymd = cairoYmd(now);
  for (let guard = 0; out.length < n && guard < n * 3; guard += 1) {
    const wd = weekdayOfYmd(ymd);
    if (wd !== 5 && wd !== 6) out.unshift(ymd);
    ymd = shiftYmd(ymd, -1);
  }
  return out;
}

/** One step on a quotation's path, as the metrics read it. */
export interface MetricEvent extends FlowEventLike {
  action: string;
  createdAt: Date;
  inquiryId: string;
  /** The quotation number every version shares (null on an older quotation with one version). */
  inquiryGroupKey?: string | null;
  versionNo: number;
  actorUserId: string | null;
  targetUserId: string | null;
}

export const FINISH_ACTIONS = ['release', 'return_to_sales', 'reject'] as const;
export type FinishAction = (typeof FINISH_ACTIONS)[number];

/** One Technical Office round that ended with a release, a return to Sales or a reject. */
export interface FinishedRound {
  inquiryId: string;
  /** The quotation (all its versions): its group key, or the version id when it has none. */
  quotationKey: string;
  versionNo: number;
  sentAt: Date;
  finishedAt: Date;
  finish: FinishAction;
  /** The engineer who finished it. */
  engineerId: string | null;
  /** Working ms from the send to the first take or assign; null when nobody took it before it ended. */
  msToTake: number | null;
  /** Technical Office working ms of the round, hold left out. */
  workingMs: number;
  late: boolean;
  /** First send of the quotation and nothing sent back to the office earlier. */
  firstRound: boolean;
  /** A later round came back to the office after this one ended (from Sales or Costing). */
  cameBack: boolean;
}

function isFinish(action: string): action is FinishAction {
  return (FINISH_ACTIONS as readonly string[]).includes(action);
}

/**
 * Every finished round in one quotation's steps (all versions of one quotation number, oldest first).
 * A round starts at "send to the Technical Office" and ends at its release, return or reject.
 */
export function finishedRounds(events: MetricEvent[]): FinishedRound[] {
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const rounds: FinishedRound[] = [];
  let start = -1;
  let sends = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const e = sorted[i];
    if (e.action === 'send_to_technical_office') {
      start = i;
      sends += 1;
      continue;
    }
    if (start < 0 || !isFinish(e.action)) continue;
    const slice = sorted.slice(start, i + 1);
    const sentAt = sorted[start].createdAt;
    const counters = computeFlowCounters({ createdAt: sentAt, events: slice, now: e.createdAt });
    const firstTake = slice.find((x) => x.action === 'take' || x.action === 'assign');
    rounds.push({
      inquiryId: e.inquiryId,
      quotationKey: e.inquiryGroupKey || e.inquiryId,
      versionNo: e.versionNo,
      sentAt,
      finishedAt: e.createdAt,
      finish: e.action,
      engineerId: e.actorUserId,
      msToTake: firstTake ? workingMsBetween(sentAt, firstTake.createdAt) : null,
      workingMs: counters.technicalOfficeWorkingDays * DAY_MS,
      late: counters.technicalOfficeWorkingDays > TECHNICAL_OFFICE_DUE_WORKING_DAYS,
      firstRound: sends === 1,
      cameBack: sorted.slice(i + 1).some((x) => x.action === 'send_to_technical_office'),
    });
    start = -1;
  }
  return rounds;
}

/** Working ms a quotation spent on hold between `from` and `to`, when the hold was put by one of `people` (all when null). */
export function holdMsBetween(events: MetricEvent[], from: Date, to: Date, people: Set<string> | null): number {
  const sorted = [...events].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  let total = 0;
  for (let i = 0; i < sorted.length; i += 1) {
    const e = sorted[i];
    if (e.toStatus !== 'ON_HOLD' || e.action !== 'hold') continue;
    if (people && (!e.actorUserId || !people.has(e.actorUserId))) continue;
    // The hold lasts until a step moves it off hold (a comment or a reassign on hold keeps it held).
    const next = sorted.slice(i + 1).find((x) => x.toStatus !== 'ON_HOLD');
    const end = next?.createdAt ?? to;
    const a = Math.max(e.createdAt.getTime(), from.getTime());
    const b = Math.min(end.getTime(), to.getTime());
    if (b > a) total += workingMsBetween(new Date(a), new Date(b));
  }
  return total;
}

export function percent(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((n, v) => n + v, 0) / values.length : null;
}

const round1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
const round2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);

export interface OutputCounts {
  released: number;
  returned: number;
  rejected: number;
  total: number;
}

export function outputCounts(rounds: FinishedRound[]): OutputCounts {
  const released = rounds.filter((r) => r.finish === 'release').length;
  const returned = rounds.filter((r) => r.finish === 'return_to_sales').length;
  const rejected = rounds.filter((r) => r.finish === 'reject').length;
  return { released, returned, rejected, total: released + returned + rejected };
}

export interface RoundSummary {
  output: OutputCounts;
  /** Average working hours from arriving in the box to being taken. */
  avgHoursToTake: number | null;
  /** Average Technical Office working days per quotation, all its rounds together (hold left out). */
  avgWorkingDaysPerQuotation: number | null;
  /** Average Technical Office working hours per cable. */
  avgWorkingHoursPerCable: number | null;
  /** Released at the first try and never sent back: share of releases. */
  rightFirstTimePct: number | null;
  /** Released, then came back to the office from Sales or Costing. */
  cameBack: number;
  onTimePct: number | null;
  latePct: number | null;
  /** Average number of versions per quotation finished (its highest version). */
  versionsPerQuotation: number | null;
}

/** The summary of a set of finished rounds; `cablesOf` gives each version's cable count. */
export function summarizeRounds(rounds: FinishedRound[], cablesOf: (inquiryId: string) => number): RoundSummary {
  const taken = rounds.map((r) => r.msToTake).filter((v): v is number => v != null);
  const releases = rounds.filter((r) => r.finish === 'release');
  const cables = rounds.reduce((n, r) => n + Math.max(1, cablesOf(r.inquiryId)), 0);
  const workingMs = rounds.reduce((n, r) => n + r.workingMs, 0);
  // Per quotation: the working time of all its rounds, and how many versions it has (its highest version).
  const perQuotation = new Map<string, { workingMs: number; versions: number }>();
  for (const r of rounds) {
    const q = perQuotation.get(r.quotationKey) ?? { workingMs: 0, versions: 0 };
    q.workingMs += r.workingMs;
    q.versions = Math.max(q.versions, r.versionNo);
    perQuotation.set(r.quotationKey, q);
  }
  const quotations = [...perQuotation.values()];
  return {
    output: outputCounts(rounds),
    avgHoursToTake: round1(average(taken.map((ms) => ms / HOUR_MS))),
    avgWorkingDaysPerQuotation: round2(average(quotations.map((q) => q.workingMs / DAY_MS))),
    avgWorkingHoursPerCable: rounds.length ? round1(workingMs / HOUR_MS / cables) : null,
    rightFirstTimePct: percent(releases.filter((r) => r.firstRound && !r.cameBack).length, releases.length),
    cameBack: releases.filter((r) => r.cameBack).length,
    onTimePct: percent(rounds.filter((r) => !r.late).length, rounds.length),
    latePct: percent(rounds.filter((r) => r.late).length, rounds.length),
    versionsPerQuotation: round1(average(quotations.map((q) => q.versions))),
  };
}

/** Finished rounds per working day, for the trend line (days with none count 0). */
export function dailyTrend(rounds: FinishedRound[], days: string[]): Array<{ day: string; total: number }> {
  const counts = new Map(days.map((d) => [d, 0]));
  for (const r of rounds) {
    const d = cairoYmd(r.finishedAt);
    if (counts.has(d)) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return days.map((day) => ({ day, total: counts.get(day) ?? 0 }));
}

export type LoadState = 'overloaded' | 'room' | 'balanced';

export interface EngineerLoad {
  id: string;
  name: string;
  open: number;
  late: number;
}

/**
 * Who is overloaded and who has room, against the team's average open load: overloaded at 1.5 times
 * the average and at least two more than it; room at half the average or less. The hint for the next
 * assignment is the engineer with the least open work, then the fewest late items, then by name.
 */
export function loadBalance<T extends EngineerLoad>(engineers: T[]): { rows: Array<T & { state: LoadState }>; averageOpen: number; next: T | null } {
  const avg = engineers.length ? engineers.reduce((n, e) => n + e.open, 0) / engineers.length : 0;
  const rows = engineers.map((e) => ({
    ...e,
    state: (e.open >= avg * 1.5 && e.open >= avg + 2 ? 'overloaded' : e.open <= avg / 2 ? 'room' : 'balanced') as LoadState,
  }));
  const next = [...engineers].sort((a, b) => a.open - b.open || a.late - b.late || a.name.localeCompare(b.name))[0] ?? null;
  return { rows, averageOpen: Math.round(avg * 10) / 10, next };
}

/** Working hours of a Cairo working day, used for today's forecast. */
export const WORKDAY_START_HOUR = 8;
export const WORKDAY_END_HOUR = 17;

function cairoHourOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h + m / 60;
}

export interface TodayForecast {
  workingDay: boolean;
  hoursElapsed: number;
  hoursLeft: number;
  /** Quotations finished per working hour so far today. */
  pacePerHour: number | null;
  receivedToday: number;
  finishedOfReceivedToday: number;
  /** Of today's arrivals, how many will be finished by the end of the day at this pace. */
  projectedOfReceivedToday: number;
  /** Everything finished today by the end of the day at this pace. */
  projectedFinishedToday: number;
  /** Today's arrivals still open at the end of the day at this pace. */
  projectedLeftOpen: number;
}

/**
 * At the pace of today so far (finished per working hour since the day started at 08:00), how many of
 * today's arrivals will be finished by 17:00. Before the first hour the pace is not known yet.
 */
export function todayForecast(input: { now: Date; receivedToday: number; finishedOfReceivedToday: number; finishedToday: number }): TodayForecast {
  const workingDay = isCairoWorkingDay(input.now);
  const hour = cairoHourOfDay(input.now);
  const span = WORKDAY_END_HOUR - WORKDAY_START_HOUR;
  const hoursElapsed = workingDay ? Math.min(span, Math.max(0, hour - WORKDAY_START_HOUR)) : 0;
  const hoursLeft = workingDay ? span - hoursElapsed : 0;
  const pacePerHour = hoursElapsed >= 1 ? input.finishedToday / hoursElapsed : null;
  const more = pacePerHour == null ? 0 : Math.floor(pacePerHour * hoursLeft);
  const openOfToday = Math.max(0, input.receivedToday - input.finishedOfReceivedToday);
  const projectedOfReceivedToday = input.finishedOfReceivedToday + Math.min(openOfToday, more);
  return {
    workingDay,
    hoursElapsed: Math.round(hoursElapsed * 10) / 10,
    hoursLeft: Math.round(hoursLeft * 10) / 10,
    pacePerHour: pacePerHour == null ? null : Math.round(pacePerHour * 10) / 10,
    receivedToday: input.receivedToday,
    finishedOfReceivedToday: input.finishedOfReceivedToday,
    projectedOfReceivedToday,
    projectedFinishedToday: input.finishedToday + more,
    projectedLeftOpen: Math.max(0, input.receivedToday - projectedOfReceivedToday),
  };
}
