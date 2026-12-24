import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { quotationRef } from '../../domain/documentNumbers';
import { MessageNotice } from '../ui/NoticeDialog';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  fetchCustomerOrderTracking,
  type CustomerOrderTrackingRow,
  type CustomerStatementRow,
} from '../../services/customerPortalApiService';
import { fetchV2QuotationDocument } from '../../services/v2QuotationApiService';
import { soLineLengthKm, formatSoLineLength } from '../../domain/salesOrderLineLength';
import { CustomerPageHero } from './CustomerPageHero';
import { CUSTOMER_HOME_PATH, customerInquiryDetailPath } from '../../app/shellRoutes';
import { exportRowsToExcel } from '../../utils/exportRowsToExcel';
import { SalesOrderFormPanel } from '../common/SalesOrderFormPanel';
import {
  customerOrderProgress,
  customerOrderStatusLabel,
  RELEASE_TRACK,
  releaseTrackState,
  shipmentStatus,
  type CustomerOrdersTab,
} from './customerOrdersModel';

/**
 * Customer "Sales orders · production · shipments · statement" (canvas PortalOrders, rc7).
 * Replaces the old customer Sales Orders screen. One read (GET /api/sales-orders/customer-tracking) feeds four tabs.
 * Live MES / carrier / D365 feeds are not connected: the page shows what Energya has recorded and says what is pending.
 */
const TABS: Array<{ id: CustomerOrdersTab; label: string }> = [
  { id: 'orders', label: 'Sales orders' },
  { id: 'prod', label: 'Production' },
  { id: 'ship', label: 'Shipments' },
  { id: 'stmt', label: 'Statement & invoices' },
];

