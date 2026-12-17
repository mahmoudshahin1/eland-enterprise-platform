import React from 'react';
import { Paperclip } from 'lucide-react';
import { PageHeader } from '../ui/PageHeader';
import { KeyFacts, type KeyFact } from '../ui/KeyFacts';
import type { QuotationFlowDetail, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { FlowCountersPanel, PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { TechQuoteStageStrip } from './TechQuotePanels';
import { techQuoteHeaderFacts } from './TechQuoteHeaderModel';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : null);
const day = (isoDate: string) => new Date(`${isoDate}T12:00:00Z`).toLocaleDateString(undefined, { dateStyle: 'medium' });

/**
 * Item 35: the top of every Sales quotation the Technical Office opens. Who in Sales sent it and when, the
 * customer, destination, needed-by date with the working days left, priority, customer reference, project
 * and version, so the engineer sees the request at a glance before the cables.
 */
export const TechQuoteHeader: React.FC<{
  detail: QuotationFlowDetail;
  technical: TechnicalQuotation;
  /** Attachments on the quotation; null while they load. */
  attachments: number | null;
  onOpenAttachments: () => void;
  onOpenBox: () => void;
  /** More buttons beside the attachments, such as Workflow. */
  extraActions?: React.ReactNode;
  now?: Date;
}> = ({ detail, technical, attachments, onOpenAttachments, onOpenBox, extraActions, now = new Date() }) => {
  const facts = techQuoteHeaderFacts(detail, technical, now);
  const sentAt = when(facts.sent.at);
  const rows: KeyFact[] = [
    {
      label: 'Sent by Sales',
      value: facts.sent.byName ?? '—',
      hint: sentAt ? `on ${sentAt}` : 'Not sent yet',
      testId: 'techquote-fact-sent',
    },
    {
      label: 'Customer',
      value: facts.customer ?? '—',
      hint: facts.contactPerson ? `Contact: ${facts.contactPerson}` : undefined,
      testId: 'techquote-fact-customer',
    },
    { label: 'Destination', value: facts.destination ?? '—', testId: 'techquote-fact-destination' },
    {
      label: 'Needed by',
      value: facts.neededBy ? day(facts.neededBy.date) : 'No date given',
      hint: facts.neededBy?.hint,
      tone: facts.neededBy?.tone,
      testId: 'techquote-fact-needed-by',
    },
    { label: 'Priority', value: <PriorityBadge priority={facts.priority} />, testId: 'techquote-fact-priority' },
    { label: 'Customer reference', value: facts.customerReference ?? '—', testId: 'techquote-fact-reference' },
    { label: 'Project', value: facts.project ?? '—', testId: 'techquote-fact-project' },
    { label: 'Version', value: facts.version, testId: 'techquote-fact-version' },
    { label: 'Cables', value: String(facts.cables), testId: 'techquote-fact-cables' },
    { label: 'Engineer', value: facts.engineer ?? 'Not taken yet', testId: 'techquote-fact-engineer' },
    { label: 'Where now', value: facts.whereNow, testId: 'techquote-fact-where' },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Technical Office', onClick: onOpenBox }, { label: detail.inquiryNumber }]}
        title={
          <span>
            {detail.inquiryNumber} <span className="text-slate-500">· V{detail.versionNo}</span>
          </span>
        }
        description={[facts.customer, facts.project].filter(Boolean).join(' · ') || undefined}
        actions={
          <>
            <button
              type="button"
              className="inline-flex items-center gap-1 border border-[#ccdcec] px-2 py-0.5 text-[12px] text-[#002f60] hover:border-[#0050a2]"
              onClick={onOpenAttachments}
              title="Open the attachments"
              data-testid="techquote-attachment-count"
            >
              <Paperclip className="h-3.5 w-3.5" /> {attachments === null ? '…' : attachments} {attachments === 1 ? 'attachment' : 'attachments'}
            </button>
            {extraActions}
            <StatusText label={detail.whereNow} tone={toStatusTone(detail.toStatus)} />
          </>
        }
      />

      <div className="eq-card space-y-3 p-4" data-testid="techquote-header">
        <TechQuoteStageStrip stage={detail.stage} toStatus={detail.toStatus} />
        <KeyFacts facts={rows} label="Quotation from Sales" testId="techquote-key-facts" />
        {facts.salesNotes && (
          <div className="border-l-4 border-[#0050a2] bg-[#f2f6fb] px-3 py-2 text-[13px] text-slate-700" data-testid="techquote-sales-notes">
            <span className="font-semibold">Notes from Sales: </span>
            <span className="whitespace-pre-line">{facts.salesNotes}</span>
          </div>
        )}
        {detail.lastComment && (
          <div className="border-l-4 border-[#f05335] bg-slate-50 px-3 py-2 text-[13px] text-slate-700">
            <span className="font-semibold">Last comment: </span>
            {detail.lastComment}
          </div>
        )}
        <FlowCountersPanel counters={detail.counters} />
      </div>
    </>
  );
};
