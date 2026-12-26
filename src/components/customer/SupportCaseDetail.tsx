import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Download, FileCheck, MessageSquare, Send } from 'lucide-react';
import { quotationRef } from '../../domain/documentNumbers';
import { customerInquiryDetailPath, customerPathForTab } from '../../app/shellRoutes';
import type { CustomerServiceCaseDto } from '../../services/customerServiceApiService';
import { Button, Card, KeyFacts, Textarea, type KeyFact } from '../ui';
import { caseStatusLabel, formatSupportDate } from './supportCenterPresentation';

/** A case's status changes and comments as one list, oldest first. */
export function caseTimeline(detail: Pick<CustomerServiceCaseDto, 'statusHistory' | 'comments'>) {
  return [
    ...detail.statusHistory.map((event) => ({
      id: `status-${event.id}`,
      kind: 'status' as const,
      text: `${event.fromStatus ? `${caseStatusLabel(event.fromStatus)} → ` : ''}${caseStatusLabel(event.toStatus)}`,
      note: event.note || '',
      createdAt: event.createdAt,
    })),
    ...detail.comments.map((item) => ({
      id: `comment-${item.id}`,
      kind: 'comment' as const,
      text: item.body,
      note: item.createdByName || 'Customer',
      createdAt: item.createdAt,
    })),
  ].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

interface SupportCaseDetailProps {
  detail: CustomerServiceCaseDto;
  saving: boolean;
  comment: string;
  onComment: (text: string) => void;
  onSendComment: () => void;
  onAttach: (file: File) => void;
  onDownload: (attachment: CustomerServiceCaseDto['attachments'][number]) => void;
  onConfirm: (accepted: boolean) => void;
  onReopen: () => void;
}

export function SupportCaseDetail({ detail, saving, comment, onComment, onSendComment, onAttach, onDownload, onConfirm, onReopen }: SupportCaseDetailProps) {
  const affected: KeyFact[] = [
    ...(detail.affectedQuantity != null
      ? [{ label: 'Affected qty', value: `${detail.affectedQuantity.toLocaleString()} ${detail.affectedQuantityUom || ''}`.trim() }]
      : []),
    ...(detail.affectedLengthMeters != null ? [{ label: 'Affected length (m)', value: detail.affectedLengthMeters.toLocaleString() }] : []),
  ];
  return (
    <div className="min-w-0 space-y-[18px]">
      <Card>
        <p className="whitespace-pre-wrap break-words text-sm text-ink">{detail.description}</p>
        {affected.length > 0 && <KeyFacts className="mt-4" label="What is affected" facts={affected} />}
      </Card>

      {detail.resolution && (
        <Card title="Resolution">
          <p className="break-words text-sm text-ink">{detail.resolution.resolutionSummary}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {detail.status === 'RESOLVED' && (
              <>
                <Button size="sm" leadingIcon={CheckCircle2} disabled={saving} onClick={() => onConfirm(true)}>
                  Yes, this is resolved
                </Button>
                <Button variant="secondary" size="sm" disabled={saving} onClick={() => onConfirm(false)}>
                  No, please reopen
                </Button>
              </>
            )}
            {(detail.status === 'CLOSED' || detail.status === 'RESOLVED') && (
              <Button variant="tertiary" size="sm" disabled={saving} onClick={onReopen}>
                Request reopen
              </Button>
            )}
          </div>
        </Card>
      )}

      <Card title="Timeline">
        <ol className="space-y-4">
          {caseTimeline(detail).map((item) => (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-chip bg-tint text-brand-500" aria-hidden>
                {item.kind === 'status' ? <FileCheck className="h-4 w-4" /> : <MessageSquare className="h-4 w-4" />}
              </span>
              <div className="min-w-0">
                <p className={`whitespace-pre-wrap break-words text-ink ${item.kind === 'status' ? 'font-semibold' : ''}`}>{item.text}</p>
                <p className="eq-muted break-words">
                  {item.note ? `${item.note} · ` : ''}
                  {formatSupportDate(item.createdAt)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </Card>

      <Card title="Add a comment">
        <Textarea
          rows={3}
          value={comment}
          onChange={(e) => onComment(e.target.value)}
          placeholder="Add a customer comment…"
          aria-label="Comment"
        />
        <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
          <label className="eq-label min-w-0">
            Attachment
            <input
              type="file"
              className="max-w-full text-[13px] font-normal"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onAttach(file);
              }}
            />
          </label>
          <Button
            variant={detail.status === 'RESOLVED' && detail.resolution ? 'secondary' : 'primary'}
            leadingIcon={Send}
            disabled={saving || !comment.trim()}
            onClick={onSendComment}
          >
            Add comment
          </Button>
        </div>
      </Card>

      {detail.attachments.length > 0 && (
        <Card title="Attachments">
          <ul className="divide-y divide-line">
            {detail.attachments.map((att) => (
              <li key={att.id} className="py-2 first:pt-0 last:pb-0">
                <button type="button" className="eq-link flex max-w-full items-center gap-2 text-sm" onClick={() => onDownload(att)}>
                  <Download className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{att.fileName}</span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** Beside the case: the inquiry, cable, quotation, order and shipment it is about. */
export function SupportCaseRelated({ detail }: { detail: CustomerServiceCaseDto }) {
  const inquiryPath = detail.inquiry ? customerInquiryDetailPath(detail.inquiry.id) : null;
  const facts: KeyFact[] = [];
  if (detail.inquiry && inquiryPath) facts.push({ label: 'Inquiry', value: <Link className="eq-link" to={inquiryPath}>{detail.inquiry.inquiryNumber}</Link> });
  if (detail.inquiryLine) facts.push({ label: 'Line', value: `${detail.inquiryLine.lineNumber} · ${detail.inquiryLine.materialNumber || detail.inquiryLine.cableDescription}` });
  if (detail.cable) facts.push({ label: 'Cable', value: detail.cable.materialNumber });
  if (detail.quotation && inquiryPath) facts.push({ label: 'Quotation', value: <Link className="eq-link" to={inquiryPath}>{quotationRef(detail.quotation as never)}</Link> });
  if (detail.salesOrder) facts.push({ label: 'Sales order', value: detail.salesOrder.salesOrderNumber });
  if (detail.shipment) facts.push({ label: 'Shipment', value: <Link className="eq-link" to={customerPathForTab('shipment_tracking')}>{detail.shipment.groupCode}</Link> });
  if (detail.drum || detail.drumType) facts.push({ label: 'Drum', value: detail.drum?.drumCode || detail.drumType });
  return (
    <Card title="Related transactions">
      {facts.length > 0 ? (
        <KeyFacts label="Related transactions" className="[&_dl]:!grid-cols-2" facts={facts} />
      ) : (
        <p className="eq-muted">No related documents are available yet.</p>
      )}
    </Card>
  );
}
