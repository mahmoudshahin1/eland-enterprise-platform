import { offerStatusLabel } from '../../domain/inquiryPortalLifecycle';
import { internalOfferReference } from '../../domain/quotationDraftNumber';
import React, { useState } from 'react';
import { Paperclip } from 'lucide-react';
import { downloadInquiryAttachment } from '../../services/commercialInquiryApiService';
import type { SalesDetailDto, SalesLineDto } from '../../services/salesWorkbenchApiService';
import { CostSheetBreakdownView } from '../costing/costsheet/CostSheetBreakdownView';
import { asCostSheetPreview } from '../costing/costsheet/costSheetPreviewTypes';
import { SALES_WORKBENCH_STATE_LABEL } from '../../domain/salesWorkbench';
import { drumFlagsFromCosting, type LineDrumFlags } from '../../domain/costing/drumReadiness';

const dash = (value: string | number | null | undefined) => (value === null || value === undefined || value === '' ? '—' : String(value));
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '—');

export const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-1.5 border-b border-slate-200 pb-3">
    <h3 className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{title}</h3>
    {children}
  </section>
);

const Fact: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="min-w-0">
    <dt className="text-[10px] text-slate-500">{label}</dt>
    <dd className="truncate text-xs font-medium text-slate-900 tabular-nums">{value}</dd>
  </div>
);

export const InquiryFacts: React.FC<{ detail: SalesDetailDto }> = ({ detail }) => {
  const { inquiry } = detail;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
      <Fact label="Customer" value={inquiry.customerName} />
      <Fact label="Contact" value={dash(inquiry.contactPerson)} />
      <Fact label="Status" value={SALES_WORKBENCH_STATE_LABEL[detail.state]} />
      <Fact label="Sales Rep" value={detail.assigneeName ?? 'Unassigned'} />
      <Fact label="Quotation" value={inquiry.quotation ? `${internalOfferReference(inquiry.quotation)} · ${offerStatusLabel(inquiry.quotation)}` : 'None yet'} />
      <Fact label="Currency" value={inquiry.currency} />
      <Fact label="Incoterms" value={dash(inquiry.incoterms)} />
      <Fact label="Payment terms" value={dash(inquiry.paymentTerms)} />
      <Fact label="Delivery date" value={inquiry.requestedDeliveryDate ? new Date(inquiry.requestedDeliveryDate).toLocaleDateString() : '—'} />
      {inquiry.outcome && (
        <Fact
          label="Outcome"
          value={`${inquiry.outcome === 'CANCELLED_BY_CUSTOMER' ? 'Cancelled by the customer' : inquiry.outcome}${inquiry.outcomeReason ? `: ${inquiry.outcomeReason}` : ''}`}
        />
      )}
    </dl>
  );
};

/** The files the customer sent with an ordinary request; Sales opens them here and sends the request on from the quotation. */
export const RequestFiles: React.FC<{ inquiryId: string; files: NonNullable<SalesDetailDto['requestFiles']>; token: string | null }> = ({ inquiryId, files, token }) => {
  const [error, setError] = useState<string | null>(null);
  if (files.length === 0) return <p className="text-xs text-slate-600">The customer sent cable lines and no file.</p>;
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
      {error && <p role="alert" className="m-0 text-xs text-[#b3361f]">{error}</p>}
    </div>
  );
};

