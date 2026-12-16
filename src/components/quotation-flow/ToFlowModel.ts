/**
 * Pure helpers for the Technical Office path boxes and dashboards (no React, no network).
 * Row buttons come from the same rule the server uses (availableFlowActions), so a list row never
 * offers a step the server would refuse for this user; the server still has the final say.
 */
import { HttpError } from '../../api/httpClient';
import { availableFlowActions, flowActorRoles, type FlowActorRoles } from '../../domain/quotationFlow';
import type { CounterTone, FlowAction, FlowListRow, MarketRegion, QuotationPriority } from '../../services/quotationFlowApiService';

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

export function workingDays(n: number): string {
  return `${Number.isInteger(n) ? n : n.toFixed(1)} d`;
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
}

export const EMPTY_FILTER: FlowFilterValue = { region: '', priority: '', search: '' };
