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
export const TechQuotePilotHeader: React.FC<{ page: TechQuotationPage; onOpenBox: () => void; onOpenFiles: () => void; now?: Date; children?: React.ReactNode }> = ({ page, onOpenBox, onOpenFiles, now = new Date(), children }) => {
  const { detail, technical, token, tds, files, attachments } = page;
  const { facts, rows } = techQuoteFactRows(detail, technical, now);
  const engineer = detail.holderName ?? 'Not taken yet';
  const subtle = { color: 'var(--pilot-fg-subtle)' };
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

      {detail.readOnlyBanner && (
        <div data-testid="flow-readonly-banner">
          <ReadOnlyBanner>{detail.readOnlyBanner}</ReadOnlyBanner>
        </div>
      )}

      <Card className="space-y-3">
        <h2 className="text-[14px] font-bold">Where the quotation is</h2>
        <TechQuoteStageStrip stage={detail.stage} toStatus={detail.toStatus} since={detail.stageEnteredAt} wide />
      </Card>

      {children}

      <Card>
        <details open>
          <summary className="cursor-pointer">
            <span className="text-[14px] font-bold">Quotation from Sales</span>
            <span className="block text-[12px]" style={subtle}>
              Who sent it, for whom and when it is needed
            </span>
          </summary>
          <div className="mt-3 space-y-3">
            <section aria-label="Quotation from Sales" data-testid="techquote-key-facts">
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
            </section>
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
            <FlowCountersPanel counters={detail.counters} />
          </div>
        </details>
      </Card>

      <Card className="flex flex-wrap items-center justify-between gap-3">
        <TechQuoteLaggingSwitch page={page} />
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <button type="button" className="pilot-btn pilot-btn--secondary" onClick={onOpenFiles} title="Open the files" data-testid="techquote-attachment-count">
            <Paperclip className="h-3.5 w-3.5" aria-hidden /> {files === null ? '…' : attachments} {attachments === 1 && files !== null ? 'file' : 'files'}
          </button>
          <WorkflowButton inquiryId={detail.inquiryId} />
        </div>
      </Card>
    </div>
  );
};
