/**
 * Items 12, 13 and 16: what the Technical Office screens say about a request, kept in one place so the
 * manager dashboard (S1), the dispatch queue (S2), the request page (S3), My work (S6) and the design
 * workbench read the same words, colours and next step for the same request.
 */
import type { InquiryVersionRow } from '../../domain/inquiryVersioning';

export type WorkTone = 'success' | 'warning' | 'error' | 'brand' | 'neutral';

export interface WorkSla {
  status?: 'ON_TRACK' | 'AT_RISK' | 'BREACHED' | 'INACTIVE' | string | null;
  elapsedHours?: number | null;
  remainingHours?: number | null;
  targetHours?: number | null;
}

/** One Technical Office request as the dashboard and My work endpoints return it. */
export interface TechnicalOfficeWorkItem {
  id: string;
  requestNumber: string;
  state: string | null;
  displayStatus?: string | null;
  customerName?: string | null;
  inquiryId?: string | null;
  inquiryNumber?: string | null;
  inquiryVersion?: InquiryVersionRow | null;
  sentByName?: string | null;
  sentAt?: string | Date | null;
  description?: string | null;
  lineNumber?: number | null;
  requestedLengthMeters?: number | null;
  requestedQuantity?: number | null;
  assignedToUserId?: string | null;
  assignedToName?: string | null;
  assignedToRole?: string | null;
  assignedToJobTitle?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  escalatedAt?: string | Date | null;
  escalationResolvedAt?: string | Date | null;
  sla?: WorkSla | null;
  isDelegated?: boolean;
  readOnlyAwaitingApproval?: boolean;
}

/** The states in which the request is with the Technical Office now. */
export const TECHNICAL_OFFICE_OPEN_STATES = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'] as const;

/** The states in which a manager can (re)assign a request (the dispatch queue's rule, unchanged). */
export const TECHNICAL_OFFICE_ASSIGNABLE_STATES = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'RETURNED_TO_TO'] as const;

export function isWithTechnicalOffice(state: string | null | undefined): boolean {
  return (TECHNICAL_OFFICE_OPEN_STATES as readonly string[]).includes(String(state || ''));
}

export function canAssignFromRow(state: string | null | undefined): boolean {
  return (TECHNICAL_OFFICE_ASSIGNABLE_STATES as readonly string[]).includes(String(state || ''));
}

const STATE_LABELS: Record<string, { label: string; tone: WorkTone }> = {
  SUBMITTED_TO_TO: { label: 'Waiting for the Technical Office', tone: 'warning' },
  TO_IN_REVIEW: { label: 'In design', tone: 'brand' },
  CABLE_CREATED: { label: 'Waiting for Tech Lead approval', tone: 'warning' },
  RETURNED_TO_TO: { label: 'Returned from costing', tone: 'error' },
  COSTING_IN_PROGRESS: { label: 'With costing', tone: 'success' },
  COSTING_APPROVAL: { label: 'Costing approval', tone: 'success' },
  SALES_READY: { label: 'Ready for sales', tone: 'success' },
  CUSTOMER_NOTIFIED: { label: 'Customer notified', tone: 'success' },
  CUSTOMER_APPROVED: { label: 'Customer approved', tone: 'success' },
  REJECTED: { label: 'Rejected', tone: 'error' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
};

/** A plain status a manager or engineer reads at a glance (no raw state codes on screen). */
export function technicalOfficeStateLabel(state: string | null | undefined): { label: string; tone: WorkTone } {
  return STATE_LABELS[String(state || '')] || { label: String(state || 'Unknown').replace(/_/g, ' ').toLowerCase(), tone: 'neutral' };
}

const SLA_RANK: Record<string, number> = { BREACHED: 3, AT_RISK: 2, ON_TRACK: 1, INACTIVE: 0 };

/** The SLA state as a short line: "Late by 5h", "6h left", "On track · 20h left". */
export function technicalOfficeSlaLabel(sla: WorkSla | null | undefined, state?: string | null): { label: string; tone: WorkTone } {
  if (state !== undefined && !isWithTechnicalOffice(state)) return { label: 'Left the office', tone: 'neutral' };
  const status = String(sla?.status || 'INACTIVE');
  const target = Number(sla?.targetHours ?? 24) || 24;
  const elapsed = Number(sla?.elapsedHours ?? 0) || 0;
  const remaining = sla?.remainingHours != null ? Number(sla.remainingHours) : target - elapsed;
  if (status === 'BREACHED') return { label: `Late by ${formatHours(Math.max(0, elapsed - target))}`, tone: 'error' };
  if (status === 'AT_RISK') return { label: `Due soon · ${formatHours(Math.max(0, remaining))} left`, tone: 'warning' };
  if (status === 'ON_TRACK') return { label: `On track · ${formatHours(Math.max(0, remaining))} left`, tone: 'success' };
  return { label: 'No deadline running', tone: 'neutral' };
}

function formatHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  if (rounded >= 48) return `${Math.round(rounded / 24)}d`;
  return `${rounded}h`;
}

