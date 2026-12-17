/**
 * Pure helpers for the Technical Office path boxes and dashboards (no React, no network).
 * Row buttons come from the same rule the server uses (availableFlowActions), so a list row never
 * offers a step the server would refuse for this user; the server still has the final say.
 */
import { HttpError } from '../../api/httpClient';
import { availableFlowActions, flowActorRoles, type FlowActorRoles } from '../../domain/quotationFlow';
import type { CounterTone, FlowAction, FlowListQuery, FlowListRow, MarketRegion, QuotationPriority } from '../../services/quotationFlowApiService';
import { formatWorkingDaysShort } from '../../utils/plainCounts';

export interface FlowUser {
  id?: string | null;
  roles?: readonly string[] | null;
  role?: string | null;
}

export function flowRolesOf(user: FlowUser | null | undefined): FlowActorRoles {
  return flowActorRoles({ roles: (user?.roles || []) as string[], role: user?.role || '' });
}

/** The steps this user may take on a list row right now. */
export function rowFlowActions(row: Pick<FlowListRow, 'stage' | 'toStatus' | 'holderUserId'>, user: FlowUser | null | undefined): FlowAction[] {
  if (!user?.id) return [];
  return availableFlowActions({ stage: row.stage, toStatus: row.toStatus, holderUserId: row.holderUserId }, user.id, flowRolesOf(user));
}

/** True when the server said someone else changed or took the quotation first (HTTP 409). */
export function isFlowConflict(err: unknown): boolean {
  if (err instanceof HttpError) return err.status === 409 || err.code === 'CONFLICT' || err.code === 'INVALID_STATE';
  return false;
}

