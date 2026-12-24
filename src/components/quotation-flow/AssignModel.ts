/**
 * Pure rules of the manager's Incoming page and Dashboard cards (items 1, 19, 31, 34; R3): the cards
 * that open the list, the list's Status and Due filters and how a link sets them, what a row's Assign
 * does, where a row opens, and the engineer list of the Assign dialog.
 */
import type { AssignDue, AssignReceived, AssignRow, AssignSource, AssignSummary, AssignTimerTone, AssignView } from '../../services/technicalOfficeDashboardApiService';
import type { MarketRegion, QuotationPriority } from '../../services/quotationFlowApiService';
import { rowFlowActions, type FlowUser } from './ToFlowModel';
import { vipCableBuildPath } from '../../domain/technicalOfficeTabs';
import { isDoneView } from '../../domain/technicalOfficeAssign';

export interface AssignCardDef {
  view: AssignView;
  label: string;
  /** What the card counts, in plain words. */
  hint: string;
}

/** The manager Dashboard's cards, in order. Each one opens the Incoming page on what it counts. */
export const ASSIGN_CARDS: AssignCardDef[] = [
  { view: 'unassigned', label: 'In the box', hint: 'Nobody took or was given it yet' },
  { view: 'in_progress', label: 'In progress', hint: 'An engineer is on it' },
  { view: 'on_hold', label: 'On hold', hint: 'Sales quotations paused by the engineer' },
  { view: 'at_procurement', label: 'Waiting for Procurement', hint: 'Material availability asked' },
  { view: 'near_limit', label: 'Close to the limit', hint: 'Within a working day of 3 days, or VIP at risk' },
  { view: 'late', label: 'Late', hint: 'Over 3 working days, or VIP over 24 hours' },
  { view: 'done_today', label: 'Done today', hint: 'Released, returned or rejected today' },
  { view: 'released_week', label: 'Released this week', hint: 'Released to Costing since Sunday' },
];

/** The Incoming page's Status filter: the list's view. Late and close to the limit are the Due filter. */
export const INCOMING_STATUSES: Array<{ view: AssignView; label: string }> = [
  { view: 'open', label: 'All open' },
  { view: 'unassigned', label: 'In the box' },
  { view: 'in_progress', label: 'In progress' },
  { view: 'on_hold', label: 'On hold' },
  { view: 'at_procurement', label: 'Waiting for Procurement' },
  { view: 'done_today', label: 'Done today' },
  { view: 'released_week', label: 'Released this week' },
  { view: 'released_month', label: 'Released this month' },
];

export const INCOMING_DUE: Array<{ value: AssignDue | ''; label: string }> = [
  { value: '', label: 'Any time' },
  { value: 'near_limit', label: 'Close to the limit' },
  { value: 'late', label: 'Late' },
];

/**
 * Due applies to open work only: the finished views turn the Due select off (the server ignores it
 * there), and so does "Received today" (it lists today's sends, done or not).
 */
export function incomingDueApplies(view: AssignView, received: AssignReceived | '' = ''): boolean {
  return !received && !isDoneView(view);
}

/** The Due the list asks for: none on a finished view or a "Received today" list. */
export function incomingDueFor(view: AssignView, due: AssignDue | '', received: AssignReceived | '' = ''): AssignDue | '' {
  return incomingDueApplies(view, received) ? due : '';
}

export const ASSIGN_VIEW_TITLE: Record<AssignView, string> = {
  ...(Object.fromEntries(INCOMING_STATUSES.map((s) => [s.view, s.label])) as Record<AssignView, string>),
  near_limit: 'Close to the limit',
  late: 'Late',
};

const ALL_VIEWS: AssignView[] = ['open', 'unassigned', 'in_progress', 'on_hold', 'at_procurement', 'near_limit', 'late', 'done_today', 'released_week', 'released_month'];

export function isAssignView(value: unknown): value is AssignView {
  return typeof value === 'string' && (ALL_VIEWS as string[]).includes(value);
}

export function isAssignSource(value: unknown): value is AssignSource {
  return value === 'SALES' || value === 'VIP';
}

export function isAssignDue(value: unknown): value is AssignDue {
  return value === 'near_limit' || value === 'late';
}

/** What a link to the Incoming page asks for (the Dashboard's cards and rows, old links, notifications). */
export interface IncomingLinkState {
  view: AssignView;
  due: AssignDue | '';
  source: AssignSource | '';
  region: MarketRegion | '';
  priority: QuotationPriority | '';
  engineerId: string;
  /** The Dashboard's "Received today" rings: Status and Due do not apply while it is set. */
  received: AssignReceived | '';
}

const isRegion = (v: string | null): v is MarketRegion => v === 'LOCAL' || v === 'EXPORT_EUROPE' || v === 'EXPORT_AFRICA';

/** The link's filters; a view of late or close to the limit becomes all open work with that Due filter. */
export function incomingStateFromSearch(params: URLSearchParams): IncomingLinkState {
  const asked = params.get('view');
  const view: AssignView = isAssignView(asked) ? asked : 'open';
  const due = params.get('due');
  const priority = params.get('priority');
  const region = params.get('region');
  const source = params.get('source');
  const dueView = view === 'late' || view === 'near_limit' ? view : null;
  return {
    view: dueView ? 'open' : view,
    due: isAssignDue(due) ? due : dueView ?? '',
    source: isAssignSource(source) ? source : '',
    region: isRegion(region) ? region : '',
    priority: priority === 'URGENT' || priority === 'NORMAL' ? priority : '',
    engineerId: params.get('engineer') || '',
    received: isAssignReceived(params.get('received')) ? (params.get('received') as AssignReceived) : '',
  };
}

