/**
 * The Technical Office manager's Assign screen (items 19, 34): Sales quotations sent to the office and
 * VIP custom cable requests (TCRs) in one list. Pure rules only (no database, no React): which card a
 * row falls under, how the VIP requests of one inquiry become one row, and the one order of the list.
 */
import { computeStageSla } from './stageTargets';
import { NEAR_LIMIT_WORKING_DAYS, TECHNICAL_OFFICE_DUE_WORKING_DAYS, type QuotationMarketRegion, type QuotationPriority } from './quotationFlow';

/** The cards over the list; each one is also the list's filter. */
export type AssignView = 'open' | 'unassigned' | 'in_progress' | 'on_hold' | 'at_procurement' | 'near_limit' | 'late' | 'done_today' | 'released_week' | 'released_month';

export const ASSIGN_VIEWS: readonly AssignView[] = ['open', 'unassigned', 'in_progress', 'on_hold', 'at_procurement', 'near_limit', 'late', 'done_today', 'released_week', 'released_month'];

/** The views that list finished work (done today, released this week or this month), newest step first. */
export const DONE_VIEWS: readonly AssignView[] = ['done_today', 'released_week', 'released_month'];

export function isDoneView(view: AssignView): boolean {
  return DONE_VIEWS.includes(view);
}

/** The Incoming page's "Due" filter, on top of the status view: close to the limit, or late. */
export type AssignDue = 'near_limit' | 'late';

export function assignDueOf(value: unknown): AssignDue | null {
  return value === 'near_limit' || value === 'late' ? value : null;
}

/**
 * The Due filter as it applies to a view: finished work has no due time left, so the finished views
 * (done today, released this week or this month) ignore it, for Sales and VIP rows alike. The page
 * mirrors this by turning the Due select off on those views.
 */
export function assignDueForView(view: AssignView, value: unknown): AssignDue | null {
  return isDoneView(view) ? null : assignDueOf(value);
}

export function isAssignView(value: unknown): value is AssignView {
  return typeof value === 'string' && (ASSIGN_VIEWS as readonly string[]).includes(value);
}

export type AssignSource = 'SALES' | 'VIP';

export function assignSourceOf(value: unknown): AssignSource | null {
  return value === 'SALES' || value === 'VIP' ? value : null;
}

/**
 * The Dashboard's "Received today" rings on the Incoming page: every Sales version sent to the office
 * today ('today'), or those of them still open ('today_open'). The rings count sends, done or not, so
 * Status and Due do not apply, and VIP requests are not part of them.
 */
export type AssignReceived = 'today' | 'today_open';

export function assignReceivedOf(value: unknown): AssignReceived | null {
  return value === 'today' || value === 'today_open' ? value : null;
}

/** The Sales list of a "Received today" filter (the Technical Office list's own received scopes). */
export function salesListArgsForReceived(received: AssignReceived): { scope: string } {
  return { scope: received === 'today' ? 'received_today' : 'received_today_open' };
}

/** The list scope and status of the Sales list for each card. */
export function salesListArgsForView(view: AssignView, due: AssignDue | null = null): { scope: string; status?: string; lateOnly?: boolean; nearOnly?: boolean } {
  const args = salesArgsOfView(view);
  if (isDoneView(view)) return args;
  if (due === 'late') return { ...args, lateOnly: true, nearOnly: false };
  if (due === 'near_limit') return { ...args, nearOnly: !args.lateOnly };
  return args;
}

function salesArgsOfView(view: AssignView): { scope: string; status?: string; lateOnly?: boolean; nearOnly?: boolean } {
  switch (view) {
    case 'unassigned':
      return { scope: 'box' };
    case 'in_progress':
      return { scope: 'all', status: 'IN_PROGRESS' };
    case 'on_hold':
      return { scope: 'all', status: 'ON_HOLD' };
    case 'at_procurement':
      return { scope: 'all', status: 'AT_PROCUREMENT' };
    case 'late':
      return { scope: 'all', lateOnly: true };
    case 'near_limit':
      return { scope: 'all', nearOnly: true };
    case 'done_today':
      return { scope: 'done_today' };
    case 'released_week':
    case 'released_month':
      // The versions released since the start of the week or month (the server sets the day).
      return { scope: 'done_since', status: 'RELEASED' };
    default:
      return { scope: 'all' };
  }
}

