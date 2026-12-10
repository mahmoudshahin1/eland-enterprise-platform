/**
 * Ticket time KPI for the Technical Office (pure): elapsed time in business or calendar hours,
 * time spent with the engineer vs the manager, and tickets closed per day.
 */

export interface BusinessCalendar {
  timeZone: string;
  /** 0 = Sunday … 6 = Saturday. */
  workDays: readonly number[];
  startHour: number;
  endHour: number;
}

/** Decision D2: Sunday–Thursday, 08:00–16:00 Cairo time. */
export const TECHNICAL_OFFICE_BUSINESS_CALENDAR: BusinessCalendar = {
  timeZone: 'Africa/Cairo',
  workDays: [0, 1, 2, 3, 4],
  startHour: 8,
  endHour: 16,
};

export type HoursMode = 'business' | 'calendar';

const HOUR_MS = 3_600_000;

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  weekday: number;
}

function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    hour: Number(get('hour')) % 24,
    weekday: weekdays.indexOf(get('weekday')),
  };
}

/** Local calendar day (YYYY-MM-DD) of an instant in the calendar's time zone. */
export function localDayKey(at: Date, timeZone: string): string {
  const p = localParts(at, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/** The instant at which the zone's wall clock reads y-m-d h:00. */
function zonedInstant(year: number, month: number, day: number, hour: number, timeZone: string): number {
  let guess = Date.UTC(year, month - 1, day, hour);
  for (let i = 0; i < 2; i += 1) {
    const p = localParts(new Date(guess), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour);
    guess -= asUtc - Date.UTC(year, month - 1, day, hour);
  }
  return guess;
}

export function elapsedMs(start: Date, end: Date, mode: HoursMode, calendar: BusinessCalendar): number {
  const from = start.getTime();
  const to = end.getTime();
  if (!(to > from)) return 0;
  if (mode === 'calendar') return to - from;

  let total = 0;
  const first = localParts(start, calendar.timeZone);
  let cursor = Date.UTC(first.year, first.month - 1, first.day);
  const lastDay = localParts(end, calendar.timeZone);
  const lastKey = Date.UTC(lastDay.year, lastDay.month - 1, lastDay.day);
  while (cursor <= lastKey) {
    const d = new Date(cursor);
    if (calendar.workDays.includes(d.getUTCDay())) {
      const open = zonedInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), calendar.startHour, calendar.timeZone);
      const close = zonedInstant(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), calendar.endHour, calendar.timeZone);
      const overlap = Math.min(close, to) - Math.max(open, from);
      if (overlap > 0) total += overlap;
    }
    cursor += 24 * HOUR_MS;
  }
  return total;
}

export interface KpiEvent {
  requestId: string;
  at: Date;
  toState: string;
  holderUserId: string | null;
  action: string;
}

const CLOSE_STATES = new Set(['COSTING_IN_PROGRESS', 'REJECTED']);

const ACTION_TO_STATE: Record<string, string> = {
  submit: 'SUBMITTED_TO_TO',
  take: 'TO_IN_REVIEW',
  assign: 'TO_IN_REVIEW',
  release: 'SUBMITTED_TO_TO',
  mark_cable_created: 'CABLE_CREATED',
  approve: 'COSTING_IN_PROGRESS',
  reject: 'REJECTED',
  complete_costing: 'SALES_READY',
  approve_costing: 'SALES_READY',
  return_costing: 'COSTING_IN_PROGRESS',
  return_to_to: 'RETURNED_TO_TO',
  notify_customer: 'CUSTOMER_NOTIFIED',
};

export interface KpiEventRow {
  requestId: string;
  createdAt: Date;
  fromCanonicalStatus?: string | null;
  notes?: string | null;
  metadata?: unknown;
  changedByUserId?: string | null;
}