const MES_STAGES = ['Drawing', 'Stranding', 'Insulation', 'Armoring', 'Sheathing', 'Testing', 'Packing'];

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const money = (v: unknown, currency = 'USD') =>
  `${num(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;
const day = (v?: string | null) =>
  v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function itemsSummary(o: CustomerOrderTrackingRow): string {
  const lines = o.lines || [];
  const parts = lines.slice(0, 2).map((l) => {
    const km = soLineLengthKm(l as never);
    const qtyText = km != null ? `${km.toLocaleString(undefined, { maximumFractionDigits: 3 })} km` : '—';
    return `${l.materialNumber || l.itemDescription || 'Line ' + l.lineNumber} (${qtyText})`;
  });
  return parts.join(' · ') + (lines.length > 2 ? ` +${lines.length - 2}` : '') || '—';
}

export const CustomerOrdersPage: React.FC<{ initialFilter?: 'ALL' | 'DRAFT' | 'CONFIRMED' }> = ({ initialFilter = 'ALL' }) => {
  const { jwtToken } = useAuth();
  const [orders, setOrders] = useState<CustomerOrderTrackingRow[]>([]);
  const [statement, setStatement] = useState<CustomerStatementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // A notification opens one order: ?order=<id> selects it, &tab=prod opens its Production tab.
  const [searchParams] = useSearchParams();
  const orderParam = searchParams.get('order');
  const tabParam = searchParams.get('tab');
  const [tab, setTab] = useState<CustomerOrdersTab>(() => (TABS.some((t) => t.id === tabParam) ? (tabParam as CustomerOrdersTab) : 'orders'));
  const [filter, setFilter] = useState<'ALL' | 'DRAFT' | 'CONFIRMED'>(initialFilter);
  const [q, setQ] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(orderParam);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCustomerOrderTracking(jwtToken);
      setOrders(data.orders || []);
      setStatement(data.statement || []);
      setSelectedId((cur) => cur ?? data.orders?.[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sales orders could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => setFilter(initialFilter), [initialFilter]);

  useEffect(() => {
    if (!orderParam) return;
    setSelectedId(orderParam);
    if (TABS.some((t) => t.id === tabParam)) setTab(tabParam as CustomerOrdersTab);
  }, [orderParam, tabParam]);

  const flash = (m: string) => {
    setToast(m);
  };

  const counts = useMemo(
    () => ({
      all: orders.length,
      draft: orders.filter((o) => String(o.status).toUpperCase() === 'DRAFT').length,
      confirmed: orders.filter((o) => String(o.status).toUpperCase() === 'CONFIRMED').length,
    }),
    [orders]
  );

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return orders.filter((o) => {
      if (filter !== 'ALL' && String(o.status).toUpperCase() !== filter) return false;
      if (!needle) return true;
      return [o.salesOrderNumber, o.inquiryNumber, o.projectName, o.customerReference, o.createdAt]
        .map((v) => String(v || '').toLowerCase())
        .some((v) => v.includes(needle));
    });
  }, [orders, filter, q]);

  const selected = orders.find((o) => o.id === selectedId) || visible[0] || null;

  const openBlob = async (fetcher: () => Promise<Blob>, failText: string) => {
    const win = window.open('', '_blank');
    try {
      const url = URL.createObjectURL(await fetcher());
      if (win) win.location.href = url;
      else window.open(url, '_blank', 'noopener');
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      win?.close();
      flash(err instanceof Error ? err.message : failText);
    }
  };

  const openOrderPdf = (o: CustomerOrderTrackingRow) =>
    jwtToken &&
    void openBlob(async () => {
      const res = await fetch(`/api/sales-orders/${encodeURIComponent(o.id)}/pdf`, { headers: { Authorization: `Bearer ${jwtToken}` } });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
      }
      return res.blob();
    }, 'Sales order PDF could not be opened.');

  const openOffer = (o: CustomerOrderTrackingRow) =>
    jwtToken && o.commercialOffer && void openBlob(() => fetchV2QuotationDocument(jwtToken, o.commercialOffer!.inquiryId), 'Commercial offer could not be opened.');

  const exportExcel = () =>
    void exportRowsToExcel('sales-orders', 'Sales Orders', visible, [
      { header: 'Sales order #', value: (o) => o.salesOrderNumber, width: 18 },
      { header: 'Inquiry', value: (o) => o.inquiryNumber || '', width: 20 },
      { header: 'Project', value: (o) => o.projectName || '', width: 26 },
      { header: 'Your PO / reference', value: (o) => o.customerReference || '', width: 20 },
      { header: 'Items', value: (o) => itemsSummary(o), width: 40 },
      { header: 'Total', value: (o) => num(o.grandTotal), width: 16 },
      { header: 'Currency', value: (o) => o.currency || 'USD', width: 10 },
      { header: 'Status', value: (o) => customerOrderStatusLabel(o), width: 22 },
      { header: 'Progress %', value: (o) => customerOrderProgress(o), width: 12 },
      { header: 'Order date', value: (o) => (o.createdAt ? String(o.createdAt).slice(0, 10) : ''), width: 14 },
    ]);

  const latest = statement[0] || null;

  return (
    <div className="space-y-4" data-testid="customer-orders-page">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Sales orders' }]}
        title="Sales orders"
        subtitle="Draft orders await Sales confirmation. Confirmed orders are released for production planning. Amounts are the grand total."
        actions={
          <>
            <Link to="/customer/support" className="eq-btn2">Report an issue</Link>
            <Link to="/customer/products" className="eq-btn">+ New inquiry</Link>
          </>
        }
      />

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Order counts">
        {([
          ['ALL', 'All', counts.all, '#0050a2'],
          ['DRAFT', 'Awaiting confirmation', counts.draft, '#f05335'],
          ['CONFIRMED', 'Confirmed', counts.confirmed, '#003d7c'],
        ] as const).map(([id, label, n, color]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(id);
              setTab('orders');
            }}
            className={`eq-card flex items-center justify-between px-4 py-3 text-left ${filter === id ? 'bg-[#eef4fa]' : ''}`}
            style={{ borderLeft: `4px solid ${color}` }}
          >
            <span className="text-[13px] text-[#003d7c]">{label}</span>
            <span className="text-[26px] font-semibold" style={{ color }}>{n}</span>
          </button>
        ))}
      </section>

      <section className="eq-card">
        <nav className="eq-tabs flex flex-wrap border-b border-[#ccdcec] px-2" aria-label="Orders sections" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>

        <div className="p-4">
          {error && <p className="mb-3 border border-[#f05335] bg-[#fcddd7] px-3 py-2 text-[13px]">{error}</p>}
          {loading && <p className="eq-muted">Loading your orders…</p>}

          {!loading && tab === 'orders' && (
            <div className="space-y-3" data-testid="customer-orders-table">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="eq-input min-w-[240px] flex-1"
                  placeholder="Search by SO #, date, inquiry or project"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  aria-label="Search orders"
                />
                <select className="eq-input" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Order status">
                  <option value="ALL">All</option>
                  <option value="DRAFT">Awaiting confirmation</option>
                  <option value="CONFIRMED">Confirmed</option>
                </select>
                <button type="button" className="eq-btn2" onClick={exportExcel} disabled={!visible.length}>
                  Export Excel
                </button>
              </div>
              {visible.length === 0 ? (
                <p className="border border-dashed border-[#ccdcec] px-4 py-6 text-center text-[13px] text-[#3373b5]">
                  No sales orders yet. An order appears here when you accept a quotation and Sales creates it.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="eq-table">
                    <thead>
                      <tr>
                        <th>Sales order #</th>
                        <th>Project · inquiry</th>
                        <th>Order specs &amp; line items</th>
                        <th className="text-right">Total amount</th>
                        <th>Order status</th>
                        <th>Progress</th>
                        <th>Order / delivery</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((o) => {
                        const pct = customerOrderProgress(o);
                        const isSel = selected?.id === o.id;
                        const draft = String(o.status).toUpperCase() === 'DRAFT';
                        return (
                          <tr key={o.id} className={isSel ? 'bg-[#eef4fa]' : ''}>
                            <td>
                              <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => setSelectedId(o.id)}>
                                {o.salesOrderNumber}
                              </button>
                            </td>
                            <td>
                              {o.inquiryId ? (
                                <Link className="text-[#0050a2] hover:underline" to={customerInquiryDetailPath(o.inquiryId)}>
                                  {o.inquiryNumber || 'Open inquiry'}
                                </Link>
                              ) : (
                                '—'
                              )}
                              <div className="text-[12px] text-[#3373b5]">PO ref: {o.customerReference || '—'}</div>
                            </td>
                            <td>
                              <code className="text-[12px]">{itemsSummary(o)}</code>
                              <div className="text-[12px] text-[#3373b5]">{(o.lines || []).length} lines</div>
                            </td>
                            <td className="text-right font-semibold tabular-nums">{money(o.grandTotal, o.currency || 'USD')}</td>
                            <td>
                              <span className={`eq-chip ${draft ? 'bg-[#fcddd7] text-black' : 'bg-[#0050a2] text-white'}`}>{customerOrderStatusLabel(o)}</span>
                            </td>
                            <td className="min-w-[110px]">
                              <div className="h-2 bg-[#ccdcec]" aria-hidden>
                                <div className="h-2 bg-[#0050a2]" style={{ width: `${pct}%` }} />
                              </div>
                              <div className="mt-1 text-[12px]">{pct}%</div>
                            </td>
                            <td className="whitespace-nowrap text-[12px]">
                              Order {day(o.createdAt)}
                              <br />
                              Delivery {day(o.requestedDeliveryDate)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {!loading && tab === 'prod' && (
            <div className="space-y-3" data-testid="customer-orders-production">
              <div className="flex flex-wrap items-center gap-3">
                <label className="eq-label">
                  Order
                  <select className="eq-input" value={selected?.id || ''} onChange={(e) => setSelectedId(e.target.value)}>
                    {orders.map((o) => (
                      <option key={o.id} value={o.id}>{o.salesOrderNumber}</option>
                    ))}
                  </select>
                </label>
                <p className="eq-muted">Release track and work orders for {selected?.salesOrderNumber || '—'}</p>
              </div>
              {selected ? (
                <>
                  <ReleaseTrack order={selected} />
                  {(selected.release?.workOrders || []).length > 0 ? (
                    <div className="space-y-2">
                      {(selected.release?.workOrders || []).map((w, i) => (
                        <div key={i} className="border border-[#ccdcec] p-3">
                          <div className="flex flex-wrap justify-between gap-2 text-[13px]">
                            <strong>
                              {w.workOrder || `L${w.lineNumber ?? i + 1}`} · {w.description || 'Cable line'}
                            </strong>
                            <span className="text-[#3373b5]">
                              {w.quantityKm != null ? `${num(w.quantityKm).toLocaleString()} km` : ''}
                              {w.plannedFinish ? ` · planned finish ${day(w.plannedFinish)}` : ''}
                            </span>
                          </div>
                          <ol className="mt-2 grid grid-cols-7 gap-1" aria-label="Production stages">
                            {MES_STAGES.map((s) => (
                              <li key={s} className="border-t-4 border-[#ccdcec] pt-1 text-center text-[11px] text-[#3373b5]">{s}</li>
                            ))}
                          </ol>
                        </div>
                      ))}
                      <p className="eq-muted">Stage-by-stage progress (drawing → packing) appears once the plant MES feed is connected.</p>
                    </div>
                  ) : (
                    <p className="border border-dashed border-[#ccdcec] px-4 py-4 text-[13px] text-[#3373b5]">
                      Work orders are created when Energya releases this order to production.
                    </p>
                  )}
                </>
              ) : (
                <p className="eq-muted">No orders yet.</p>
              )}
            </div>
          )}

          {!loading && tab === 'ship' && (
            <div className="space-y-3" data-testid="customer-orders-shipments">
              <div className="overflow-x-auto">
                <table className="eq-table">
                  <thead>
                    <tr>
                      <th>Loading plan</th>
                      <th>Order</th>
                      <th>Containers</th>
                      <th>Drums</th>
                      <th>Deliver to</th>
                      <th>Status</th>
                      <th>Requested delivery</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orders.map((o) => {
                      const st = shipmentStatus(o);
                      return (
                        <tr key={o.id}>
                          <td><strong>{o.containerPlan?.studyNumber || '—'}</strong></td>
                          <td>{o.salesOrderNumber}</td>
                          <td>{o.containerPlan ? `${o.containerPlan.containerTypes || o.containerPlan.containers}` : '—'}</td>
                          <td>{o.containerPlan ? `${o.containerPlan.drums} drums` : '—'}</td>
                          <td>{o.shipTo || '—'}</td>
                          <td><span className={`eq-chip ${st.tone === 'done' ? 'bg-[#0050a2] text-white' : st.tone === 'now' ? 'bg-[#fcddd7] text-black' : 'bg-[#eef4fa] text-[#003d7c]'}`}>{st.label}</span></td>
                          <td>{day(o.requestedDeliveryDate)}</td>
                        </tr>
                      );
                    })}
                    {orders.length === 0 && (
                      <tr><td colSpan={7} className="text-center text-[#3373b5]">No orders yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="eq-muted">
                The loading plan is the container study of your inquiry. Packing list, bill of lading and certificates are added to{' '}
                <Link className="text-[#0050a2] underline" to="/customer/documents">Documents</Link> when the shipment is booked.
              </p>
            </div>
          )}

          {!loading && tab === 'stmt' && (
            <div className="space-y-3" data-testid="customer-orders-statement">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                {[
                  ['Credit used', latest?.creditUsed],
                  ['Open invoices', latest?.openInvoices],
                  ['Overdue', latest?.overdueAmount],
                  ['Credit limit', latest?.creditLimit],
                ].map(([label, value]) => (
                  <div key={String(label)} className="border border-[#ccdcec] px-4 py-3">
                    <div className="text-[12px] text-[#003d7c]">{label as string} ({latest?.currency || 'USD'})</div>
                    <div className={`text-[22px] font-semibold ${label === 'Overdue' && num(value) > 0 ? 'text-[#f05335]' : 'text-[#0050a2]'}`}>
                      {value == null ? '—' : num(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </div>
                  </div>
                ))}
              </div>
              <p className="eq-muted">
                {latest ? `As of ${day(latest.asOfDate)} · payment terms ${latest.paymentTerms || '—'}` : 'Energya Finance has not published a statement for your account yet.'}
              </p>
              <div className="overflow-x-auto">
                <table className="eq-table">
                  <thead>
                    <tr>
                      <th>As of date</th>
                      <th className="text-right">Open invoices</th>
                      <th className="text-right">Overdue</th>
                      <th className="text-right">Credit used</th>
                      <th>Payment terms</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {statement.map((s, i) => (
                      <tr key={i}>
                        <td>{day(s.asOfDate)}</td>
                        <td className="text-right tabular-nums">{s.openInvoices == null ? '—' : money(s.openInvoices, s.currency)}</td>
                        <td className="text-right tabular-nums">{s.overdueAmount == null ? '—' : money(s.overdueAmount, s.currency)}</td>
                        <td className="text-right tabular-nums">{s.creditUsed == null ? '—' : money(s.creditUsed, s.currency)}</td>
                        <td>{s.paymentTerms || '—'}</td>
                        <td>{s.note || ''}</td>
                      </tr>
                    ))}
                    {statement.length === 0 && (
                      <tr><td colSpan={6} className="text-center text-[#3373b5]">No statement entries yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <p className="eq-muted">Figures are published by Energya Finance (upload) until the ERP is connected; invoice-level detail follows with the ERP link.</p>
            </div>
          )}
        </div>
      </section>

      {tab === 'orders' && selected && (
        <section className="eq-card space-y-3 p-4" data-testid="customer-order-selected">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[12px] text-[#3373b5]">Selected order</div>
              <strong className="text-[18px] text-[#0050a2]">{selected.salesOrderNumber}</strong>
              <div className="text-[13px]">
                {selected.inquiryNumber || '—'} · PO ref {selected.customerReference || '—'} · {(selected.lines || []).length} lines ·{' '}
                {money(selected.grandTotal, selected.currency || 'USD')}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="eq-btn2" onClick={() => setTab('prod')}>Production progress</button>
              <button type="button" className="eq-btn2" onClick={() => setTab('ship')}>Shipments</button>
              <button type="button" className="eq-btn2" onClick={() => openOrderPdf(selected)}>Order confirmation (PDF)</button>
              {selected.commercialOffer && (
                <button type="button" className="eq-btn2" onClick={() => openOffer(selected)}>
                  Commercial offer {quotationRef(selected.commercialOffer as never)}
                </button>
              )}
              <Link to="/customer/documents" className="eq-btn2">Documents</Link>
            </div>
          </div>
          <ReleaseTrack order={selected} />
          <div className="overflow-x-auto" data-testid="customer-order-lines">
            <table className="eq-table">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Cable</th>
                  <th>Ordered length</th>
                  <th>Drums × cutting</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(selected.lines || []).map((l) => (
                  <tr key={l.lineNumber}>
                    <td>{l.lineNumber}</td>
                    <td>
                      <span className="font-mono text-[12px]">{l.materialNumber || '—'}</span>
                      <div className="text-[12px] text-[#3373b5]">{l.itemDescription}</div>
                    </td>
                    <td className="whitespace-nowrap">{formatSoLineLength(l as never)}</td>
                    <td className="whitespace-nowrap">
                      {num(l.drumQuantity) > 0 && num(l.cuttingLengthMeters) > 0
                        ? `${num(l.drumQuantity)} × ${num(l.cuttingLengthMeters).toLocaleString()} m${l.drumType ? ` · ${l.drumType}` : ''}`
                        : 'Planned by Energya'}
                    </td>
                    <td className="text-right tabular-nums">{l.lineAmount != null ? money(l.lineAmount, selected.currency || 'USD') : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <SalesOrderFormPanel
            key={selected.id}
            orderId={selected.id}
            soNumber={selected.salesOrderNumber}
            isCustomer
            confirmed={String(selected.status).toUpperCase() === 'CONFIRMED'}
            formDetails={(selected.formDetails as Record<string, string>) || {}}
            documentApprovedAt={selected.documentApprovedAt || null}
            token={jwtToken}
            onChanged={(m) => {
              flash(m);
              void load();
            }}
          />
        </section>
      )}

      <MessageNotice message={toast} onClose={() => setToast(null)} testId="orders-notice" />
    </div>
  );
};

function ReleaseTrack({ order }: { order: CustomerOrderTrackingRow }) {
  return (
    <ol className="grid grid-cols-2 gap-2 md:grid-cols-5" aria-label="Order release track" data-testid="customer-order-release-track">
      {RELEASE_TRACK.map((step, i) => {
        const st = releaseTrackState(order, i);
        return (
          <li
            key={step.title}
            className={`p-3 text-[12px] ${st === 'done' ? 'border border-[#0050a2] bg-[#eef4fa]' : st === 'now' ? 'border-2 border-[#f05335] bg-white' : 'border border-[#ccdcec] bg-white'}`}
          >
            <div className="flex items-center justify-between gap-2">
              <strong className="text-[13px]">{i + 1}. {step.title}</strong>
              <span className={`eq-chip ${st === 'done' ? 'bg-[#0050a2] text-white' : st === 'now' ? 'bg-[#fcddd7] text-black' : 'bg-[#eef4fa] text-black'}`}>
                {st === 'done' ? 'Done' : st === 'now' ? 'Now' : 'Upcoming'}
              </span>
            </div>
            <p className="mt-1 text-[#3373b5]">{step.text}</p>
          </li>
        );
      })}
    </ol>
  );
}

export default CustomerOrdersPage;
