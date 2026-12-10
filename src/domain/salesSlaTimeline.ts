/** End-to-end timeline of an inquiry from the customer's request to the Sales outcome (pure; "—" when a stamp is missing). */

import { formatDuration } from './requestSlaTimeline';

type Stamp = Date | string | null | undefined;

export interface SalesTimelineInput {
  openedAt: Stamp;
  engineerName: string | null;
  /** When the engineer took the request. */
  engineerAssignedAt: Stamp;
  /** Tech Lead approval of the cable(s). */
  technicalApprovedAt: Stamp;
  technicalApprovedBy: string | null;
  /** Set when the VIP process costed the request automatically. */
  autoCostedAt: Stamp;
  salesReceivedAt: Stamp;
  salesAssignedAt: Stamp;
  salesAssigneeName: string | null;
  quotedAt: Stamp;
  salesClosedAt: Stamp;
  salesOutcome: string | null;
  now?: Date;
}

export interface SalesTimelineStep {
  key: string;
  label: string;
  at: string | null;
  /** Elapsed time spent in this step, formatted; "—" when unknown. */
  duration: string;
  detail: string | null;
}

export interface SalesTimeline {
  steps: SalesTimelineStep[];
  totalMs: number | null;
  total: string;
}

const ms = (value: Stamp): number | null => {
  if (value == null) return null;
  const t = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(t) ? t : null;
};
const iso = (value: Stamp): string | null => {
  const t = ms(value);
  return t == null ? null : new Date(t).toISOString();
};
const span = (from: Stamp, to: Stamp): number | null => {
  const a = ms(from);
  const b = ms(to);
  return a == null || b == null ? null : Math.max(0, b - a);
};

export function buildSalesTimeline(input: SalesTimelineInput): SalesTimeline {
  const now = input.now ?? new Date();
  const endOfSales = input.salesClosedAt ?? now;
  const step = (key: string, label: string, at: Stamp, durationMs: number | null, detail: string | null = null): SalesTimelineStep => ({
    key,
    label,
    at: iso(at),
    duration: formatDuration(durationMs),
    detail,
  });
  const steps: SalesTimelineStep[] = [
    step('opened', 'Inquiry opened', input.openedAt, null),
    step(
      'technical',
      'Technical Office',
      input.engineerAssignedAt,
      span(input.engineerAssignedAt, input.technicalApprovedAt),
      input.engineerName ? `Engineer: ${input.engineerName}` : null
    ),
    step('approved', 'Tech Lead approved', input.technicalApprovedAt, null, input.technicalApprovedBy ? `By ${input.technicalApprovedBy}` : null),
    input.autoCostedAt
      ? step('costing', 'Auto-costed (VIP)', input.autoCostedAt, span(input.technicalApprovedAt, input.autoCostedAt), 'Costed automatically after approval')
      : step('costing', 'Costing', input.salesReceivedAt, span(input.technicalApprovedAt, input.salesReceivedAt)),
    step('received', 'Received by Sales', input.salesReceivedAt, span(input.salesReceivedAt, input.salesAssignedAt ?? input.salesClosedAt), 'Time before assignment'),
    step(
      'assigned',
      'Assigned in Sales',
      input.salesAssignedAt,
      span(input.salesAssignedAt, input.quotedAt ?? endOfSales),
      input.salesAssigneeName ? `Sales: ${input.salesAssigneeName}` : null
    ),
    step('quoted', 'Quotation issued', input.quotedAt, span(input.quotedAt, endOfSales)),
    step('closed', input.salesOutcome ? `Closed (${String(input.salesOutcome).toLowerCase()})` : 'Closed', input.salesClosedAt, null),
  ];
  const totalMs = span(input.openedAt, input.salesClosedAt ?? now);
  return { steps, totalMs, total: formatDuration(totalMs) };
}