/** Timer tone shared by both kinds of row: green on time, amber near the limit, red late. */
export type AssignTimerTone = 'ON_TIME' | 'NEAR' | 'LATE' | 'PAUSED' | 'DONE' | 'DONE_LATE';

export interface AssignTimer {
  tone: AssignTimerTone;
  /** Plain words: "1.5 of 3 working days", "6.0 h left of 24 h", "Late by 4.2 h". */
  label: string;
}

/** A round is "near" the limit once it is within one working day of it (the constant lives with the Late rule). */
export { NEAR_LIMIT_WORKING_DAYS };

const WORKING_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a running round is near the limit: not late, not on hold (it does not count down then), and at least
 * (due - 1) working days of Technical Office time, compared unrounded. Every card, list and follow-up count asks here,
 * so a card's number and the list it opens agree.
 */
export function isNearTechnicalOfficeLimit(counter: { workingMs: number; late: boolean }, toStatus: string): boolean {
  return !counter.late && toStatus !== 'ON_HOLD' && counter.workingMs >= (TECHNICAL_OFFICE_DUE_WORKING_DAYS - NEAR_LIMIT_WORKING_DAYS) * WORKING_DAY_MS;
}

/**
 * The Assign screen's timer badge. NEAR asks isNearTechnicalOfficeLimit on the unrounded round time, like every card
 * and list count, so a round at 47.9 hours (shown as 2.0 days) is not NEAR on the row while no card counts it.
 */
export function salesTimer(
  counters: { technicalOfficeWorkingDays: number; technicalOfficeTone: string; technicalOfficeWorkingMs: number },
  toStatus: string,
  /**
   * R13 step 6L: what the server's lateState says about the stay in the department that has the quotation now. A running
   * quotation (not finished by the Technical Office) shows that, so the badge and the Late tag on the row agree;
   * a finished round keeps its own result (Done in x working days, Done late).
   */
  live?: { late: boolean; nearLimit: boolean; workingDays: number }
): AssignTimer {
  const due = TECHNICAL_OFFICE_DUE_WORKING_DAYS;
  if (live && counters.technicalOfficeTone !== 'DONE' && counters.technicalOfficeTone !== 'DONE_LATE') {
    const liveText = `${live.workingDays.toFixed(1)} of ${due} working days`;
    if (live.late) return { tone: 'LATE', label: `Late: ${liveText}` };
    if (toStatus === 'ON_HOLD') return { tone: 'PAUSED', label: `Paused: ${liveText}` };
    return { tone: live.nearLimit ? 'NEAR' : 'ON_TIME', label: liveText };
  }
  const days = counters.technicalOfficeWorkingDays;
  const text = `${days.toFixed(1)} of ${due} working days`;
  switch (counters.technicalOfficeTone) {
    case 'LATE':
      return { tone: 'LATE', label: `Late: ${text}` };
    case 'DONE':
      return { tone: 'DONE', label: `Done in ${days.toFixed(1)} working days` };
    case 'DONE_LATE':
      return { tone: 'DONE_LATE', label: `Done late: ${days.toFixed(1)} working days` };
    case 'PAUSED':
      return { tone: 'PAUSED', label: `Paused: ${text}` };
    default:
      return { tone: isNearTechnicalOfficeLimit({ workingMs: counters.technicalOfficeWorkingMs, late: false }, toStatus) ? 'NEAR' : 'ON_TIME', label: text };
  }
}

export const VIP_TO_STATES = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'] as const;
/**
 * States in which a VIP request can be (re)assigned: the VIP workflow's own rule (customCableWorkflow
 * 'assign'). A built cable waiting for approval (CABLE_CREATED) is with the office but cannot be.
 */
export const VIP_ASSIGNABLE_STATES = ['SUBMITTED_TO_TO', 'RETURNED_TO_TO', 'TO_IN_REVIEW'] as const;
/** States a VIP request reaches once the Technical Office is done with it. */
export const VIP_AFTER_TO_STATES = ['COSTING_IN_PROGRESS', 'COSTING_APPROVAL', 'SALES_READY', 'CUSTOMER_NOTIFIED'] as const;