/** When the stage deadline falls (the 24-hour Technical Office target, counted from the last stage change). */
export function technicalOfficeDeadline(item: Pick<TechnicalOfficeWorkItem, 'updatedAt' | 'sla' | 'state'>): Date | null {
  if (!isWithTechnicalOffice(item.state) || !item.updatedAt) return null;
  const target = Number(item.sla?.targetHours ?? 24) || 24;
  const start = new Date(item.updatedAt);
  if (Number.isNaN(start.getTime())) return null;
  return new Date(start.getTime() + target * 3_600_000);
}

export function formatWorkDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function timeOf(value: string | Date | null | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

export interface TechnicalOfficeInquiryGroup {
  /** The inquiry id, or the request id for a request with no inquiry. */
  key: string;
  inquiryId: string | null;
  inquiryNumber: string | null;
  inquiryVersion: InquiryVersionRow | null;
  customerName: string | null;
  sentByName: string | null;
  /** The latest time a request of this inquiry was sent to the office. */
  sentAt: string | Date | null;
  requests: TechnicalOfficeWorkItem[];
  requestCount: number;
  /** The request whose status and SLA speak for the whole inquiry (the most urgent one). */
  lead: TechnicalOfficeWorkItem;
  /** "Unassigned", one engineer's name, or "2 engineers". */
  assigneeSummary: string;
  unassignedCount: number;
}

/** Most urgent first: late, then due soon, then the rest; ties go to the one waiting longest. */
export function compareByUrgency(a: TechnicalOfficeWorkItem, b: TechnicalOfficeWorkItem): number {
  const openA = isWithTechnicalOffice(a.state) ? 1 : 0;
  const openB = isWithTechnicalOffice(b.state) ? 1 : 0;
  if (openA !== openB) return openB - openA;
  const rank = (SLA_RANK[String(b.sla?.status || 'INACTIVE')] ?? 0) - (SLA_RANK[String(a.sla?.status || 'INACTIVE')] ?? 0);
  if (rank !== 0) return rank;
  return timeOf(a.updatedAt) - timeOf(b.updatedAt);
}

export function assigneeSummary(requests: TechnicalOfficeWorkItem[]): string {
  const names = Array.from(new Set(requests.map((r) => r.assignedToName).filter((n): n is string => Boolean(n))));
  const unassigned = requests.filter((r) => !r.assignedToUserId).length;
  if (names.length === 0) return 'Unassigned';
  const who = names.length === 1 ? names[0] : `${names.length} engineers`;
  return unassigned > 0 ? `${who} · ${unassigned} unassigned` : who;
}

/**
 * Item 12: one row per inquiry, its requests nested under it. Inquiries come newest first (by the
 * latest time one of their requests was sent); inside an inquiry the most urgent request leads.
 */
export function groupWorkByInquiry(
  items: TechnicalOfficeWorkItem[],
  order: 'newest' | 'urgent' = 'newest'
): TechnicalOfficeInquiryGroup[] {
  const byKey = new Map<string, TechnicalOfficeWorkItem[]>();
  for (const item of items) {
    const key = item.inquiryId || item.inquiryNumber || `request:${item.id}`;
    const list = byKey.get(key) || [];
    list.push(item);
    byKey.set(key, list);
  }
  const groups: TechnicalOfficeInquiryGroup[] = [];
  for (const [key, list] of byKey) {
    const requests = [...list].sort(compareByUrgency);
    const lead = requests[0];
    const sentAt = requests.reduce<string | Date | null>(
      (latest, r) => (timeOf(r.sentAt ?? r.createdAt) > timeOf(latest) ? (r.sentAt ?? r.createdAt ?? null) : latest),
      null
    );
    const senders = Array.from(new Set(requests.map((r) => r.sentByName).filter((n): n is string => Boolean(n))));
    groups.push({
      key,
      inquiryId: lead.inquiryId ?? null,
      inquiryNumber: lead.inquiryNumber ?? null,
      inquiryVersion: lead.inquiryVersion ?? null,
      customerName: lead.customerName ?? null,
      sentByName: senders.length <= 1 ? senders[0] ?? null : `${senders[0]} +${senders.length - 1}`,
      sentAt,
      requests,
      requestCount: requests.length,
      lead,
      assigneeSummary: assigneeSummary(requests),
      unassignedCount: requests.filter((r) => !r.assignedToUserId).length,
    });
  }
  if (order === 'urgent') {
    // Item 13: the inquiry whose most urgent request is late comes first; then the newest.
    return groups.sort((a, b) => {
      const rank = (SLA_RANK[String(b.lead.sla?.status || 'INACTIVE')] ?? 0) - (SLA_RANK[String(a.lead.sla?.status || 'INACTIVE')] ?? 0);
      return rank !== 0 ? rank : timeOf(b.sentAt) - timeOf(a.sentAt);
    });
  }
  return groups.sort((a, b) => timeOf(b.sentAt) - timeOf(a.sentAt));
}

/**
 * Item 16: who sees the customer messages tab on the request page — the users allowed to answer the
 * customer, the same rule as the custom cable request drawer (Technical Office manager, administrator).
 */
export function canAnswerCustomerOnRequest(roleCodes: Array<string | null | undefined>): boolean {
  const roles = roleCodes.map((r) => String(r || '').trim().toUpperCase().replace(/[\s-]+/g, '_'));
  return roles.includes('TECHNICAL_OFFICE_MANAGER') || roles.includes('SYSTEM_ADMINISTRATOR');
}

/** Item 12: how many requests the dashboard's "All sent to the office" list returns (newest first). */
export const SECTION_HEAD_ALL_SCOPE_LIMIT = 300;

/** Item 12: what a click on an inquiry row does — open its one request, or show its nested requests. */
export function inquiryRowClickAction(group: Pick<TechnicalOfficeInquiryGroup, 'requestCount'>): 'open-request' | 'toggle-requests' {
  return group.requestCount === 1 ? 'open-request' : 'toggle-requests';
}

/** Item 13: the engineer's next step on a request, shown on its row. */
export function engineerNextAction(item: Pick<TechnicalOfficeWorkItem, 'state'>): { label: string; target: 'design' | 'request' } {
  switch (item.state) {
    case 'SUBMITTED_TO_TO':
      return { label: 'Start the design', target: 'design' };
    case 'TO_IN_REVIEW':
      return { label: 'Continue the design', target: 'design' };
    case 'RETURNED_TO_TO':
      return { label: 'Fix what costing returned', target: 'design' };
    case 'CABLE_CREATED':
      return { label: 'View (waiting for Tech Lead)', target: 'request' };
    default:
      return { label: 'Open request', target: 'request' };
  }
}

/** Item 16: the one primary action on the request page, decided by the request's state and the viewer. */
export type RequestPrimaryAction =
  | { kind: 'assign'; label: string }
  | { kind: 'approve'; label: string }
  | { kind: 'submit_for_approval'; label: string }
  | { kind: 'none'; label: null };

export function requestPrimaryAction(input: {
  state: string | null | undefined;
  holderUserId: string | null | undefined;
  canManage: boolean;
}): RequestPrimaryAction {
  const { state, holderUserId, canManage } = input;
  if (canManage && !holderUserId && canAssignFromRow(state)) return { kind: 'assign', label: 'Assign' };
  if (canManage && state === 'CABLE_CREATED') return { kind: 'approve', label: 'Approve & send to costing' };
  // The submit was offered to anyone on the page while the request is in design (unchanged; the server
  // decides who may do it). It leads for the engineer holding it and for a manager alike.
  if (state === 'TO_IN_REVIEW') return { kind: 'submit_for_approval', label: 'Submit for Tech Lead approval' };
  return { kind: 'none', label: null };
}

/** Item 16: the key facts block — the cable asked for, how much, who sent it and when, and the deadline. */
export function requestKeyFacts(input: {
  description?: string | null;
  lineNumber?: number | null;
  requestedQuantity?: number | null;
  requestedLengthMeters?: number | null;
  sentByName?: string | null;
  sentAt?: string | Date | null;
  deadline?: Date | null;
}): Array<{ label: string; value: string }> {
  const qty = input.requestedQuantity != null ? String(input.requestedQuantity) : null;
  const len = input.requestedLengthMeters != null ? `${input.requestedLengthMeters} m` : null;
  return [
    { label: 'Cable asked for', value: input.description?.trim() || (input.lineNumber != null ? `Line ${input.lineNumber}` : 'Not given') },
    { label: 'Quantity and length', value: [qty ? `Qty ${qty}` : null, len].filter(Boolean).join(' · ') || 'Not given' },
    {
      label: 'Sent by',
      value: `${input.sentByName || 'Not recorded'}${input.sentAt ? ` · ${formatWorkDateTime(input.sentAt)}` : ''}`,
    },
    { label: 'Deadline', value: input.deadline ? formatWorkDateTime(input.deadline) : 'No deadline running' },
  ];
}
