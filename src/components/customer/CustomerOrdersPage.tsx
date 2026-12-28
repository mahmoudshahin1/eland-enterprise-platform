import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { quotationRef } from '../../domain/documentNumbers';
import { CheckCircle2, Clock, Package, AlertTriangle, FileText } from 'lucide-react';
import { CableFace } from '../ui/art3d/CableFace';
import { MessageNotice } from '../ui/NoticeDialog';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import {
  fetchCustomerOrderTracking,
  type CustomerOrderTrackingRow,
  type CustomerStatementRow,
} from '../../services/customerPortalApiService';
import { fetchV2QuotationDocument } from '../../services/v2QuotationApiService';
import { formatSoLineLength } from '../../domain/salesOrderLineLength';
import { CustomerPageHero } from './CustomerPageHero';
import { CUSTOMER_HOME_PATH, customerInquiryDetailPath } from '../../app/shellRoutes';
import { exportRowsToExcel } from '../../utils/exportRowsToExcel';
import { SalesOrderFormPanel } from '../common/SalesOrderFormPanel';
import { TABLE_PHONE_ROWS } from '../ui/Table';
import { Badge, Button, Card, Table, TBody, Tabs, Td, Th, THead, Tr } from '../ui';
import { customerOrderProgress, customerOrderStatusLabel, type CustomerOrdersTab } from './customerOrdersModel';
import { customerOrderLook, day, itemsSummary, lineCountLabel, money, num } from './customerOrderFormat';
import { CustomerStats } from './CustomerStats';
import { OrderProductionTab, OrderReleaseTrack, OrderShipmentsTab, OrderStatementTab } from './CustomerOrderTabs';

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

