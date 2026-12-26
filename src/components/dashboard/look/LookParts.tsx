/** The frame and the small pieces the four new dashboards share (R13-15). Looks live in pilot-tokens.css under .dash-look. */
import React from 'react';
import { RefreshCw } from 'lucide-react';
import { formatElapsed, workingDaysOfLimit } from '../../../domain/elapsedFormat';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import { LateBadge } from '../../quotation-flow/LateBadge';
import { agoText } from '../../quotation-flow/ToFlowModel';
import { ErrorState } from '../../ui/ErrorState';
import { PilotProvider } from '../../ui/pilot';
import { NeedsAttentionStrip, type AttentionChip } from '../DashboardShell';

export const LookPage: React.FC<{
  /** Left out where the page above already names the dashboard (the Sales home). */
  title?: string;
  note?: string;
  testId: string;
  generatedAt?: string | null;
  nowMs: number;
  loading: boolean;
  /** Every read that failed, in words. */
  errors: Array<string | null | undefined>;
  onRefresh: () => void;
  refreshTestId?: string;
  attention?: AttentionChip[] | null;
  actions?: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, note, testId, generatedAt, nowMs, loading, errors, onRefresh, refreshTestId, attention, actions, children }) => {
  const failed = [...new Set(errors.filter((e): e is string => Boolean(e)))];
  return (
    <PilotProvider enabled>
      <div className="dash-look space-y-4 pt-4" data-testid={testId}>
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div>
            {title && <h2 className="text-[18px] font-bold">{title}</h2>}
            <p className="dl-quiet" aria-live="polite">
              {generatedAt ? `Updated ${agoText(generatedAt, nowMs)}` : loading ? 'Loading…' : 'Not loaded yet'}
              {note ? ` · ${note}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            <button type="button" className="dl-btn" onClick={onRefresh} disabled={loading} data-testid={refreshTestId}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> Refresh
            </button>
          </div>
        </header>
        {failed.map((e) => (
          <ErrorState key={e} title="Part of the dashboard could not be loaded" message={e} next="Press Refresh to try again." />
        ))}
        {attention && <NeedsAttentionStrip items={attention} />}
        {children}
      </div>
    </PilotProvider>
  );
};

export const LookPanel: React.FC<{ title: string; hint?: string; testId?: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, hint, testId, actions, children }) => (
  <section className="dl-panel p-4" aria-label={title} data-testid={testId}>
    <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="dl-title">{title}</h3>
      {actions ?? (hint && <span className="dl-quiet">{hint}</span>)}
    </div>
    {children}
  </section>
);

/** What is used less often: in a fold, and still on the page. `startOpen`: the fold opens with the page. */
export const MoreOnThisPage: React.FC<{ title?: string; startOpen?: boolean; children: React.ReactNode }> = ({ title = 'More on this page', startOpen = false, children }) => (
  <details className="dl-panel dl-more" data-testid="more-on-this-page" open={startOpen || undefined}>
    <summary>{title}</summary>
    <div className="space-y-4 p-4">{children}</div>
  </details>
);

/** "1 d 6 h" since it came, and beside it the working days the Late rule counts. */
export const WorkAge: React.FC<{ row: Pick<DashboardWorkRow, 'ageMs' | 'workingDays' | 'dueWorkingDays'> }> = ({ row }) => (
  <span className="dl-age shrink-0 whitespace-nowrap text-right">
    <span className="block font-semibold tabular-nums">{formatElapsed(row.ageMs)}</span>
    <span className="dl-quiet block tabular-nums">{workingDaysOfLimit(row.workingDays, row.dueWorkingDays)}</span>
  </span>
);

/** One quotation: its number opens it, then who it is for; under them its status, who has it and how long it has been here. */
export const WorkRowLine: React.FC<{ row: DashboardWorkRow; onOpen: (inquiryId: string) => void; showHolder?: boolean; children?: React.ReactNode }> = ({ row, onOpen, showHolder = true, children }) => (
  <li className={`dl-row flex items-center gap-3 ${children ? 'dl-row-stack' : ''} ${row.late ? 'dl-row-late' : ''}`} data-testid="work-row">
    <div className="min-w-0 flex-1">
      <p className="flex gap-2">
        <button type="button" className="dl-link shrink-0" onClick={() => onOpen(row.inquiryId)}>
          {row.number} V{row.versionNo}
        </button>
        <span className="truncate" title={row.customerName}>{row.customerName}</span>
      </p>
      <p className="dl-quiet">
        {row.statusLabel}
        {showHolder ? ` · ${row.holderName ?? 'Nobody yet'}` : ''}
        {row.urgent ? ' · Urgent' : ''}
        <LateBadge late={row.late} lateDepartment="TECHNICAL_OFFICE" />
      </p>
    </div>
    <WorkAge row={row} />
    {children}
  </li>
);
