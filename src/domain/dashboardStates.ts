/**
 * The three states of a dashboard: Finished, Pending, Late (owner, 22 and 23 Dec 2026). Pure rules; the server decides a state with
 * them, the card counts it and the list the card opens filters by it, so the two always show the same number.
 *
 *  - Finished: issued to the customer (Sales), or released, returned to Sales or rejected (Technical Office).
 *  - Late: past the limit in the department that has it now, as lateState answers it. On hold is never Late here.
 *  - Pending: everything else that is open. Pending + Late = open now.
 */
export type DashboardState = 'finished' | 'pending' | 'late';
export const DASHBOARD_STATES: readonly DashboardState[] = ['finished', 'pending', 'late'];
export const DASHBOARD_STATE_LABEL: Record<DashboardState, string> = { finished: 'Finished', pending: 'Pending', late: 'Late' };

export type StatePeriod = 'today' | 'week' | 'month';
export const STATE_PERIOD_WORDS: Record<StatePeriod, string> = { today: 'today', week: 'this week', month: 'this month' };

export function statePeriodOf(value: unknown, fallback: StatePeriod = 'week'): StatePeriod {
  return value === 'today' || value === 'week' || value === 'month' ? value : fallback;
}

export function dashboardStateOf(value: unknown): DashboardState | null {
  return (DASHBOARD_STATES as readonly unknown[]).includes(value) ? (value as DashboardState) : null;
}

/** The state of one quotation. `finished`: it left the reader's department for good (issued, or released, returned, rejected). */
export function stateOf(q: { finished: boolean; onHold: boolean; late: boolean }): DashboardState {
  if (q.finished) return 'finished';
  return q.late && !q.onHold ? 'late' : 'pending';
}

// --- Technical Office -------------------------------------------------------------------------------------------

/** The columns of the days grid: the first, second and third working day of the stay, past it, or on hold. */
export type DayColumn = 'day1' | 'day2' | 'day3' | 'late' | 'on_hold';
export const DAY_COLUMNS: ReadonlyArray<{ key: DayColumn; label: string }> = [
  { key: 'day1', label: 'Day 1' },
  { key: 'day2', label: 'Day 2' },
  { key: 'day3', label: 'Day 3' },
  { key: 'late', label: 'Late' },
  { key: 'on_hold', label: 'On hold' },
];

/** The lists a figure of the Technical Office dashboards opens (`?state=` on Tracking). */
export type OfficeListKey =
  | DashboardState
  | Exclude<DayColumn, 'late'>
  | 'released'
  | 'returned'
  | 'at_procurement'
  | 'in_box'
  | 'close_to_limit'
  | 'on_hold_long'
  | 'urgent'
  | 'return_requests';

export const OFFICE_LIST_LABEL: Record<OfficeListKey, string> = {
  finished: 'Finished',
  pending: 'Pending',
  late: 'Late',
  day1: 'Day 1',
  day2: 'Day 2',
  day3: 'Day 3',
  on_hold: 'On hold',
  released: 'Released to Costing',
  returned: 'Returned to Sales',
  at_procurement: 'At Procurement',
  in_box: 'In the box',
  close_to_limit: 'Close to the limit',
  on_hold_long: 'On hold over 3 days',
  urgent: 'Urgent',
  return_requests: 'Return requests open',
};
/** The lists of finished work; they take a period. */
export const OFFICE_FINISHED_LISTS: readonly OfficeListKey[] = ['finished', 'released', 'returned'];

export function officeListKeyOf(value: unknown): OfficeListKey | null {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(OFFICE_LIST_LABEL, value) ? (value as OfficeListKey) : null;
}

/** Working days on hold after which "Needs you now" shows a quotation. */
export const LONG_HOLD_WORKING_DAYS = 3;
const DAY_MS = 86_400_000;

/** One quotation with the Technical Office now. */
export interface OfficeWorkFacts {
  toStatus: string;
  holderUserId: string | null;
  priority: string;
  /** lateState of its stay. */
  late: boolean;
  closeToLimit: boolean;
  workingMs: number;
  /** Working time since it was put on hold; null when it is not on hold. */
  holdWorkingMs: number | null;
}

export const isOnHold = (q: Pick<OfficeWorkFacts, 'toStatus'>): boolean => q.toStatus === 'ON_HOLD';

export function officeStateOf(q: OfficeWorkFacts): DashboardState {
  return stateOf({ finished: false, onHold: isOnHold(q), late: q.late });
}

export function dayColumnOf(q: OfficeWorkFacts): DayColumn {
  if (isOnHold(q)) return 'on_hold';
  if (q.late) return 'late';
  // Exactly three working days is still the third day.
  const day = Math.min(3, Math.floor(q.workingMs / DAY_MS) + 1);
  return `day${day}` as DayColumn;
}

/**
 * Whether open work is in a list. An engineer's Late is their own late work; the box's late work nobody has is in their Pending list,
 * where the box is, and marked Late on its row.
 */