/** Uses event metadata when present; older rows fall back to the "action: reason" notes prefix. Unknown rows are skipped. */
export function eventsFromRows(rows: readonly KpiEventRow[]): KpiEvent[] {
  const events: KpiEvent[] = [];
  for (const row of rows) {
    const meta = row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : null;
    if (meta && typeof meta.toState === 'string' && typeof meta.action === 'string') {
      events.push({
        requestId: row.requestId,
        at: row.createdAt,
        toState: meta.toState,
        holderUserId: typeof meta.holderUserId === 'string' ? meta.holderUserId : null,
        action: meta.action,
      });
      continue;
    }
    const notes = (row.notes || '').trim();
    const action = row.fromCanonicalStatus == null && /^Submitted/i.test(notes) ? 'submit' : notes.split(':')[0].trim();
    const toState = ACTION_TO_STATE[action];
    if (!toState) continue;
    events.push({
      requestId: row.requestId,
      at: row.createdAt,
      toState,
      holderUserId: toState === 'TO_IN_REVIEW' || toState === 'CABLE_CREATED' ? row.changedByUserId ?? null : null,
      action,
    });
  }
  return events;
}

export interface TicketSummary {
  perTicket: Array<{ requestId: string; openToCloseMs: number | null; engineerMs: number; managerMs: number }>;
  perUser: Array<{ userId: string; engineerMs: number; tickets: number }>;
  closedPerDay: Array<{ day: string; count: number }>;
}

export function summarizeTickets(events: readonly KpiEvent[], now: Date, mode: HoursMode, calendar: BusinessCalendar): TicketSummary {
  const byRequest = new Map<string, KpiEvent[]>();
  for (const e of events) byRequest.set(e.requestId, [...(byRequest.get(e.requestId) || []), e]);

  const perTicket: TicketSummary['perTicket'] = [];
  const userMs = new Map<string, number>();
  const userTickets = new Map<string, Set<string>>();
  const closedDays = new Map<string, number>();

  for (const [requestId, list] of byRequest) {
    const sorted = [...list].sort((a, b) => a.at.getTime() - b.at.getTime());
    const closeIndex = sorted.findIndex((e) => CLOSE_STATES.has(e.toState));
    const closeAt = closeIndex >= 0 ? sorted[closeIndex].at : null;
    let engineerMs = 0;
    let managerMs = 0;
    const limit = closeIndex >= 0 ? closeIndex : sorted.length;
    for (let i = 0; i < limit; i += 1) {
      const span = sorted[i];
      const end = i + 1 < sorted.length ? sorted[i + 1].at : closeAt ?? now;
      const ms = elapsedMs(span.at, end, mode, calendar);
      if (span.toState === 'TO_IN_REVIEW') {
        engineerMs += ms;
        if (span.holderUserId) {
          userMs.set(span.holderUserId, (userMs.get(span.holderUserId) || 0) + ms);
          userTickets.set(span.holderUserId, (userTickets.get(span.holderUserId) || new Set()).add(requestId));
        }
      } else if (span.toState === 'CABLE_CREATED') {
        managerMs += ms;
      }
    }
    if (closeAt) {
      const day = localDayKey(closeAt, calendar.timeZone);
      closedDays.set(day, (closedDays.get(day) || 0) + 1);
    }
    perTicket.push({
      requestId,
      openToCloseMs: closeAt ? elapsedMs(sorted[0].at, closeAt, mode, calendar) : null,
      engineerMs,
      managerMs,
    });
  }

  return {
    perTicket,
    perUser: [...userMs].map(([userId, ms]) => ({ userId, engineerMs: ms, tickets: userTickets.get(userId)?.size || 0 })),
    closedPerDay: [...closedDays].map(([day, count]) => ({ day, count })).sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/** h:mm label for a duration. */
export function formatDurationHm(ms: number): string {
  const totalMinutes = Math.round(ms / 60_000);
  return `${Math.floor(totalMinutes / 60)}:${String(totalMinutes % 60).padStart(2, '0')}`;
}
