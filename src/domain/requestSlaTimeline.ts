/** Elapsed-time summary for one custom cable request (pure; calendar time, null when a stamp is missing). */

export interface RequestTimelineStamps {
  openedAt: Date | string;
  assignedAt?: Date | string | null;
  submittedForApprovalAt?: Date | string | null;
  approvedAt?: Date | string | null;
  /** When the cable was sent back to the engineer after submission (ends the "waiting for Tech Lead" window). */
  returnedAt?: Date | string | null;
}

export interface RequestSlaTimeline {
  totalMs: number | null;
  withEngineerMs: number | null;
  waitingForLeadMs: number | null;
}

const toMs = (value: Date | string | null | undefined): number | null => {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};

const span = (from: number | null, to: number | null): number | null =>
  from == null || to == null ? null : Math.max(0, to - from);

export function computeRequestSlaTimeline(stamps: RequestTimelineStamps, now: Date = new Date()): RequestSlaTimeline {
  const nowMs = now.getTime();
  const opened = toMs(stamps.openedAt);
  const assigned = toMs(stamps.assignedAt);
  const submitted = toMs(stamps.submittedForApprovalAt);
  const approved = toMs(stamps.approvedAt);
  const returned = toMs(stamps.returnedAt);
  // The lead's wait ends at approval, or at a return to the engineer made after the submission.
  const returnedAfterSubmit = submitted != null && returned != null && returned >= submitted ? returned : null;
  const leadEnd = approved ?? returnedAfterSubmit ?? nowMs;
  return {
    totalMs: span(opened, approved ?? nowMs),
    withEngineerMs: span(assigned, submitted ?? nowMs),
    waitingForLeadMs: span(submitted, leadEnd),
  };
}

/** `1d 4h 20m`; `—` when unknown; `<1m` under a minute. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return '<1m';
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  return [d ? `${d}d` : '', h ? `${h}h` : '', m ? `${m}m` : ''].filter(Boolean).join(' ');
}

export interface TimelineEvent {
  createdAt: Date | string;
  /** `TechnicalOfficeRequestEvent.metadata`; older rows have none. */
  metadata?: unknown;
}

const actionOf = (event: TimelineEvent): string | null => {
  const meta = event.metadata;
  if (meta && typeof meta === 'object' && 'action' in meta && typeof (meta as { action: unknown }).action === 'string') {
    return (meta as { action: string }).action;
  }
  return null;
};

/** Derives the milestone stamps from the request's event log (events must be oldest first). */
export function stampsFromEvents(
  events: readonly TimelineEvent[],
  base: { openedAt: Date | string; approvedAt?: Date | string | null }
): RequestTimelineStamps {
  const lastAt = (actions: readonly string[]): Date | string | null => {
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const action = actionOf(events[i]);
      if (action && actions.includes(action)) return events[i].createdAt;
    }
    return null;
  };
  return {
    openedAt: base.openedAt,
    assignedAt: lastAt(['assign', 'take']),
    submittedForApprovalAt: lastAt(['mark_cable_created']),
    returnedAt: lastAt(['return_to_engineer']),
    approvedAt: base.approvedAt ?? null,
  };
}
