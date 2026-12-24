import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FulfillmentType } from '../../services/commercialFulfillmentApiService';
import { fetchCustomerOrderTracking, type CustomerOrderTrackingRow } from '../../services/customerPortalApiService';
import { vipLiveJourney, type VipJourneyStep } from './vipContractModel';
import { CUSTOMER_FREIGHT_IN_CABLE_PRICES } from '../../domain/financialOfferCustomerProjection';

/**
 * Customer step 6 "Submit & contract → live order" (canvas VipContract, rc7). Replaces the contract-type modal and
 * the empty "order submitted" view. Before submission: pick the contract, add a PO reference, submit to Sales.
 * After submission: Sales sign-off status, the contract value and the live order & production journey.
 */
export interface VipContractStepProps {
  inquiryId: string;
  inquiryNumber: string;
  /** The issued offer's "number · version"; null before Sales issues it (the offer is a numberless draft). */
  quotationLabel: string | null;
  currency: string;
  productsTotal: number | null;
  freightTotal: number | null;
  /** Every group's freight is inside the cable prices: the freight reads CUSTOMER_FREIGHT_IN_CABLE_PRICES, not 0.00. */
  freightIncludedInPrices?: boolean;
  grandTotal: number | null;
  metalBasisDate: string | null;
  validUntil: string | null;
  /** Calculated, approved by nobody yet: the customer may submit now. */
  canSubmit: boolean;
  submitted: boolean;
  submittedAt: string | null;
  fulfillmentType: FulfillmentType;
  initialReference: string;
  token: string | null;
  onBackToOffer: () => void;
  onOpenOffer: () => void;
  onSubmit: (type: FulfillmentType, reference: string) => Promise<void>;
}

const CONTRACTS: Array<{ type: FulfillmentType; title: string; text: (q: string) => string }> = [
  {
    type: 'DIRECT_ORDER',
    title: 'Direct sales order',
    text: (q) => `Turn quotation ${q} into a sales order now. Sales confirms commercial sign-off and releases it to production.`,
  },
  {
    type: 'SALES_AGREEMENT',
    title: 'Sales agreement',
    text: () => 'A framework agreement for the full quantity, delivered through call-off releases over time.',
  },
];