export const VIP_STATE_LABEL: Record<string, string> = {
  SUBMITTED_TO_TO: 'Waiting for an engineer',
  TO_IN_REVIEW: 'In design',
  CABLE_CREATED: 'Cable built, waiting for approval',
  RETURNED_TO_TO: 'Returned to the office',
  COSTING_IN_PROGRESS: 'Sent to Costing',
  COSTING_APPROVAL: 'Sent to Costing',
  SALES_READY: 'Ready for Sales',
  CUSTOMER_NOTIFIED: 'Customer notified',
};

/** One VIP custom cable request, as read for the Assign screen. */
export interface VipRequestRef {
  id: string;
  requestNumber: string;
  state: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  versionNo: number | null;
  customerName: string;
  projectName: string | null;
  marketRegion: QuotationMarketRegion | null;
  priority: QuotationPriority | null;
  description: string | null;
  sentByName: string | null;
  createdAt: Date;
  updatedAt: Date;
  assignedToUserId: string | null;
  assignedToName: string | null;
}

export type AssignRowStatus = 'unassigned' | 'in_progress' | 'on_hold' | 'at_procurement' | 'waiting_approval' | 'returned' | 'done';

/** One row of the Assign screen. */
export interface AssignRow {
  kind: AssignSource;
  /** Unique in the list: S:<inquiryId> or V:<inquiry id or request id>. */
  key: string;
  number: string;
  versionNo: number | null;
  /** VIP: the request numbers in the row. */
  requestNumbers: string[];
  /** VIP: the requests still with the office. */
  requestIds: string[];
  /** VIP: the requests Assign can move now (VIP_ASSIGNABLE_STATES); Assign covers only these. */
  assignableRequestIds: string[];
  /** Sales: the quotation's inquiry id. VIP: the inquiry the requests belong to, if any. */
  inquiryId: string | null;
  /** VIP: the build page's group (vipCableBuildPath): the inquiry id, or request:<id> for a lone request. */
  vipGroupKey: string | null;
  customerName: string;
  projectName: string | null;
  cableCount: number;
  /** A few cable descriptions, for a VIP row. */
  cables: string[];
  sentByName: string | null;
  sentAt: string | null;
  marketRegion: QuotationMarketRegion | null;
  priority: QuotationPriority;
  status: AssignRowStatus;
  statusLabel: string;
  assigneeId: string | null;
  assigneeName: string | null;
  /** VIP: every engineer holding one of its open requests (Sales: the holder, if any). */
  assigneeIds: string[];
  timer: AssignTimer;
  /**
   * R13 step 6L: the quotation is past the limit in the department that has it now (the server's lateState). Sales
   * quotations only: a VIP request keeps its own 24-hour timer and has no Late tag.
   */
  late?: boolean;
  lateDepartment?: string | null;
  attachmentCount: number;
  /** For the order of a finished list. */
  lastActionAt: string | null;
  /**
   * The list's order (compareAssignRows): for a Sales row the same fields the database sorts the
   * Technical Office list on (stage entry time, then the path row id), so a page cut from the merged
   * list never skips or repeats a row; for a VIP row its first request's time and its key.
   */
  sortAt: string | null;
  sortKey: string;
  isUpdate: boolean;
  /** Sales: where the quotation is on its path, for the row's buttons (the server rule decides). */
  flow: { stage: string; toStatus: string; holderUserId: string | null } | null;
}

function vipTimer(oldestUpdatedAt: Date, state: string, now: Date): AssignTimer {
  const sla = computeStageSla(oldestUpdatedAt, state, now);
  if (sla.status === 'INACTIVE' || sla.remainingHours == null) return { tone: 'DONE', label: 'With Costing or Sales' };
  if (sla.status === 'BREACHED') return { tone: 'LATE', label: `Late by ${Math.abs(sla.remainingHours).toFixed(1)} h of ${sla.targetHours} h` };
  return { tone: sla.status === 'AT_RISK' ? 'NEAR' : 'ON_TIME', label: `${sla.remainingHours.toFixed(1)} h left of ${sla.targetHours} h` };
}