export function inOfficeList(q: OfficeWorkFacts, key: OfficeListKey, engineerId: string | null = null): boolean {
  switch (key) {
    case 'pending':
      return engineerId ? !inOfficeList(q, 'late', engineerId) : officeStateOf(q) === 'pending';
    case 'late':
      return officeStateOf(q) === 'late' && (!engineerId || q.holderUserId === engineerId);
    case 'day1':
    case 'day2':
    case 'day3':
    case 'on_hold':
      return dayColumnOf(q) === key;
    case 'in_box':
      return q.toStatus === 'IN_BOX';
    case 'close_to_limit':
      return q.closeToLimit && !isOnHold(q);
    case 'on_hold_long':
      return isOnHold(q) && (q.holdWorkingMs ?? 0) > LONG_HOLD_WORKING_DAYS * DAY_MS;
    case 'urgent':
      return q.priority === 'URGENT';
    default:
      return false;
  }
}

/** A step on a quotation's path, as the day's reports read it. */
export interface OfficeMove {
  inquiryId: string;
  action: string;
  fromStage: string | null;
  toStage: string;
  actorUserId: string | null;
  targetUserId: string | null;
  createdAt: Date;
}

const FINISHING: readonly string[] = ['release', 'return_to_sales', 'reject'];
const OFFICE = 'TECHNICAL_OFFICE';

export interface EngineerToday {
  /** Given to them, or taken by them, today. */
  assigned: number;
  /** Came to the office today, and with them now or finished by them. */
  came: number;
  /** Of those, finished today. */
  finishedOfCame: number;
  /** Finished today, but came before today. */
  finishedEarlier: number;
}
const NOTHING: EngineerToday = { assigned: 0, came: 0, finishedOfCame: 0, finishedEarlier: 0 };

/**
 * The engineers' report of one day, from that day's steps. A quotation belongs to the engineer who finished it after it came, else to
 * whoever holds it now, else to nobody (key ''), so the rows add up to the office. A version counts once, on its last arrival of the day.
 */
export function engineersToday(moves: OfficeMove[], holderOf: (inquiryId: string) => string | null): { byEngineer: Map<string, EngineerToday>; office: EngineerToday } {
  const byEngineer = new Map<string, EngineerToday>();
  const office = { ...NOTHING };
  const add = (engineer: string | null, key: keyof EngineerToday) => {
    const row = byEngineer.get(engineer ?? '') ?? { ...NOTHING };
    row[key] += 1;
    byEngineer.set(engineer ?? '', row);
    office[key] += 1;
  };
  const perQuotation = new Map<string, OfficeMove[]>();
  for (const m of [...moves].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const list = perQuotation.get(m.inquiryId);
    if (list) list.push(m);
    else perQuotation.set(m.inquiryId, [m]);
  }
  for (const [inquiryId, list] of perQuotation) {
    const assignedTo = new Set<string>();
    for (const m of list) {
      const who = m.action === 'take' ? m.actorUserId : m.action === 'assign' || m.action === 'delegate' ? m.targetUserId : null;
      if (who) assignedTo.add(who);
    }
    for (const who of assignedTo) add(who, 'assigned');
    const arrival = list.map((m) => m.action).lastIndexOf('send_to_technical_office');
    const finish = [...list.slice(arrival + 1)].reverse().find((m) => FINISHING.includes(m.action));
    if (arrival < 0) {
      if (finish) add(finish.actorUserId, 'finishedEarlier');
      continue;
    }
    const engineer = finish ? finish.actorUserId : holderOf(inquiryId);
    add(engineer, 'came');
    if (finish) add(engineer, 'finishedOfCame');
  }
  return { byEngineer, office };
}

export interface OfficeMovesDay {
  day: string;
  cameIn: number;
  wentOut: number;
}
export interface OfficeMovesOut {
  procurement: number;
  costing: number;
  sales: number;
  rejected: number;
  /** Sales copied it to a new version while it was with the office. */
  replaced: number;
}

/** Into and out of the Technical Office per day. A step that keeps the quotation in the office is neither. */
export function officeMovesPerDay(moves: OfficeMove[], days: readonly string[], dayOf: (at: Date) => string): { days: OfficeMovesDay[]; cameIn: number; wentOut: number; out: OfficeMovesOut } {
  const rows = new Map(days.map((day) => [day, { day, cameIn: 0, wentOut: 0 }]));
  const out: OfficeMovesOut = { procurement: 0, costing: 0, sales: 0, rejected: 0, replaced: 0 };
  let cameIn = 0;
  let wentOut = 0;
  for (const m of moves) {
    const into = m.toStage === OFFICE && m.fromStage !== OFFICE;
    const outOf = m.fromStage === OFFICE && m.toStage !== OFFICE;
    if (!into && !outOf) continue;
    // A move on a day off is shown on a day of its own, never left out.
    const day = dayOf(m.createdAt);
    const row = rows.get(day) ?? { day, cameIn: 0, wentOut: 0 };
    rows.set(day, row);
    if (into) {
      row.cameIn += 1;
      cameIn += 1;
    } else {
      row.wentOut += 1;
      wentOut += 1;
      if (m.action === 'reject') out.rejected += 1;
      else if (m.action === 'new_version') out.replaced += 1;
      else if (m.toStage === 'PROCUREMENT') out.procurement += 1;
      else if (m.toStage === 'SALES') out.sales += 1;
      else out.costing += 1;
    }
  }
  return { days: [...rows.values()].sort((a, b) => a.day.localeCompare(b.day)), cameIn, wentOut, out };
}
