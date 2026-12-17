/**
 * Pure rules of the manager's Assign screen (items 1, 19, 31, 34): the cards that filter the list,
 * what a row's Assign does, where a row opens, and the engineer list of the Assign dialog.
 */
import type { AssignRow, AssignSource, AssignSummary, AssignTimerTone, AssignView } from '../../services/technicalOfficeDashboardApiService';
import { rowFlowActions, type FlowUser } from './ToFlowModel';
import { vipCableBuildPath } from '../../domain/technicalOfficeTabs';

export interface AssignCardDef {
  view: AssignView;
  label: string;
  /** What the card counts, in plain words. */
  hint: string;
}

/** The cards over the list, in order. Each one is also the list's filter. */
export const ASSIGN_CARDS: AssignCardDef[] = [
  { view: 'unassigned', label: 'Waiting for an engineer', hint: 'Nobody took or was given it yet' },
  { view: 'in_progress', label: 'In progress', hint: 'An engineer is on it' },
  { view: 'near_limit', label: 'Close to the limit', hint: 'Within a working day of 3 days, or VIP at risk' },
  { view: 'late', label: 'Late', hint: 'Over 3 working days, or VIP over 24 hours' },
  { view: 'on_hold', label: 'On hold', hint: 'Sales quotations paused by the engineer' },
  { view: 'at_procurement', label: 'At Procurement', hint: 'Material availability asked' },
  { view: 'done_today', label: 'Done today', hint: 'Released, returned or rejected today' },
  { view: 'open', label: 'All open', hint: 'Everything with the office now' },
];

export const ASSIGN_VIEW_TITLE: Record<AssignView, string> = Object.fromEntries(ASSIGN_CARDS.map((c) => [c.view, c.label])) as Record<AssignView, string>;

export function isAssignView(value: unknown): value is AssignView {
  return typeof value === 'string' && ASSIGN_CARDS.some((c) => c.view === value);
}

export function isAssignSource(value: unknown): value is AssignSource {
  return value === 'SALES' || value === 'VIP';
}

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