function vipStatus(requests: VipRequestRef[]): { status: AssignRowStatus; label: string } {
  const open = requests.filter((r) => (VIP_TO_STATES as readonly string[]).includes(r.state));
  if (open.length === 0) return { status: 'done', label: VIP_STATE_LABEL[requests[0]?.state] ?? 'Done' };
  if (open.some((r) => !r.assignedToUserId)) return { status: 'unassigned', label: 'Waiting for an engineer' };
  if (open.some((r) => r.state === 'RETURNED_TO_TO')) return { status: 'returned', label: VIP_STATE_LABEL.RETURNED_TO_TO };
  if (open.every((r) => r.state === 'CABLE_CREATED')) return { status: 'waiting_approval', label: VIP_STATE_LABEL.CABLE_CREATED };
  return { status: 'in_progress', label: VIP_STATE_LABEL.TO_IN_REVIEW };
}

/**
 * The VIP requests of one inquiry become one row (a VIP inquiry can hold several cables); a request
 * with no inquiry is a row of its own. The timer is the oldest open request's SLA.
 */
export function vipAssignRows(requests: VipRequestRef[], now: Date): AssignRow[] {
  const groups = new Map<string, VipRequestRef[]>();
  for (const r of requests) {
    const key = r.inquiryId || r.id;
    const list = groups.get(key);
    if (list) list.push(r);
    else groups.set(key, [r]);
  }
  const rows: AssignRow[] = [];
  for (const [key, list] of groups) {
    list.sort((a, b) => a.requestNumber.localeCompare(b.requestNumber));
    const open = list.filter((r) => (VIP_TO_STATES as readonly string[]).includes(r.state));
    const first = list[0];
    const sentAt = new Date(Math.min(...list.map((r) => r.createdAt.getTime())));
    const timerFrom = open.length ? open.reduce((a, b) => (a.updatedAt <= b.updatedAt ? a : b)) : first;
    const assignees = [...new Set(open.map((r) => r.assignedToUserId).filter((v): v is string => Boolean(v)))];
    const status = vipStatus(list);
    const assigneeName =
      assignees.length === 1 ? open.find((r) => r.assignedToUserId === assignees[0])?.assignedToName ?? null : assignees.length > 1 ? `${assignees.length} engineers` : null;
    rows.push({
      kind: 'VIP',
      key: `V:${key}`,
      number: first.inquiryNumber || first.requestNumber,
      versionNo: first.versionNo,
      requestNumbers: list.map((r) => r.requestNumber),
      requestIds: open.map((r) => r.id),
      vipGroupKey: first.inquiryId || `request:${first.id}`,
      assignableRequestIds: open.filter((r) => (VIP_ASSIGNABLE_STATES as readonly string[]).includes(r.state)).map((r) => r.id),
      inquiryId: first.inquiryId,
      customerName: first.customerName,
      projectName: first.projectName,
      cableCount: list.length,
      cables: list.map((r) => r.description).filter((d): d is string => Boolean(d)).slice(0, 3),
      sentByName: first.sentByName,
      sentAt: sentAt.toISOString(),
      marketRegion: first.marketRegion,
      priority: first.priority ?? 'NORMAL',
      status: status.status,
      statusLabel: status.label,
      assigneeId: assignees.length === 1 ? assignees[0] : null,
      assigneeName,
      assigneeIds: assignees,
      timer: open.length ? vipTimer(timerFrom.updatedAt, timerFrom.state, now) : { tone: 'DONE', label: 'Sent on from the office' },
      attachmentCount: 0,
      lastActionAt: new Date(Math.max(...list.map((r) => r.updatedAt.getTime()))).toISOString(),
      sortAt: sentAt.toISOString(),
      sortKey: `V:${key}`,
      isUpdate: (first.versionNo ?? 1) > 1,
      flow: null,
    });
  }
  return rows;
}

