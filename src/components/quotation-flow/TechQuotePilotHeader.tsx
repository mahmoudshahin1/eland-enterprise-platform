import React from 'react';
import { AlertTriangle, ChevronRight, Clock, LayoutGrid, Paperclip } from 'lucide-react';
import { Card } from '../ui/pilot/Card';
import { StatusPill } from '../ui/pilot/StatusPill';
import { TechnicalOfficeCounter } from './FlowBits';
import { workingDays } from './ToFlowModel';
import { TechQuoteActionBar } from './TechQuoteActionBar';
import { techQuoteFactRows } from './TechQuoteFactRows';
import { TechQuoteStageStrip } from './TechQuotePanels';
import { WorkflowButton } from './WorkflowButton';
import { LateBadge } from './LateBadge';
import { Badge } from '../ui/Badge';
import { TechQuoteLaggingSwitch } from './TechQuoteLaggingSwitch';
import { classificationLabel, pilotStatusTone, timeInStageText } from './techQuotePilotModel';
import type { TechQuotationPage } from './useTechQuotationPage';

const HINT_TONE = { normal: 'var(--pilot-fg-subtle)', attention: 'var(--pilot-warning)', late: 'var(--pilot-critical)' } as const;

/**
 * R13-11: the top of the pilot Technical Office quotation screen. Quotation number and version, customer and project;
 * the classification (Local / Export Europe / Export Africa), the status pill, the engineer and the time in this stage;
 * the owner banner when the quotation is read-only for this user; the one action bar at the top right; and the same
 * facts the classic header lists (who in Sales sent it, destination, needed by, priority...). The classic header's
 * buttons are all here: back to the Technical Office box, the attachment count, and Workflow.
 */