/** "14:05:09", 24-hour, for the live dashboard's "updated" line. */
export function clockTime(at: string | Date): string {
  const d = typeof at === 'string' ? new Date(at) : at;
  if (Number.isNaN(d.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export function shortDate(at: string | null | undefined): string {
  if (!at) return '—';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Working days beside a figure; under one day in hours or minutes ("15 min", "2 h"). */
export function workingDays(n: number): string {
  return formatWorkingDaysShort(n);
}

/** Colour of a quotation chip on the manager dashboard: red when late, green when done. */
export function chipToneClass(tone: CounterTone): string {
  switch (tone) {
    case 'LATE':
    case 'DONE_LATE':
      return 'border-red-600 bg-red-50 text-red-700';
    case 'DONE':
      return 'border-green-600 bg-green-50 text-green-700';
    case 'PAUSED':
      return 'border-slate-400 bg-slate-100 text-slate-700';
    default:
      return 'border-[#ccdcec] bg-white text-[#002f60]';
  }
}

export function priorityEdgeClass(priority: QuotationPriority): string {
  return priority === 'URGENT' ? 'border-l-4 border-l-[#f05335]' : 'border-l-4 border-l-[#ccdcec]';
}

export interface DonutSegment {
  value: number;
  color: string;
  label: string;
}

/** Arc lengths for an SVG donut (stroke-dasharray), starting at 12 o'clock. Empty when all values are 0. */
export function donutArcs(segments: DonutSegment[], circumference: number): Array<DonutSegment & { length: number; offset: number }> {
  const total = segments.reduce((n, s) => n + Math.max(0, s.value), 0);
  if (total <= 0) return [];
  let used = 0;
  return segments
    .filter((s) => s.value > 0)
    .map((s) => {
      const length = (s.value / total) * circumference;
      const arc = { ...s, length, offset: -used };
      used += length;
      return arc;
    });
}

export interface FlowFilterValue {
  region: MarketRegion | '';
  priority: QuotationPriority | '';
  search: string;
  /** The Technical Office box filters; other lists leave them out. */
  customer?: string;
  refNo?: string;
  /** YYYY-MM-DD, Trx date (when the version was made), both ends included. */
  dateFrom?: string;
  dateTo?: string;
  status?: string;
  salesUserId?: string;
  /** An engineer's id, or 'none' for quotations nobody holds. */
  engineerId?: string;
  hasAttachments?: boolean;
  lateOnly?: boolean;
  /** Open rounds within a working day of the limit. */
  nearOnly?: boolean;
}

export const EMPTY_FILTER: FlowFilterValue = {
  region: '',
  priority: '',
  search: '',
  customer: '',
  refNo: '',
  dateFrom: '',
  dateTo: '',
  status: '',
  salesUserId: '',
  engineerId: '',
  hasAttachments: false,
  lateOnly: false,
  nearOnly: false,
};

/** The query string fields for a filter (empty ones are dropped by the API client). */
export function filterQuery(f: FlowFilterValue): FlowListQuery {
  return {
    region: f.region,
    priority: f.priority,
    search: f.search,
    customer: f.customer || '',
    refNo: f.refNo || '',
    dateFrom: f.dateFrom || '',
    dateTo: f.dateTo || '',
    status: f.status || '',
    salesUserId: f.salesUserId || '',
    engineerId: f.engineerId || '',
    hasAttachments: Boolean(f.hasAttachments),
    lateOnly: Boolean(f.lateOnly),
    nearOnly: Boolean(f.nearOnly),
  };
}

/** A stable key of every filter value, for effect dependencies. */
export function filterKey(f: FlowFilterValue): string {
  return JSON.stringify(filterQuery(f));
}

export function filterIsSet(f: FlowFilterValue): boolean {
  return filterKey(f) !== filterKey(EMPTY_FILTER);
}

// ---------------------------------------------------------------------------------------------
// The engineer box: the cards are the filter (no tabs). Items 15, 17, 31.

export type EngineerCard = 'inBox' | 'myWork' | 'onHold' | 'nearLimit' | 'late' | 'doneToday';

export interface EngineerCardView {
  card: EngineerCard;
  /** The Technical Office list scope the card opens. */
  scope: 'box' | 'mine' | 'all' | 'done_today';
  label: string;
  /** Fixed by the card: the More filters panel does not offer them. */
  status: string;
  lateOnly: boolean;
  nearOnly: boolean;
  /** Statuses the More filters panel still offers on this card. */
  statuses: string[];
  emptyText: string;
}

export const ENGINEER_CARDS: EngineerCard[] = ['inBox', 'myWork', 'onHold', 'nearLimit', 'late', 'doneToday'];

export function isEngineerCard(value: unknown): value is EngineerCard {
  return typeof value === 'string' && (ENGINEER_CARDS as string[]).includes(value);
}

/** What a click on one of the engineer's cards lists. */
export function engineerCardView(card: EngineerCard): EngineerCardView {
  const base = { status: '', lateOnly: false, nearOnly: false };
  switch (card) {
    case 'inBox':
      return { card, scope: 'box', label: 'In the box', ...base, statuses: [], emptyText: 'The box is empty.' };
    case 'myWork':
      return { card, scope: 'mine', label: 'My work', ...base, statuses: ['IN_PROGRESS', 'ON_HOLD', 'AT_PROCUREMENT'], emptyText: 'You hold no quotations. Take one from the box.' };
    case 'onHold':
      return { card, scope: 'all', label: 'On hold', ...base, status: 'ON_HOLD', statuses: [], emptyText: 'Nothing is on hold.' };
    case 'nearLimit':
      return { card, scope: 'mine', label: 'Mine close to the limit', ...base, nearOnly: true, statuses: [], emptyText: 'None of yours is close to the limit.' };
    case 'late':
      return { card, scope: 'all', label: 'Late', ...base, lateOnly: true, statuses: ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD', 'AT_PROCUREMENT'], emptyText: 'Nothing is late.' };
    case 'doneToday':
      return { card, scope: 'done_today', label: 'Done today (mine)', ...base, statuses: ['RELEASED', 'RETURNED_TO_SALES', 'REJECTED'], emptyText: 'You finished nothing yet today.' };
  }
}

/** The list query of a card with the filters of the More filters panel on top. */
export function engineerListQuery(view: EngineerCardView, f: FlowFilterValue): FlowListQuery {
  const q = filterQuery(f);
  const status = view.status || (q.status && view.statuses.includes(q.status) ? q.status : '');
  return { ...q, scope: view.scope, status, lateOnly: view.lateOnly, nearOnly: view.nearOnly };
}

/** Statuses the Status filter offers on each list (the department boxes and the live dashboard). */
export const LIST_STATUSES = {
  open: ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD', 'AT_PROCUREMENT'],
  done: ['RELEASED', 'RETURNED_TO_SALES', 'REJECTED'],
};

/** Steps a list row offers besides Open and Take: Assign (manager), Delegate and Return to box (holder). */
export const ROW_DIALOG_ACTIONS: FlowAction[] = ['assign', 'delegate', 'return_to_box'];

export function rowDialogActions(row: Pick<FlowListRow, 'stage' | 'toStatus' | 'holderUserId'>, user: FlowUser | null | undefined): FlowAction[] {
  const allowed = rowFlowActions(row, user);
  // The manager may also delegate or return what someone else holds; the row keeps that to Assign.
  const holder = Boolean(user?.id && row.holderUserId === user.id);
  return ROW_DIALOG_ACTIONS.filter((a) => allowed.includes(a) && (a === 'assign' || holder));
}

/** Take is shown on every row; it is enabled only when the server rule allows it now. */
export function canTakeRow(row: Pick<FlowListRow, 'stage' | 'toStatus' | 'holderUserId'>, user: FlowUser | null | undefined): boolean {
  return rowFlowActions(row, user).includes('take');
}

// ---------------------------------------------------------------------------------------------
// The manager dashboard: what a click on a ring, card or engineer shows in the table

/** received_today: every version sent to the office today (done or not); received_today_open: those not finished yet. */
export type LiveScope = 'all' | 'box' | 'done_today' | 'returned' | 'received_today' | 'received_today_open';

export interface LiveView {
  scope: LiveScope;
  filter: FlowFilterValue;
  /** Plain words for the table heading. */
  label: string;
}

export const LIVE_DEFAULT_VIEW: LiveView = { scope: 'all', filter: EMPTY_FILTER, label: 'All open quotations' };

export type LiveCardKey =
  | 'inBox'
  | 'inProgress'
  | 'onHold'
  | 'atProcurement'
  | 'returnedToSales'
  | 'rejectedToday'
  | 'releasedToday'
  | 'late'
  | 'urgent'
  | 'nearLimit'
  | 'doneToday'
  | 'open';

export type LiveTarget =
  | { kind: 'region'; region: MarketRegion | ''; label: string }
  /** The "Received today" rings and meter: today's arrivals (in a region, or all), or those not done yet. */
  | { kind: 'received'; region: MarketRegion | ''; label: string; openOnly?: boolean }
  | { kind: 'card'; card: LiveCardKey }
  | { kind: 'engineer'; userId: string; name: string }
  | { kind: 'teamBox'; region: MarketRegion | ''; label: string };

export function liveView(target: LiveTarget): LiveView {
  const f = EMPTY_FILTER;
  switch (target.kind) {
    case 'region':
      return target.region ? { scope: 'all', filter: { ...f, region: target.region }, label: `Open quotations: ${target.label}` } : LIVE_DEFAULT_VIEW;
    case 'received':
      return {
        scope: target.openOnly ? 'received_today_open' : 'received_today',
        filter: { ...f, region: target.region },
        label: `${target.openOnly ? 'Received today, not done yet' : 'Received today'}${target.region ? `: ${target.label}` : ''}`,
      };
    case 'teamBox':
      return { scope: 'box', filter: { ...f, region: target.region }, label: `In the box: ${target.label}` };
    case 'engineer':
      return { scope: 'all', filter: { ...f, engineerId: target.userId }, label: `Held by ${target.name}` };
    case 'card':
      switch (target.card) {
        case 'inBox':
          return { scope: 'box', filter: f, label: 'In the box' };
        case 'inProgress':
          return { scope: 'all', filter: { ...f, status: 'IN_PROGRESS' }, label: 'In progress' };
        case 'onHold':
          return { scope: 'all', filter: { ...f, status: 'ON_HOLD' }, label: 'On hold' };
        case 'atProcurement':
          return { scope: 'all', filter: { ...f, status: 'AT_PROCUREMENT' }, label: 'At Procurement' };
        case 'late':
          return { scope: 'all', filter: { ...f, lateOnly: true }, label: 'Late' };
        case 'nearLimit':
          return { scope: 'all', filter: { ...f, nearOnly: true }, label: 'Close to the limit' };
        case 'doneToday':
          return { scope: 'done_today', filter: f, label: 'Done today' };
        case 'open':
          return LIVE_DEFAULT_VIEW;
        case 'urgent':
          return { scope: 'all', filter: { ...f, priority: 'URGENT' }, label: 'Urgent open' };
        case 'returnedToSales':
          return { scope: 'returned', filter: f, label: 'Returned to Sales' };
        case 'rejectedToday':
          return { scope: 'done_today', filter: { ...f, status: 'REJECTED' }, label: 'Rejected today' };
        case 'releasedToday':
          return { scope: 'done_today', filter: { ...f, status: 'RELEASED' }, label: 'Released today' };
      }
  }
}

/** "just now", "25 s ago", "3 min ago", "2 h ago" since the dashboard was built. */
export function agoText(at: string | Date | null | undefined, nowMs: number): string {
  if (!at) return '';
  const t = typeof at === 'string' ? new Date(at).getTime() : at.getTime();
  if (Number.isNaN(t)) return '';
  const s = Math.max(0, Math.round((nowMs - t) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.floor(m / 60)} h ago`;
}