export const LinesTable: React.FC<{ lines: SalesLineDto[] }> = ({ lines }) => (
  <div className="overflow-x-auto rounded-none border border-slate-200">
    <table className="w-full min-w-[460px] border-collapse text-xs">
      <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wide text-slate-500">
        <tr>
          <th className="px-2 py-1.5 text-left">Line</th>
          <th className="px-2 py-1.5 text-left">Cable</th>
          <th className="px-2 py-1.5 text-right">Qty</th>
          <th className="px-2 py-1.5 text-right">Length (m)</th>
          <th className="px-2 py-1.5 text-left">TCR #</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {lines.map((l) => (
          <tr key={l.id}>
            <td className="px-2 py-1.5 tabular-nums">{l.lineNumber}</td>
            <td className="px-2 py-1.5">
              <span className="font-mono">{dash(l.materialNumber)}</span>
              <span className="block max-w-[260px] truncate text-[10px] text-slate-500">{l.description}</span>
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums">
              {l.quantity} {l.uom}
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums">{l.lengthMeters.toLocaleString()}</td>
            <td className="px-2 py-1.5 font-mono text-[11px]">{l.tcr?.requestNumber ?? '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const CostingSection: React.FC<{ lines: SalesLineDto[] }> = ({ lines }) => {
  const costed = lines.filter((l) => l.costing);
  if (costed.length === 0) return <p className="text-xs text-slate-500">No costing snapshot is stored for this inquiry yet.</p>;
  return (
    <div className="space-y-3">
      {costed.map((l) => {
        const preview = asCostSheetPreview(l.costing?.preview);
        return (
          <div key={l.id} className="space-y-1.5">
            <p className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
              Line {l.lineNumber}
              {l.costing?.label && (
                <span className="rounded-none border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800">
                  {l.costing.label}
                </span>
              )}
            </p>
            {preview ? (
              <CostSheetBreakdownView preview={preview} />
            ) : l.costing?.breakdownWithheld ? (
              <p className="text-xs text-slate-500">Costing is done. The cost breakdown is for the Sales manager and Costing.</p>
            ) : (
              <p className="text-xs text-slate-500">The stored snapshot has no CostSheet breakdown.</p>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const TimelineView: React.FC<{ detail: SalesDetailDto }> = ({ detail }) => (
  <div className="space-y-1">
    <ol className="divide-y divide-slate-100 rounded-none border border-slate-200">
      {detail.timeline.steps.map((s) => (
        <li key={s.key} className="grid grid-cols-[1fr_auto] gap-x-3 px-2 py-1.5 text-xs">
          <div className="min-w-0">
            <p className="font-semibold text-slate-800">{s.label}</p>
            <p className="truncate text-[10px] text-slate-500">{[when(s.at), s.detail].filter(Boolean).join(' · ')}</p>
          </div>
          <span className="self-center tabular-nums text-slate-600">{s.duration}</span>
        </li>
      ))}
    </ol>
    <p className="text-xs font-semibold text-slate-800">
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

const CHECK_STYLE: Record<CheckState, { mark: string; cls: string; label: string }> = {
  done: { mark: '✓', cls: 'bg-[#e6f4ea] text-[#0f5a24] border-[#c6e6c6]', label: 'Done' },
  todo: { mark: '!', cls: 'bg-[#fcddd7] text-[#9e2e19] border-[#f6b6a8]', label: 'Sales to do' },
  wait: { mark: '…', cls: 'bg-[#eef4fa] text-[#0050a2] border-[#ccdcec]', label: 'Waiting' },
  warn: { mark: '!', cls: 'bg-[#fff4d6] text-[#7a4b00] border-[#f2d48a]', label: 'Check' },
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
      <p className="mb-2 text-[13px] text-slate-700">
        {open.length === 0 ? (
          <b className="text-[#0f5a24]">Everything is complete.</b>
        ) : (
          <>
            <b>{open.length}</b> item{open.length === 1 ? '' : 's'} left before the offer / order is complete.
          </>
        )}
      </p>
      <ol className="divide-y divide-slate-100 border border-slate-200">
        {items.map((i) => {
          const st = CHECK_STYLE[i.state];
          return (
            <li key={i.key} className="grid grid-cols-[28px_minmax(0,1fr)_auto] items-start gap-2 px-2.5 py-2">
              <span className={`mt-0.5 flex h-6 w-6 items-center justify-center border text-[12px] font-bold ${st.cls}`}>{st.mark}</span>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold text-slate-900">{i.label}</p>
                <p className="text-[12.5px] text-slate-700">{i.detail}</p>
                {i.state !== 'done' && <p className="text-[12px] text-[#0050a2]">Where: {i.where}</p>}
              </div>
              <span className={`border px-1.5 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
};
