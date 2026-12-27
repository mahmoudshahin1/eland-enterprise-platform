/** The frame and the small pieces the four new dashboards share (R13-15). Looks live in pilot-tokens.css under .dash-look. */
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { formatElapsed, workingDaysOfLimit } from '../../../domain/elapsedFormat';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import { LateBadge } from '../../quotation-flow/LateBadge';
import { agoText } from '../../quotation-flow/ToFlowModel';
import { ErrorState } from '../../ui/ErrorState';
import { PilotProvider } from '../../ui/pilot';

/** The home page reads the "New design" switch through here: the pilot kit is imported by the new looks only. */
export { useUiPilotR13 } from '../../ui/pilot';
import { NavIcon } from '../../layout/navIcons';
import { NeedsAttentionStrip, type AttentionChip } from '../DashboardShell';

/**
 * What the home page puts on the head of a dashboard: its title, its one line, and its own buttons. Null away from home.
 */
export const HomeHead = React.createContext<{ title?: string; line?: string; buttons?: React.ReactNode } | null>(null);

export const LookPage: React.FC<{
  /** Left out where the home page names the dashboard. */
  title?: string;
  note?: string;
  testId: string;
  titleTestId?: string;
  /** The way here, above the title. */
  crumbs?: React.ReactNode;
  generatedAt?: string | null;
  nowMs: number;
  loading: boolean;
  /** Every read that failed, in words. */
  errors: Array<string | null | undefined>;
  onRefresh: () => void;
  refreshTestId?: string;
  attention?: AttentionChip[] | null;
  actions?: React.ReactNode;
  /** The manager's head, as drawn: "Updated", a round refresh, the actions, then the home button. */
  managerHead?: boolean;
  children: React.ReactNode;
}> = ({ title, note, testId, titleTestId, crumbs, generatedAt, nowMs, loading, errors, onRefresh, refreshTestId, attention, actions, managerHead, children }) => {
  const home = React.useContext(HomeHead);
  const failed = [...new Set(errors.filter((e): e is string => Boolean(e)))];
  const updated = generatedAt ? `Updated ${agoText(generatedAt, nowMs)}` : loading ? 'Loading…' : 'Not loaded yet';
  const heading = home?.title ?? title;
  const line = managerHead ? [home?.line, note && `${note}.`].filter(Boolean).join(' ') : [note, updated, home?.line].filter(Boolean).join(note ? '. ' : ' · ');
  return (
    <PilotProvider enabled>
      <div className="dash-look space-y-5" data-testid={testId}>
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            {crumbs && <nav className="eq-crumbs" aria-label="Where you are">{crumbs}</nav>}
            {heading && (home ? <h1 className="eq-dash-title" data-testid={titleTestId}>{heading}</h1> : <h2 className="eq-dash-title" data-testid={titleTestId}>{heading}</h2>)}
            <p className="eq-dash-sub" aria-live="polite">{line}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 max-sm:w-full">
            {managerHead ? (
              <>
                <span className="text-[15px] text-muted">{updated}</span>
                <button type="button" className="eq-dash-icon" onClick={onRefresh} disabled={loading} data-testid={refreshTestId} aria-label="Refresh" title="Refresh">
                  <NavIcon name="refresh" className={`h-[18px] w-[18px] ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
                </button>
                {actions}
                {home?.buttons}
              </>
            ) : (
              <>
                {actions}
                {home?.buttons}
                <button type="button" className="eq-btn2" onClick={onRefresh} disabled={loading} data-testid={refreshTestId}>
                  <NavIcon name="refresh" className={`h-[18px] w-[18px] ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} /> Refresh
                </button>
              </>
            )}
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

export const LookPanel: React.FC<{ title: string; hint?: string; sub?: string; testId?: string; actions?: React.ReactNode; children: React.ReactNode }> = ({ title, hint, sub, testId, actions, children }) => (
  <section className="dl-panel p-5" aria-label={title} data-testid={testId}>
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
      <div>
        <h3 className="dl-title">{title}</h3>
        {sub && <p className="text-[15px] text-muted">{sub}</p>}
      </div>
      {actions ?? (hint && <span className="dl-quiet">{hint}</span>)}
    </div>
    {children}
  </section>
);

/** What is used less often: in a fold, and still on the page. `startOpen`: the fold opens with the page. */
export const MoreOnThisPage: React.FC<{ title?: string; sub?: string; startOpen?: boolean; children: React.ReactNode }> = ({ title = 'More on this page', sub, startOpen = false, children }) => (
  <details className="dl-panel dl-more group" data-testid="more-on-this-page" open={startOpen || undefined}>
    {sub ? (
      <summary className="flex list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="h-[18px] w-[18px] flex-none transition-transform group-open:rotate-90 motion-reduce:transition-none" />
        <span>
          <span className="block">{title}</span>
          <span className="block text-[13px] font-normal text-muted">{sub}</span>
        </span>
      </summary>
    ) : (
      <summary>{title}</summary>
    )}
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

/** The new looks' scope, for a part of them shown on another page. */
export const LookScope: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <PilotProvider enabled>
    <div className="dash-look">{children}</div>
  </PilotProvider>
);
