import React from 'react';
import { Paperclip } from 'lucide-react';
import { PageHeader } from '../ui/PageHeader';
import { KeyFacts } from '../ui/KeyFacts';
import type { QuotationFlowDetail, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { FlowCountersPanel, StatusText, toStatusTone } from './FlowBits';
import { TechQuoteStageStrip } from './TechQuotePanels';
import { LateBadge } from './LateBadge';
import { techQuoteFactRows } from './TechQuoteFactRows';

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
  const { facts, rows } = techQuoteFactRows(detail, technical, now);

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
            <LateBadge late={detail.late} lateDepartment={detail.lateDepartment} />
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