export function isAssignReceived(value: unknown): value is AssignReceived {
  return value === 'today' || value === 'today_open';
}

/** The words of a "Received today" filter. */
export const RECEIVED_TITLE: Record<AssignReceived, string> = { today: 'Received today', today_open: 'Received today, not done yet' };

/** The number a card shows for the chosen source. */
export function cardCount(summary: AssignSummary | null, view: AssignView, source: AssignSource | ''): number | null {
  const c = summary?.cards[view];
  if (!c) return null;
  return source === 'SALES' ? c.sales : source === 'VIP' ? c.vip : c.total;
}

/**
 * Whether the manager may assign the row now. A Sales quotation follows the path rule (the server
 * rule, the same buttons the quotation page shows); a VIP row while one of its requests can still be
 * assigned.
 */
export function canAssignRow(row: AssignRow, user: FlowUser | null | undefined): boolean {
  // Only requests the VIP workflow lets be assigned (waiting, returned or in design; not a built cable).
  if (row.kind === 'VIP') return row.status !== 'done' && row.assignableRequestIds.length > 0;
  if (!row.flow || !row.inquiryId) return false;
  return rowFlowActions(row.flow as Parameters<typeof rowFlowActions>[0], user).includes('assign');
}

/** Where a click on the row goes: the Technical Office quotation page, or the VIP build page of its inquiry (done rows too). */
export function assignRowLink(row: AssignRow): string | null {
  if (row.kind === 'SALES') return row.inquiryId ? `/internal/technical-office/quotations/${encodeURIComponent(row.inquiryId)}` : null;
  const group = row.vipGroupKey ?? row.inquiryId;
  return group ? vipCableBuildPath(group) : null;
}

/** What a VIP Assign did: every request moved, some, or none (with the first reason). */
export function vipAssignOutcome(total: number, failures: Array<{ requestNumber: string; message: string }>): { ok: boolean; message: string | null } {
  if (failures.length === 0) return { ok: true, message: null };
  const done = total - failures.length;
  const why = failures.map((f) => `${f.requestNumber}: ${f.message}`).join('; ');
  if (done === 0) return { ok: false, message: `Assign did not go through. ${why}` };
  return { ok: false, message: `Assigned ${done} of ${total} cable requests. Not assigned: ${why}` };
}

export function timerToneClass(tone: AssignTimerTone): string {
  switch (tone) {
    case 'LATE':
    case 'DONE_LATE':
      return 'text-red-700 font-semibold';
    case 'NEAR':
      return 'text-amber-800 font-semibold';
    case 'DONE':
      return 'text-green-700';
    case 'PAUSED':
      return 'text-slate-600';
    default:
      return 'text-slate-800';
  }
}

export interface EngineerChoice {
  id: string;
  name: string;
  teamName: string | null;
  open: number;
  late: number;
  /** The least loaded engineer of the row's region team (or of the office), shown first as a hint. */
  suggested: boolean;
  /** 'team': the row's region team (any engineer with a team when the row has no region); 'other': everyone else. */
  group: 'team' | 'other';
}

/**
 * The Assign dialog's engineer list. The row's region team comes first (least open work, then fewest
 * late, then by name) and its first engineer is the suggestion. Everyone else stays selectable below:
 * engineers of other teams, then engineers with no team, then Technical Office managers. A row with no
 * region treats every engineer with a team as its team. Managers and engineers with no team are never
 * suggested. The current engineer is left out.
 */
export function engineerChoices(summary: AssignSummary | null, row: Pick<AssignRow, 'marketRegion' | 'assigneeId'>): EngineerChoice[] {
  const list = (summary?.engineers || []).filter((e) => e.id !== row.assigneeId);
  const inTeam = (e: (typeof list)[number]) => !e.isManager && !!e.teamName && (!row.marketRegion || e.marketRegion === row.marketRegion);
  const rank = (e: (typeof list)[number]) => (inTeam(e) ? 0 : e.isManager ? 3 : e.teamName ? 1 : 2);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b) || a.open - b.open || a.late - b.late || a.name.localeCompare(b.name));
  return sorted.map((e, i) => ({
    id: e.id,
    name: e.name,
    teamName: e.teamName,
    open: e.open,
    late: e.late,
    suggested: i === 0 && inTeam(e),
    group: inTeam(e) ? 'team' : 'other',
  }));
}

export type IncomingRowAction = 'take' | 'assign' | 'delegate';

/**
 * The buttons of an Incoming row besides Open, from the same rules the server uses: Take while the
 * path lets this user take the Sales quotation; Assign as canAssignRow; Delegate on a Sales quotation
 * this user holds (the manager hands his own work to an engineer). VIP rows are assigned only.
 */
export function incomingRowActions(row: AssignRow, user: FlowUser | null | undefined): IncomingRowAction[] {
  const out: IncomingRowAction[] = [];
  const allowed = row.kind === 'SALES' && row.flow && row.inquiryId ? rowFlowActions(row.flow as Parameters<typeof rowFlowActions>[0], user) : [];
  if (allowed.includes('take')) out.push('take');
  if (canAssignRow(row, user)) out.push('assign');
  if (allowed.includes('delegate') && Boolean(user?.id) && row.flow?.holderUserId === user?.id) out.push('delegate');
  return out;
}
