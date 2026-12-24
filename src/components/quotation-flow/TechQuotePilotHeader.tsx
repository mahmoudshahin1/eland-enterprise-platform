import React from 'react';
import { Paperclip } from 'lucide-react';
import { Card } from '../ui/pilot/Card';
import { ReadOnlyBanner } from '../ui/pilot/ReadOnlyBanner';
import { StatusPill } from '../ui/pilot/StatusPill';
import { FlowCountersPanel } from './FlowBits';
import { TechQuoteActionBar } from './TechQuoteActionBar';
import { techQuoteFactRows } from './TechQuoteFactRows';
import { TechQuoteStageStrip } from './TechQuotePanels';
import { WorkflowButton } from './WorkflowButton';
import { LateBadge } from './LateBadge';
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
export const TechQuotePilotHeader: React.FC<{ page: TechQuotationPage; onOpenBox: () => void; onOpenFiles: () => void; now?: Date }> = ({ page, onOpenBox, onOpenFiles, now = new Date() }) => {
  const { detail, technical, token, tds, files, attachments } = page;
  const { facts, rows } = techQuoteFactRows(detail, technical, now);
  const engineer = detail.holderName ?? 'Not taken yet';
  return (
    <Card className="space-y-4" data-testid="techquote-header">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <button type="button" className="text-[12px] font-semibold underline pilot-accent-text" onClick={onOpenBox} data-testid="techquote-pilot-back">
            ← Technical Office
          </button>
          <h1 className="text-[22px] font-bold leading-tight" data-testid="techquote-pilot-title">
            {detail.inquiryNumber} <span style={{ color: 'var(--pilot-fg-subtle)' }}>· V{detail.versionNo}</span>
          </h1>
          <p className="text-[13px]" style={{ color: 'var(--pilot-fg-subtle)' }} data-testid="techquote-pilot-customer">
            {[facts.customer, facts.project].filter(Boolean).join(' · ') || 'No customer yet'}
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <StatusPill tone="info">
              <span data-testid="techquote-pilot-classification">{classificationLabel(detail)}</span>
            </StatusPill>
            <StatusPill tone={pilotStatusTone(detail.toStatus)}>
              <span data-testid="techquote-pilot-status">{detail.toStatusLabel}</span>
            </StatusPill>
            {detail.late && (
              <StatusPill tone="critical">
                <LateBadge late lateDepartment={detail.lateDepartment} bare />
              </StatusPill>
            )}
            <span className="text-[12px]" style={{ color: 'var(--pilot-fg-subtle)' }}>
              Engineer <strong data-testid="techquote-pilot-engineer">{engineer}</strong>
            </span>
            <span className="text-[12px]" style={{ color: 'var(--pilot-fg-subtle)' }}>
              In this stage <strong data-testid="techquote-pilot-time-in-stage">{timeInStageText(detail.stageEnteredAt, now)}</strong>
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <TechQuoteActionBar
            token={token}
            detail={detail}
            tds={tds}
            cablesAwaitingApproval={page.cablesAwaitingApproval}
            urgentApproved={page.urgentApproved}
            onChanged={page.onDecision}
            confirmDiscard={page.confirmDiscard}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="button" className="pilot-btn pilot-btn--secondary" onClick={onOpenFiles} title="Open the files" data-testid="techquote-attachment-count">
              <Paperclip className="h-3.5 w-3.5" aria-hidden /> {files === null ? '…' : attachments} {attachments === 1 && files !== null ? 'file' : 'files'}
            </button>
            <TechQuoteLaggingSwitch page={page} />
            <WorkflowButton inquiryId={detail.inquiryId} />
          </div>
        </div>
      </div>

      {detail.readOnlyBanner && (
        <div data-testid="flow-readonly-banner">
          <ReadOnlyBanner>{detail.readOnlyBanner}</ReadOnlyBanner>
        </div>
      )}

      <TechQuoteStageStrip stage={detail.stage} toStatus={detail.toStatus} />
      <section aria-label="Quotation from Sales" data-testid="techquote-key-facts">
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
          {rows.map((fact) => (
            <div key={fact.label} className="min-w-0" data-testid={fact.testId}>
              <dt className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pilot-fg-subtle)' }}>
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
      </section>
      {facts.salesNotes && (
        <div className="pilot-card pilot-card--solid px-3 py-2 text-[13px]" data-testid="techquote-sales-notes">
          <span className="font-semibold">Notes from Sales: </span>
          <span className="whitespace-pre-line">{facts.salesNotes}</span>
        </div>
      )}
      {detail.lastComment && (
        <div className="pilot-card px-3 py-2 text-[13px]">
          <span className="font-semibold">Last comment: </span>
          {detail.lastComment}
        </div>
      )}
      <FlowCountersPanel counters={detail.counters} />
    </Card>
  );
};