export const CustomerOrdersPage: React.FC<{ initialFilter?: 'ALL' | 'DRAFT' | 'CONFIRMED' }> = ({ initialFilter = 'ALL' }) => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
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

  return (
    <div className="space-y-4" data-testid="customer-orders-page">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Sales orders' }]}
        title="Sales orders"
        subtitle="Draft orders await Sales confirmation. Confirmed orders are released for production planning. Amounts are the grand total."
        actions={
          <>
            <Link to="/customer/products" className="eq-btn">+ New inquiry</Link>
            <Link to="/customer/support" className="eq-btn2"><AlertTriangle className="h-4 w-4" aria-hidden /> Report an issue</Link>
            <Link to="/customer/documents" className="eq-btn2"><FileText className="h-4 w-4" aria-hidden /> Documents</Link>
          </>
        }
      />

      <CustomerStats
        label="Order counts"
        stats={([
          ['ALL', 'All', counts.all, Package, 'info', undefined],
          ['DRAFT', 'Awaiting confirmation', counts.draft, Clock, 'copper', 'so-awaiting'],
          ['CONFIRMED', 'Confirmed', counts.confirmed, CheckCircle2, 'done', 'so-confirmed'],
        ] as const).map(([id, label, value, icon, tone, tour]) => ({
          id,
          label,
          value,
          icon,
          tone,
          tour,
          pressed: filter === id,
          onClick: () => {
            setFilter(id);
            setTab('orders');
          },
        }))}
      />

      <Tabs label="Orders sections" items={TABS} activeId={tab} onChange={(id) => setTab(id as CustomerOrdersTab)} />

      {error && <p role="alert" className="rounded-field border border-error-500 bg-error-50 px-3 py-2 text-[13px] text-error-600">{error}</p>}
      {loading && <p className="eq-muted">Loading your orders…</p>}

      {!loading && tab === 'orders' && (
        <div className="space-y-3" data-testid="customer-orders-table">
          <Card>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="eq-input w-full flex-1 max-sm:basis-full sm:w-auto sm:min-w-[240px]"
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
              <Button variant="secondary" onClick={exportExcel} disabled={!visible.length}>
                Export Excel
              </Button>
            </div>
          </Card>
          {visible.length === 0 ? (
            <Card>
              <p className="eq-muted py-4 text-center">
                No sales orders yet. An order appears here when you accept a quotation and Sales creates it.
              </p>
            </Card>
          ) : (
            <Table raised minWidth={1000} className={TABLE_PHONE_ROWS}>
              <THead>
                <tr>
                  <Th>Sales order #</Th>
                  <Th>Project · inquiry</Th>
                  <Th>Order specs &amp; line items</Th>
                  <Th numeric>Total amount</Th>
                  <Th>Order status</Th>
                  <Th>Progress</Th>
                  <Th>Order / delivery</Th>
                </tr>
              </THead>
              <TBody>
                {visible.map((o) => {
                  const pct = customerOrderProgress(o);
                  const look = customerOrderLook(o);
                  return (
                    <Tr key={o.id} tone={look.row} className={selected?.id === o.id ? 'outline outline-2 outline-brand-500' : ''}>
                      <Td data-label="Sales order #">
                        <button type="button" className="eq-row-no hover:underline" onClick={() => setSelectedId(o.id)}>
                          {o.salesOrderNumber}
                        </button>
                      </Td>
                      <Td data-label="Project · inquiry" className="break-words">
                        {o.projectName ? <span className="block">{o.projectName}</span> : null}
                        {o.inquiryId ? (
                          <Link className="eq-link" to={customerInquiryDetailPath(o.inquiryId)}>
                            {o.inquiryNumber || 'Open inquiry'}
                          </Link>
                        ) : (
                          '—'
                        )}
                        <span className="block text-[13px] text-muted">PO ref: {o.customerReference || '—'}</span>
                      </Td>
                      <Td data-label="Order specs" className="break-words">
                        {itemsSummary(o)}
                        <span className="block text-[13px] text-muted">{lineCountLabel((o.lines || []).length)}</span>
                      </Td>
                      <Td data-label="Total amount" numeric className="whitespace-nowrap font-semibold">{money(o.grandTotal, o.currency || 'USD')}</Td>
                      <Td data-label="Order status">
                        <Badge tone={look.badge}>{customerOrderStatusLabel(o)}</Badge>
                      </Td>
                      <Td data-label="Progress" className="min-w-[110px]">
                        <span className="block h-2 overflow-hidden rounded-chip bg-line" aria-hidden>
                          <span className="block h-2 rounded-chip bg-brand-500" style={{ width: `${pct}%` }} />
                        </span>
                        <span className="mt-1 block text-[13px]">{pct}%</span>
                      </Td>
                      <Td data-label="Order / delivery" className="whitespace-nowrap text-[13px]">
                        Order {day(o.createdAt)}
                        <br />
                        Delivery {day(o.requestedDeliveryDate)}
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </div>
      )}

      {!loading && tab === 'prod' && <OrderProductionTab orders={orders} selected={selected} onSelect={setSelectedId} />}
      {!loading && tab === 'ship' && <OrderShipmentsTab orders={orders} />}
      {!loading && tab === 'stmt' && <OrderStatementTab statement={statement} />}

      {tab === 'orders' && selected && (
        <section className="space-y-4" data-testid="customer-order-selected">
          <Card
            title={`Selected order ${selected.salesOrderNumber}`}
            subtitle={`${selected.inquiryNumber || '—'} · PO ref ${selected.customerReference || '—'} · ${lineCountLabel((selected.lines || []).length)} · ${money(selected.grandTotal, selected.currency || 'USD')}`}
          >
            <div className="mb-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => openOrderPdf(selected)}>Order confirmation (PDF)</Button>
              {selected.commercialOffer && (
                <Button variant="secondary" size="sm" onClick={() => openOffer(selected)}>
                  Commercial offer {quotationRef(selected.commercialOffer as never)}
                </Button>
              )}
              <Button variant="tertiary" size="sm" onClick={() => setTab('prod')}>Production progress</Button>
              <Button variant="tertiary" size="sm" onClick={() => setTab('ship')}>Shipments</Button>
              <Button variant="tertiary" size="sm" onClick={() => navigate('/customer/documents')}>Documents</Button>
            </div>
            <div className="eq-stack-phone eq-stack-plain -mx-[18px] overflow-x-auto max-sm:mx-0" data-testid="customer-order-lines">
              <table className="eq-table min-w-[640px] max-sm:!block max-sm:!min-w-0 max-sm:[&_td]:!h-auto max-sm:[&_td]:!px-0 max-sm:[&_td]:!whitespace-normal">
                <thead>
                  <tr>
                    <Th>Line</Th>
                    <Th>Cable</Th>
                    <Th numeric>Ordered length</Th>
                    <Th>Drums × cutting</Th>
                    <Th numeric>Amount</Th>
                  </tr>
                </thead>
                <tbody>
                  {(selected.lines || []).map((l) => (
                    <tr key={l.lineNumber}>
                      <Td data-label="Line">{l.lineNumber}</Td>
                      <Td data-label="Cable" className="break-words">
                        <span className="flex items-center gap-2.5">
                          <CableFace description={l.itemDescription} size={32} />
                          <span className="min-w-0">
                            <b className="font-semibold">{l.materialNumber || '—'}</b>
                            <span className="block text-[13px] text-muted">{l.itemDescription}</span>
                          </span>
                        </span>
                      </Td>
                      <Td data-label="Ordered length" numeric className="whitespace-nowrap">{formatSoLineLength(l as never)}</Td>
                      <Td data-label="Drums × cutting" className="whitespace-nowrap">
                        {num(l.drumQuantity) > 0 && num(l.cuttingLengthMeters) > 0
                          ? `${num(l.drumQuantity)} × ${num(l.cuttingLengthMeters).toLocaleString()} m${l.drumType ? ` · ${l.drumType}` : ''}`
                          : 'Planned by Energya'}
                      </Td>
                      <Td data-label="Amount" numeric className="whitespace-nowrap font-semibold">{l.lineAmount != null ? money(l.lineAmount, selected.currency || 'USD') : '—'}</Td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <OrderReleaseTrack order={selected} />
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
