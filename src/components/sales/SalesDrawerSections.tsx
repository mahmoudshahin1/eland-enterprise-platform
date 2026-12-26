import { offerStatusLabel } from '../../domain/inquiryPortalLifecycle';
import { internalOfferReference } from '../../domain/quotationDraftNumber';
import React, { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { downloadInquiryAttachment } from '../../services/commercialInquiryApiService';
import type { SalesDetailDto, SalesLineDto } from '../../services/salesWorkbenchApiService';
import { CostSheetBreakdownView } from '../costing/costsheet/CostSheetBreakdownView';
import { asCostSheetPreview } from '../costing/costsheet/costSheetPreviewTypes';
import { SALES_WORKBENCH_STATE_LABEL } from '../../domain/salesWorkbench';
import { Badge, type BadgeTone } from '../ui/Badge';
import { KeyFacts } from '../ui/KeyFacts';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { drumFlagsFromCosting, type LineDrumFlags } from '../../domain/costing/drumReadiness';

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

export const InquiryFacts: React.FC<{ detail: SalesDetailDto }> = ({ detail }) => {
  const { inquiry } = detail;
  return (
    <KeyFacts
      label="Inquiry"
      facts={[
        { label: 'Customer', value: inquiry.customerName },
        { label: 'Contact', value: dash(inquiry.contactPerson) },
        { label: 'Status', value: SALES_WORKBENCH_STATE_LABEL[detail.state] },
        { label: 'Sales Rep', value: detail.assigneeName ?? 'Unassigned' },
        { label: 'Quotation', value: inquiry.quotation ? `${internalOfferReference(inquiry.quotation)} · ${offerStatusLabel(inquiry.quotation)}` : 'None yet' },
        { label: 'Currency', value: inquiry.currency },
        { label: 'Incoterms', value: dash(inquiry.incoterms) },
        { label: 'Payment terms', value: dash(inquiry.paymentTerms) },
        { label: 'Delivery date', value: inquiry.requestedDeliveryDate ? new Date(inquiry.requestedDeliveryDate).toLocaleDateString() : '—' },
        ...(inquiry.outcome
          ? [{ label: 'Outcome', value: `${inquiry.outcome === 'CANCELLED_BY_CUSTOMER' ? 'Cancelled by the customer' : inquiry.outcome}${inquiry.outcomeReason ? `: ${inquiry.outcomeReason}` : ''}` }]
          : []),
      ]}
    />
  );
};

/** The files the customer sent with an ordinary request; Sales opens them here and sends the request on from the quotation. */
export const RequestFiles: React.FC<{ inquiryId: string; files: NonNullable<SalesDetailDto['requestFiles']>; token: string | null }> = ({ inquiryId, files, token }) => {
  const [error, setError] = useState<string | null>(null);
  if (files.length === 0) return <p className="text-[14px] text-muted">The customer sent cable lines and no file.</p>;
  const open = (file: { id: string; fileName: string }) => {
    setError(null);
    downloadInquiryAttachment(token ?? '', inquiryId, file).catch(() => setError(`${file.fileName} could not be opened. Try again.`));
  };
  return (
    <div className="space-y-1.5" data-testid="sales-request-files">
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {files.map((f) => (
          <li key={f.id}>
            <button type="button" className="eq-btn2" onClick={() => open(f)}>
              <Paperclip className="h-3.5 w-3.5" aria-hidden />
              {f.fileName}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="m-0 text-xs text-accent-700">{error}</p>}
    </div>
  );
};

export const LinesTable: React.FC<{ lines: SalesLineDto[] }> = ({ lines }) => (
  <Table minWidth={520}>
    <THead>
      <tr>
        <Th>Line</Th>
        <Th>Cable</Th>
        <Th numeric>Qty</Th>
        <Th numeric>Length (m)</Th>
        <Th>TCR #</Th>
      </tr>
    </THead>
    <TBody>
      {lines.map((l) => (
        <Tr key={l.id}>
          <Td className="tabular-nums">{l.lineNumber}</Td>
          <Td className="break-words">
            <b className="font-semibold">{l.description}</b>
            <span className="block text-[13px] text-muted">{dash(l.materialNumber)}</span>
          </Td>
          <Td numeric className="whitespace-nowrap">
            {l.quantity} {l.uom}
          </Td>
          <Td numeric>{l.lengthMeters.toLocaleString()}</Td>
          <Td className="whitespace-nowrap">{l.tcr?.requestNumber ?? '—'}</Td>
        </Tr>
      ))}
    </TBody>
  </Table>
);

export const CostingSection: React.FC<{ lines: SalesLineDto[] }> = ({ lines }) => {
  const costed = lines.filter((l) => l.costing);
  if (costed.length === 0) return <p className="text-[14px] text-muted">No costing snapshot is stored for this inquiry yet.</p>;
  return (
    <div className="space-y-3">
      {costed.map((l) => {
        const preview = asCostSheetPreview(l.costing?.preview);
        return (
          <div key={l.id} className="space-y-1.5">
            <p className="flex items-center gap-2 text-[14px] font-semibold text-ink">
              Line {l.lineNumber}
              {l.costing?.label && (
                <Badge tone="success">{l.costing.label}</Badge>
              )}
            </p>
            {preview ? (
              <CostSheetBreakdownView preview={preview} />
            ) : l.costing?.breakdownWithheld ? (
              <p className="text-[14px] text-muted">Costing is done. The cost breakdown is for the Sales manager and Costing.</p>
            ) : (
              <p className="text-[14px] text-muted">The stored snapshot has no CostSheet breakdown.</p>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const TimelineView: React.FC<{ detail: SalesDetailDto }> = ({ detail }) => (
  <div className="space-y-1">
    <ol className="divide-y divide-line">
      {detail.timeline.steps.map((s) => (
        <li key={s.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2 text-[14px]">
          <div className="min-w-0">
            <p className="font-semibold text-ink">{s.label}</p>
            <p className="break-words text-[13px] text-muted">{[when(s.at), s.detail].filter(Boolean).join(' · ')}</p>
          </div>
          <span className="self-center text-[13px] tabular-nums text-muted">{s.duration}</span>
        </li>
      ))}
    </ol>
    <p className="border-t border-line pt-2 text-[14px] font-semibold text-ink">
      Total end-to-end: <span className="tabular-nums">{detail.timeline.total}</span>
    </p>
  </div>
);

/* ---------------- rc8: what Sales must complete before the offer is ready ---------------- */

type CheckState = 'done' | 'todo' | 'wait' | 'warn';
interface ReadinessItem {
  key: string;
  label: string;
  state: CheckState;
  detail: string;
  where: string;
}

const CHECK_STYLE: Record<CheckState, { mark: string; cls: string; tone: BadgeTone; label: string }> = {
  done: { mark: '✓', cls: 'bg-success-50 text-success-700', tone: 'success', label: 'Done' },
  todo: { mark: '!', cls: 'bg-accent-50 text-accent-700', tone: 'info', label: 'Sales to do' },
  wait: { mark: '…', cls: 'bg-tint text-brand-500', tone: 'neutral', label: 'Waiting' },
  warn: { mark: '!', cls: 'bg-warning-50 text-warning-700', tone: 'warning', label: 'Check' },
};

/** Drum facts of a line: the server's flags where it withholds the breakdown, otherwise read from the breakdown. */
function lineDrumFlags(line: SalesLineDto): LineDrumFlags {
  const costing = line.costing;
  if (!costing) return { assumedDrumPlan: false, unpricedDrums: [] };
  if (costing.breakdownWithheld) return { assumedDrumPlan: costing.assumedDrumPlan === true, unpricedDrums: costing.unpricedDrums ?? [] };
  return drumFlagsFromCosting(costing.preview);
}

export function offerReadiness(detail: SalesDetailDto, opts: { issued: boolean; accepted: boolean; soStatus: string | null; soApproved: boolean }): ReadinessItem[] {
  const { inquiry, lines } = detail;
  const notReleased = lines.filter((l) => !l.materialNumber);
  const notCosted = lines.filter((l) => !l.costing);
  const drums = lines.map((l) => ({ l, flags: lineDrumFlags(l) }));
  const assumed = drums.filter(({ flags }) => flags.assumedDrumPlan);
  const unpricedDrums = Array.from(new Set(drums.flatMap(({ flags }) => flags.unpricedDrums)));
  const missingTerms = [
    !inquiry.incoterms && 'Incoterm',
    !inquiry.deliveryTerms && 'delivery place / port',
    !inquiry.requestedDeliveryDate && 'delivery date',
  ].filter(Boolean) as string[];
  const lineList = (ls: SalesLineDto[]) => ls.map((l) => `L${l.lineNumber}`).join(', ');
  return [
    {
      key: 'terms',
      label: 'Delivery terms',
      state: missingTerms.length ? 'todo' : 'done',
      detail: missingTerms.length ? `Missing: ${missingTerms.join(', ')}.` : `${inquiry.incoterms} · ${inquiry.deliveryTerms}`,
      where: 'Open quotation → inquiry header (Incoterm, destination port, delivery date)',
    },
    {
      key: 'cables',
      label: 'Released cable on every line',
      state: notReleased.length ? 'wait' : 'done',
      detail: notReleased.length ? `${lineList(notReleased)} still with the Technical Office.` : `${lines.length} line${lines.length === 1 ? '' : 's'} released.`,
      where: 'Technical Office releases the cable (TCR); nothing for Sales to type',
    },
    {
      key: 'drums',
      label: 'Drum plan confirmed',
      state: assumed.length ? 'warn' : 'done',
      detail: assumed.length
        ? `${lineList(assumed.map((x) => x.l))}: no confirmed drums — packing cost is estimated with a standard drum.`
        : 'Every costed line has its own drum schedule.',
      where: 'Cable lines → Cutting length & drums (customer or Technical Office), then recalculate',
    },
    {
      key: 'drum-prices',
      label: 'Drum prices',
      state: unpricedDrums.length ? 'todo' : 'done',
      detail: unpricedDrums.length ? `No unit price for ${unpricedDrums.join(', ')} — packing counted as 0.` : 'All drums used have a price.',
      where: 'Master data → Drum Master → unit price (Costing / master data owner)',
    },
    {
      key: 'costing',
      label: 'Cost calculated',
      state: notCosted.length ? 'wait' : 'done',
      detail: notCosted.length ? `${lineList(notCosted)} not costed yet.` : 'Every line has an approved cost.',
      where: 'Costing team (automatic for VIP customers)',
    },
    {
      key: 'payment',
      label: 'Payment terms & validity',
      state: inquiry.paymentTerms ? 'done' : 'todo',
      detail: inquiry.paymentTerms ? String(inquiry.paymentTerms) : 'Not set — the offer would go out without payment terms.',
      where: 'Open quotation → commercial terms',
    },
    {
      key: 'offer',
      label: 'Price approved & offer issued',
      state: opts.issued ? 'done' : 'todo',
      detail: opts.issued ? 'The customer can see the offer in the portal.' : 'Check margin, then “Approve Pricing & Issue Offer”.',
      where: 'Top bar → Approve Pricing & Issue Offer',
    },
    {
      key: 'so',
      label: 'Sales Order confirmed & sent',
      state: !opts.accepted ? 'wait' : opts.soApproved ? 'done' : 'todo',
      detail: !opts.accepted
        ? 'After the customer accepts the offer.'
        : opts.soApproved
          ? 'Order document sent to the customer.'
          : opts.soStatus === 'CONFIRMED'
            ? 'Confirmed — approve and send the order document.'
            : 'Customer accepted — confirm the Sales Order and send its document.',
      where: 'Top bar → Confirm Sales Order & send document',
    },
  ];
}

export const OfferReadiness: React.FC<{ items: ReadinessItem[] }> = ({ items }) => {
  const open = items.filter((i) => i.state !== 'done');
  return (
    <div data-testid="offer-readiness">
      <p className="mb-1 text-[14px] text-muted">
        {open.length === 0 ? (
          <b className="text-success-700">Everything is complete.</b>
        ) : (
          <>
            <b>{open.length}</b> item{open.length === 1 ? '' : 's'} left before the offer / order is complete.
          </>
        )}
      </p>
      <ol className="divide-y divide-line">
        {items.map((i) => {
          const st = CHECK_STYLE[i.state];
          return (
            <li key={i.key} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-3 py-2.5">
              <span className={`flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold ${st.cls}`}>{st.mark}</span>
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-ink">{i.label}</p>
                <p className="break-words text-[13px] text-muted">{i.detail}</p>
                {i.state !== 'done' && <p className="break-words text-[13px] text-brand-500">Where: {i.where}</p>}
              </div>
              <Badge tone={st.tone}>{st.label}</Badge>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