const money = (v: number | null, currency: string) =>
  v == null ? '—' : `${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
const day = (v: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : null;
const stamp = (v: string | null) =>
  v ? new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;

export function VipContractStep(props: VipContractStepProps) {
  const [type, setType] = useState<FulfillmentType>(props.fulfillmentType);
  const [reference, setReference] = useState(props.initialReference);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<CustomerOrderTrackingRow | null>(null);

  useEffect(() => setType(props.fulfillmentType), [props.fulfillmentType]);

  useEffect(() => {
    if (!props.submitted || !props.token) return;
    let cancelled = false;
    fetchCustomerOrderTracking(props.token)
      .then((r) => {
        if (!cancelled) setOrder(r.orders.find((o) => o.inquiryId === props.inquiryId || o.commercialOffer?.inquiryId === props.inquiryId) || null);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [props.submitted, props.token, props.inquiryId]);

  const q = props.quotationLabel || props.inquiryNumber;

  if (!props.submitted) {
    const selected = CONTRACTS.find((c) => c.type === type) || CONTRACTS[0];
    return (
      <div className="space-y-4 p-4 sm:p-5" data-testid="vip-contract-step">
        <h2 className="eq-h1 text-[24px]">Submit &amp; contract</h2>
        <section aria-label="Select contract">
          <h3 className="eq-h2 mb-2">Select contract</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="radiogroup" aria-label="Contract type">
            {CONTRACTS.map((c) => {
              const on = type === c.type;
              return (
                <button
                  key={c.type}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => setType(c.type)}
                  className="p-4 text-left"
                  style={{ border: on ? '2px solid #0050a2' : '1px solid #ccdcec', background: on ? '#eef4fa' : '#fff' }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-[15px] text-[#003d7c]">{c.title}</strong>
                    <span className="flex h-4 w-4 items-center justify-center border" style={{ borderColor: on ? '#0050a2' : '#99b9da', background: on ? '#0050a2' : '#fff' }}>
                      {on && <span className="h-1.5 w-1.5 bg-white" />}
                    </span>
                  </div>
                  <p className="mt-1.5 text-[13px]">{c.text(q)}</p>
                  {on && (
                    <p className="mt-2 text-[20px] font-semibold text-[#0050a2] tabular-nums">
                      {money(props.grandTotal, props.currency)}
                      <span className="block text-[12px] font-normal text-[#3373b5]">
                        products {money(props.productsTotal, props.currency)} · freight{' '}
                        {props.freightIncludedInPrices && props.freightTotal != null ? CUSTOMER_FREIGHT_IN_CABLE_PRICES : money(props.freightTotal, props.currency)}
                      </span>
                    </p>
                  )}
                </button>
              );
            })}
          </div>
        </section>
        <section className="border-l-4 border-[#f05335] bg-[#fcddd7]/40 px-4 py-3 text-[13px]" aria-label="Before you submit">
          <strong>Before you submit</strong>
          <p className="mt-1">
            Prices follow the metal basis of {day(props.metalBasisDate) || 'your last calculation'}
            {props.validUntil ? ` and the offer is valid until ${day(props.validUntil)}` : ''}. Recalculate after that and the value updates in one click.
          </p>
        </section>
        <label className="eq-label max-w-md">
          Your PO / reference (optional)
          <input className="eq-input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. PO-4500012345" />
        </label>
        {error && <p className="border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-[13px]">{error}</p>}
        {!props.canSubmit && (
          <p className="eq-muted">Calculate the inquiry and review the commercial offer first; submit becomes available when the offer has a total.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="eq-btn2" onClick={props.onBackToOffer} disabled={busy}>
            Back to offer
          </button>
          <button
            type="button"
            className="eq-btn3"
            data-testid="vip-contract-submit"
            disabled={!props.canSubmit || busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await props.onSubmit(type, reference.trim());
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Submit failed.');
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? 'Submitting…' : `Submit as ${selected.title.toLowerCase()}`}
          </button>
        </div>
      </div>
    );
  }

  const journey: VipJourneyStep[] = vipLiveJourney({ submittedAt: props.submittedAt, order });
  const confirmed = String(order?.status || '').toUpperCase() === 'CONFIRMED';
  const typeTitle = (CONTRACTS.find((c) => c.type === props.fulfillmentType) || CONTRACTS[0]).title;

  return (
    <div className="space-y-4 p-4 sm:p-5" data-testid="vip-contract-live">
      <h2 className="eq-h1 text-[24px]">Order &amp; production</h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-4">
          <section className="border border-[#ccdcec] p-4">
            <span className={`eq-chip ${confirmed ? 'bg-[#0050a2] text-white' : 'bg-[#fcddd7] text-black'}`}>
              {confirmed ? `Sales order ${order?.salesOrderNumber} confirmed` : 'Awaiting sales sign-off'}
            </span>
            <p className="mt-2 text-[12px] text-[#3373b5]">
              {props.inquiryNumber} · {q}
              {order ? ` · ${order.salesOrderNumber}` : ''}
            </p>
            <h3 className="mt-1 text-[18px] font-semibold text-[#003d7c]">
              {confirmed ? 'Your order is confirmed' : 'Order & contract request received by Sales'}
            </h3>
            <p className="mt-1 text-[14px]">
              {confirmed
                ? 'Sales confirmed the order. It now goes through PO review, finance release and production release; each step shows below.'
                : `Your request for a ${typeTitle.toLowerCase()} has been sent to the Sales team. When Sales confirms commercial sign-off and releases the order to the production floor, you get a notification here.`}
            </p>
            <div className="mt-3 flex flex-wrap items-end gap-6">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-[#3373b5]">Total contract value</div>
                <div className="text-[24px] font-semibold text-[#0050a2] tabular-nums">{money(props.grandTotal, props.currency)}</div>
              </div>
              <div className="text-[13px]">
                Fulfilment: <strong>{typeTitle.toLowerCase()}</strong>
                {props.initialReference ? <span className="block text-[#3373b5]">Your PO / reference: {props.initialReference}</span> : null}
              </div>
            </div>
          </section>

          <section aria-label="Live order and production journey">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="eq-h2">Live order &amp; production journey</h3>
              <Link to="/customer/sales-orders" className="text-[13px] text-[#0050a2] underline">
                Open in Orders →
              </Link>
            </div>
            <ol className="space-y-2">
              {journey.map((j) => (
                <li
                  key={j.title}
                  className="flex items-start justify-between gap-3 p-3"
                  style={{
                    border: j.state === 'done' ? '1px solid #0050a2' : j.state === 'now' ? '2px solid #f05335' : '1px solid #ccdcec',
                    background: j.state === 'done' ? '#eef4fa' : '#fff',
                  }}
                >
                  <div>
                    <strong className="text-[14px]">{j.title}</strong>
                    <p className="text-[13px] text-[#3373b5]">{j.text}</p>
                  </div>
                  <span
                    className="eq-chip shrink-0"
                    style={{
                      background: j.state === 'done' ? '#0050a2' : j.state === 'now' ? '#fcddd7' : '#eef4fa',
                      color: j.state === 'done' ? '#fff' : '#000',
                    }}
                  >
                    {j.tag}
                  </span>
                </li>
              ))}
            </ol>
            {props.submittedAt && <p className="eq-muted mt-2">Submitted {stamp(props.submittedAt)}</p>}
          </section>
        </div>

        <aside className="space-y-3">
          <div className="border border-[#ccdcec] p-4">
            <strong className="text-[14px] text-[#003d7c]">Explore more cables</strong>
            <p className="mt-1 text-[13px]">Another project or more cross-sections? Browse the catalogue and configure other cables while this order is prepared.</p>
            <Link to="/customer/products" className="eq-btn2 mt-2 w-full">
              Browse the product catalog
            </Link>
          </div>
          <div className="border border-[#ccdcec] p-4">
            <strong className="text-[14px] text-[#003d7c]">Dedicated account manager</strong>
            <p className="mt-1 text-[13px]">Contract sign-off, payment schedule or faster delivery? Contact your commercial account manager.</p>
            <Link to="/customer/support" className="eq-btn2 mt-2 w-full">
              Open a support case
            </Link>
          </div>
          <div className="border border-[#ccdcec] p-4">
            <strong className="text-[14px] text-[#003d7c]">
              {props.quotationLabel ? `Official commercial offer ${props.quotationLabel}` : 'Draft commercial offer (not yet issued)'}
            </strong>
            <p className="mt-1 text-[13px]">Review and print the offer with unit rates, delivery terms and metal pricing indices.</p>
            <button type="button" className="eq-btn2 mt-2 w-full" onClick={props.onOpenOffer}>
              View commercial offer
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