/** Which VIP rows each card lists. */
export function vipRowMatchesView(row: AssignRow, view: AssignView): boolean {
  switch (view) {
    case 'open':
      return row.status !== 'done';
    case 'unassigned':
      return row.status === 'unassigned';
    case 'in_progress':
      return row.status === 'in_progress' || row.status === 'returned' || row.status === 'waiting_approval';
    case 'late':
      return row.status !== 'done' && row.timer.tone === 'LATE';
    case 'near_limit':
      return row.status !== 'done' && row.timer.tone === 'NEAR';
    case 'done_today':
    case 'released_week':
    case 'released_month':
      // The done rows were read for the view's own period (sent on to Costing since then).
      return row.status === 'done';
    default:
      // VIP requests are never on hold or at Procurement.
      return false;
  }
}

/**
 * The "Due" filter on a VIP row: its SLA timer is near the limit, or late (finished rows never match).
 * Pass the Due of assignDueForView, so a finished view lists its finished rows whatever Due says.
 */
export function vipRowMatchesDue(row: AssignRow, due: AssignDue | null): boolean {
  if (!due) return true;
  if (row.status === 'done') return false;
  return row.timer.tone === (due === 'late' ? 'LATE' : 'NEAR');
}

/**
 * Urgent first, then the oldest arrival; a finished list shows the newest step first. For Sales rows
 * this is exactly the database's order of the Technical Office list (priority desc, stage entry asc,
 * id asc; done: last step desc, id asc), so merging the first rows of that list stays in one order.
 */
export function compareAssignRows(view: AssignView) {
  const key = (a: AssignRow, b: AssignRow) => (a.sortKey < b.sortKey ? -1 : a.sortKey > b.sortKey ? 1 : 0);
  return (a: AssignRow, b: AssignRow): number => {
    if (isDoneView(view)) return (b.lastActionAt ?? '').localeCompare(a.lastActionAt ?? '') || key(a, b);
    const urgent = (r: AssignRow) => (r.priority === 'URGENT' ? 0 : 1);
    return urgent(a) - urgent(b) || (a.sortAt ?? '').localeCompare(b.sortAt ?? '') || key(a, b);
  };
}

export interface AssignListFilter {
  search?: string;
  customer?: string;
  region?: string;
  priority?: string;
  /** An engineer id, or 'none' for nobody. */
  engineerId?: string;
  /** Held by one of these engineers, or 'any' for held by anyone (the follow-up pages' team and office). */
  holderIds?: string[] | 'any';
  dateFrom?: Date | null;
  dateToExclusive?: Date | null;
  /** Sent to the office before this instant (the start of a Cairo day). */
  sentBefore?: Date | null;
  /** Sales-only filters: a VIP row never matches them. */
  salesOnly?: boolean;
}

/** The filters of the list, applied to VIP rows (a few hundred at most, read in one query). */
export function vipRowMatchesFilter(row: AssignRow, f: AssignListFilter): boolean {
  if (f.salesOnly) return false;
  const has = (value: string | null | undefined, needle: string) => (value || '').toLowerCase().includes(needle.toLowerCase());
  if (f.search && ![row.number, row.customerName, row.projectName, ...row.requestNumbers, ...row.cables].some((v) => has(v, f.search as string))) return false;
  if (f.customer && !has(row.customerName, f.customer)) return false;
  if (f.region && row.marketRegion !== f.region) return false;
  if (f.priority && row.priority !== f.priority) return false;
  if (f.engineerId === 'none' && row.status !== 'unassigned') return false;
  if (f.engineerId && f.engineerId !== 'none' && !row.assigneeIds.includes(f.engineerId)) return false;
  if (f.holderIds === 'any' && row.assigneeIds.length === 0) return false;
  if (Array.isArray(f.holderIds) && !row.assigneeIds.some((id) => (f.holderIds as string[]).includes(id))) return false;
  if (f.dateFrom && (!row.sentAt || new Date(row.sentAt) < f.dateFrom)) return false;
  if (f.dateToExclusive && (!row.sentAt || new Date(row.sentAt) >= f.dateToExclusive)) return false;
  if (f.sentBefore && (!row.sentAt || new Date(row.sentAt) >= f.sentBefore)) return false;
  return true;
}