export const TechQuotePilotHeader: React.FC<{ page: TechQuotationPage; onOpenBox: () => void; onOpenFiles: () => void; now?: Date; children?: React.ReactNode; below?: React.ReactNode }> = ({ page, onOpenBox, onOpenFiles, now = new Date(), children, below }) => {
  const { detail, technical, token, tds, files, attachments } = page;
  const { facts, rows } = techQuoteFactRows(detail, technical, now);
  const engineer = detail.holderName ?? detail.engineerName ?? 'Not taken yet';
  const subtle = { color: 'var(--pilot-fg-subtle)' };
  // While it is being worked on the page reads top down; in the box, on hold, away or closed the design puts what Sales
  // sent and the days beside the cables, and leaves the route out.
  const side = detail.toStatus !== 'IN_PROGRESS' || !detail.isCurrent;
  const holdEvent = detail.toStatus === 'ON_HOLD' ? [...(detail.events ?? [])].reverse().find((e) => e.action === 'hold') : undefined;
  const holdComment = holdEvent?.comment ?? detail.lastComment;

  const holdNote = detail.toStatus === 'ON_HOLD' && (
    <div className="flex items-start gap-3 rounded-panel bg-warning-50 px-5 py-4 text-[13px] text-warning-700" role="note">
      <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
      <div>
        <p className="font-bold">On hold</p>
        {holdComment && <p>Hold: {holdComment}</p>}
        <p>The Technical Office counter is paused. Resume starts it again; Release opens after Resume.</p>
      </div>
    </div>
  );

  const banner = detail.readOnlyBanner && (
    <div data-testid="flow-readonly-banner">
      <div className="flex items-start gap-3 rounded-panel bg-warning-50 px-5 py-4 text-[13px] font-bold text-warning-700" role="status">
        <AlertTriangle className="mt-0.5 h-4 w-4 flex-none" aria-hidden />
        <span>{detail.readOnlyBanner}</span>
      </div>
    </div>
  );

  const lagging = (
    <Card className="space-y-3">
      {page.technical.lagging && (
        <div className="[&>p]:pl-12 [&_[data-testid=techquote-lagging-quotation-box]_label]:gap-3 [&_[data-testid=techquote-lagging-quotation-box]_label]:text-[14px] [&_[data-testid=techquote-lagging-quotation-box]_label]:text-ink [&_input]:relative [&_input]:h-5 [&_input]:w-9 [&_input]:cursor-pointer [&_input]:appearance-none [&_input]:rounded-full [&_input]:bg-line [&_input]:before:absolute [&_input]:before:left-0.5 [&_input]:before:top-0.5 [&_input]:before:h-4 [&_input]:before:w-4 [&_input]:before:rounded-full [&_input]:before:bg-white [&_input]:before:shadow [&_input:checked]:bg-brand-500 [&_input:checked]:before:translate-x-4">
          <TechQuoteLaggingSwitch page={page} />
          <p className="text-[12px] text-muted">For the whole quotation, drums only. A cable or a drum can differ below it. The engineer who holds the quotation or a Technical Office manager changes it.</p>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
        <button type="button" className="pilot-btn pilot-btn--secondary" onClick={onOpenFiles} title="Open the files" data-testid="techquote-attachment-count">
          <Paperclip className="h-3.5 w-3.5" aria-hidden /> {files === null ? '…' : attachments} {attachments === 1 && files !== null ? 'file' : 'files'}
        </button>
        <WorkflowButton inquiryId={detail.inquiryId} />
      </div>
    </Card>
  );

  const notes = (
    <>
      {facts.salesNotes && (
        <div className="text-[13px]" data-testid="techquote-sales-notes">
          <span className="font-semibold">Notes from Sales: </span>
          <span className="whitespace-pre-line">{facts.salesNotes}</span>
        </div>
      )}
      {detail.lastComment && (
        <div className="text-[13px]">
          <span className="font-semibold">Last comment: </span>
          {detail.lastComment}
        </div>
      )}
    </>
  );

  const hold = detail.counters.holdWorkingDays;
  const round = detail.toStatus === 'ON_HOLD' || detail.toStatus === 'AT_PROCUREMENT' ? 'Paused' : detail.counters.technicalOfficeTone === 'LATE' ? 'Late' : 'On time';
  const kv = 'flex items-start justify-between gap-4';
  const aside = (
    <aside className="min-w-0 space-y-4">
      <Card>
        <section aria-label="Quotation from Sales" data-testid="techquote-key-facts" className="space-y-3">
          <h2 className="text-[14px] font-bold">Quotation from Sales</h2>
          <dl className="space-y-2.5 text-[13px]">
            {rows.map((fact) => (
              <div key={fact.label} className={kv} data-testid={fact.testId}>
                <dt style={subtle}>{fact.label}</dt>
                <dd className="min-w-0 break-words text-right font-semibold text-ink">
                  {fact.value}
                  {fact.hint && (
                    <span className="block text-[12px] font-normal" style={{ color: HINT_TONE[fact.tone ?? 'normal'] }}>
                      {fact.hint}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {notes}
        </section>
      </Card>
      {/* The Technical Office sees its own days only. */}
      <Card>
        <dl className="space-y-2.5 text-[13px]" data-testid="flow-counters">
          <div className={kv}>
            <dt style={subtle}>Technical Office round</dt>
            <dd className="font-semibold tabular-nums text-ink">
              {detail.counters.technicalOfficeWorkingDays.toFixed(1)} d / {detail.counters.technicalOfficeDueDays} · {round}
            </dd>
          </div>
          <div className={kv}>
            <dt style={subtle}>Technical Office</dt>
            <dd className="font-semibold tabular-nums text-ink">{workingDays(detail.counters.departmentWorkingDays.TECHNICAL_OFFICE)}</dd>
          </div>
          {hold > 0 && (
            <div className={kv}>
              <dt style={subtle}>On hold</dt>
              <dd className="font-semibold tabular-nums text-ink">{workingDays(hold)}</dd>
            </div>
          )}
        </dl>
      </Card>
    </aside>
  );

  return (
    <div className="space-y-4" data-testid="techquote-header">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="text-[13px]" style={subtle}>
            <button type="button" className="font-semibold pilot-accent-text" onClick={onOpenBox} data-testid="techquote-pilot-back">
              ← Technical Office
            </button>{' '}
            / {detail.inquiryNumber}
          </p>
          <h1 className="text-[24px] font-bold leading-tight" data-testid="techquote-pilot-title">
            {detail.inquiryNumber} <span style={subtle}>· V{detail.versionNo}</span>
          </h1>
          <p className="text-[13px]" style={subtle}>
            <span data-testid="techquote-pilot-customer">{[facts.customer, facts.project].filter(Boolean).join(' · ') || 'No customer yet'}</span>
            {' · '}Engineer <strong data-testid="techquote-pilot-engineer">{engineer}</strong>
            {' · '}In this stage <strong data-testid="techquote-pilot-time-in-stage">{timeInStageText(detail.stageEnteredAt, now)}</strong>
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <StatusPill tone="info">
              <LayoutGrid className="mr-1 inline h-3 w-3" aria-hidden />
              <span data-testid="techquote-pilot-classification">{classificationLabel(detail)}</span>
            </StatusPill>
            <StatusPill tone={pilotStatusTone(detail.toStatus)}>
              <span data-testid="techquote-pilot-status">{detail.toStatusLabel}</span>
            </StatusPill>
            {detail.priority === 'URGENT' && (
              <Badge tone="approved">
                <Clock className="h-3 w-3" aria-hidden /> Urgent
              </Badge>
            )}
            {detail.late && (
              <StatusPill tone="critical">
                <LateBadge late lateDepartment={detail.lateDepartment} bare />
              </StatusPill>
            )}
          </div>
        </div>
        <TechQuoteActionBar
          token={token}
          detail={detail}
          tds={tds}
          cablesAwaitingApproval={page.cablesAwaitingApproval}
          urgentApproved={page.urgentApproved}
          onChanged={page.onDecision}
          confirmDiscard={page.confirmDiscard}
        />
      </div>

      {side ? (
        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_384px]">
          <div className="min-w-0 space-y-4">
            {banner}
            {children}
            {holdNote}
            {lagging}
            {below}
          </div>
          {aside}
        </div>
      ) : (
        <>
      {banner}

      <Card className="space-y-3">
        <h2 className="text-[14px] font-bold">Where the quotation is</h2>
        <TechQuoteStageStrip stage={detail.stage} toStatus={detail.toStatus} since={detail.stageEnteredAt} sent={facts.sent.at} wide />
        <p className="text-[13px] text-ink">
          Technical Office {detail.counters.technicalOfficeWorkingDays.toFixed(1)} of {detail.counters.technicalOfficeDueDays} working days.
        </p>
      </Card>

      {children}

      <Card>
        <details open className="group">
          <summary className="flex cursor-pointer list-none items-start gap-2 [&::-webkit-details-marker]:hidden">
            <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-brand-500 group-open:rotate-90" aria-hidden />
            <span>
              <span className="block text-[14px] font-bold">Quotation from Sales</span>
              <span className="block text-[12px]" style={subtle}>
                Who sent it, for whom and when it is needed
              </span>
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            <section aria-label="Quotation from Sales" data-testid="techquote-key-facts" className="space-y-3 rounded-field border border-line p-4">
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-6">
                {rows.map((fact) => (
                  <div key={fact.label} className="min-w-0" data-testid={fact.testId}>
                    <dt className="text-[12px] font-semibold" style={subtle}>
                      {fact.label}
                    </dt>
                    <dd className="mt-0.5 break-words text-[14px] font-semibold">{fact.value}</dd>
                    {fact.hint && (
                      <dd className="text-[12px]" style={{ color: HINT_TONE[fact.tone ?? 'normal'] }}>
                        {fact.hint}
                      </dd>
                    )}
                  </div>
                ))}
              </dl>
            {notes}
            </section>
            {/* The Technical Office sees its own days only. */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2" data-testid="flow-counters">
              <div className="flex items-center gap-3 rounded-field border border-line px-3.5 py-2.5">
                <span className="grid h-8 w-8 place-items-center rounded-field bg-tint text-brand-500"><Clock className="h-4 w-4" aria-hidden /></span>
                <div>
                  <div className="text-[12px] text-muted">Technical Office round</div>
                  <TechnicalOfficeCounter counters={detail.counters} />
                </div>
              </div>
              <div className="rounded-field border border-line px-3.5 py-2.5">
                <div className="text-[12px] text-muted">Technical Office</div>
                <div className="font-semibold tabular-nums text-ink">{workingDays(detail.counters.departmentWorkingDays.TECHNICAL_OFFICE)}</div>
              </div>
            </div>
          </div>
        </details>
      </Card>

      {lagging}
      {below}
        </>
      )}
    </div>
  );
};
