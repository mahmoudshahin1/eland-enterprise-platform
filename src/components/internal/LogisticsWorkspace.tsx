import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Anchor, Clock, Container, Package, RefreshCw, Ship, TriangleAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, PageHeader, RowNumber, StatCard, Table, Tabs, TBody, Td, Th, THead, Tr, rowTone, type BadgeTone } from '../ui';

type StudySummary = {
  id: string;
  studyNumber: string;
  inquiryId: string;
  inquiryNumber: string | null;
  customerName: string | null;
  status: string;
  stuffingMethod: string;
  region: string;
  containerCount: number;
  containerTypes: string | null;
  drums: number;
  loadedWeightKg: number;
  avgWeightUtilizationPct: number | null;
  calculatedAt: string | null;
};

type Overview = {
  pricesHidden?: boolean;
  counts: { readyToBook: number; planMissing: number; awaitingRelease: number; containerStudies: number; drums: number; freightRates: number };
  dispatch: Array<{
    salesOrderId: string;
    salesOrderNumber: string;
    customerName: string;
    inquiryId: string | null;
    incoterms: string | null;
    shipTo: string | null;
    requestedDeliveryDate: string | null;
    stage: string;
    dispatchStatus: 'READY_TO_BOOK' | 'CONTAINER_PLAN_MISSING' | 'AWAITING_PRODUCTION_RELEASE';
    containerStudy: StudySummary | null;
  }>;
  containerStudies: StudySummary[];
  drumTypes: Array<{ drumType: string; count: number }>;
  freightRates: Array<{
    id: string;
    customerName: string | null;
    deliveryPoint: string;
    incoterm: string | null;
    containerType: string;
    amount: number | null;
    currency: string;
    effectiveFrom: string;
  }>;
};

type DispatchStatus = Overview['dispatch'][number]['dispatchStatus'];
const DISPATCH_STATUS: Record<DispatchStatus, { label: string; tone: BadgeTone }> = {
  READY_TO_BOOK: { label: 'Ready to book', tone: 'success' },
  CONTAINER_PLAN_MISSING: { label: 'Container plan missing', tone: 'warning' },
  AWAITING_PRODUCTION_RELEASE: { label: 'Awaiting production release', tone: 'info' },
};
const dispatchRowTone = (status: DispatchStatus) => rowTone({ done: status === 'READY_TO_BOOK', waiting: status === 'CONTAINER_PLAN_MISSING', active: true });

const STUDY_TONE: Record<string, BadgeTone> = { DRAFT: 'warning', VALIDATED: 'info', CONFIRMED: 'success' };
const studyRowTone = (status: string) => rowTone({ waiting: status === 'DRAFT', active: status === 'VALIDATED', done: status === 'CONFIRMED' });
const plainWord = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
const shortDate = (at: string) => new Date(at).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

type Tab = 'dispatch' | 'studies' | 'rates' | 'drums';
const TABS: Array<{ id: Tab; label: string; count: (d: Overview) => number }> = [
  { id: 'dispatch', label: 'Dispatch queue', count: (d) => d.dispatch.length },
  { id: 'studies', label: 'Container studies', count: (d) => d.containerStudies.length },
  { id: 'rates', label: 'Freight rates (DAP / CIF)', count: (d) => d.freightRates.length },
  { id: 'drums', label: 'Drum master', count: (d) => d.counts.drums },
];
/** A table that stands inside a card: the card already draws the frame. */
const IN_CARD = 'mt-3 !border-0 !shadow-none';

/**
 * /internal/logistics — Logistics & Dispatch (rc6). Replaces the duplicate of the Production page with live data:
 * released orders and their 3D container plans, container studies, freight rates (DAP/CIF) and the drum master.
 */
export const LogisticsWorkspace: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>('dispatch');

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/logistics/overview', { headers: { Authorization: `Bearer ${jwtToken}` } });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
      setData(body as Overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The logistics overview could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const openInquiry = (inquiryId: string) => navigate(`/internal/quotations?inquiry=${encodeURIComponent(inquiryId)}`);
  const openOrder = (salesOrderId: string) => navigate(`/internal/order-release?order=${encodeURIComponent(salesOrderId)}`);

  return (
    <div className="space-y-4" data-testid="logistics-workspace">
      <PageHeader
        breadcrumbs={[{ label: 'Home', onClick: () => navigate('/internal') }, { label: 'Logistics & Dispatch' }]}
        title="Logistics & dispatch"
        description="Turn released orders and their 3D container plans into bookings. Freight rates (DAP / CIF) and the drum master are always the current ones."
        actions={
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
          </Button>
        }
        className="mb-0"
      />
      {error ? <ErrorState title={error} /> : null}

      {data ? (
        <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
          <StatCard size="compact" icon={Ship} tone="done" label="Ready to book" value={data.counts.readyToBook} />
          <StatCard size="compact" icon={TriangleAlert} tone="near" label="Plan missing" value={data.counts.planMissing} />
          <StatCard size="compact" icon={Clock} label="In production release" value={data.counts.awaitingRelease} />
          <StatCard size="compact" icon={Container} label="Container studies" value={data.counts.containerStudies} />
          <StatCard size="compact" icon={Package} tone="copper" label="Drums in master" value={data.counts.drums} />
          {data.pricesHidden ? null : <StatCard size="compact" icon={Anchor} tone="honey" label="Freight rates" value={data.counts.freightRates} />}
        </div>
      ) : null}

      <Tabs label="Logistics sections" items={TABS.filter((t) => t.id !== 'rates' || !data?.pricesHidden).map((t) => ({ id: t.id, label: data ? `${t.label} ${t.count(data)}` : t.label }))} activeId={tab} onChange={(id) => setTab(id as Tab)} />

      {!data && !error ? <LoadingState text="Loading…" /> : null}
      {data && tab === 'dispatch' ? <DispatchQueue rows={data.dispatch} onOrder={openOrder} onInquiry={openInquiry} /> : null}
      {data && tab === 'studies' ? <ContainerStudies rows={data.containerStudies} onInquiry={openInquiry} /> : null}
      {data && tab === 'rates' ? <FreightRates rows={data.freightRates} onManage={() => navigate('/internal/master-data?tab=shipping')} /> : null}
      {data && tab === 'drums' ? <DrumMaster total={data.counts.drums} rows={data.drumTypes} onOpen={() => navigate('/internal/master-data?tab=drums')} /> : null}

      <section className="rounded-panel border border-line bg-tint px-[18px] py-4" aria-label="External integration">
        <h2 className="eq-h2">Carrier booking & shipping documents</h2>
        <p className="mt-1 text-[14px] text-ink">
          External integration — not connected. Bookings, bills of lading and packing lists are issued in D365 F&amp;O / by the forwarder until the
          integration is live; this workspace does not show sample shipments.
        </p>
      </section>
    </div>
  );
};

const DispatchQueue: React.FC<{ rows: Overview['dispatch']; onOrder: (salesOrderId: string) => void; onInquiry: (inquiryId: string) => void }> = ({ rows, onOrder, onInquiry }) => (
  <section aria-label="Dispatch queue">
    <Card title="Dispatch queue" flushBody>
      {rows.length === 0 ? (
        <EmptyState title="No order has reached production release yet." hint="Released orders appear here with their container plan." className="m-4" />
      ) : (
        <Table raised className={IN_CARD} minWidth={1040}>
          <THead><Tr><Th>Sales order</Th><Th>Customer</Th><Th>Incoterm · ship to</Th><Th>Requested</Th><Th>Container plan</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
          <TBody>
            {rows.map((d) => (
              <Tr key={d.salesOrderId} tone={dispatchRowTone(d.dispatchStatus)}>
                <Td><RowNumber>{d.salesOrderNumber}</RowNumber></Td>
                <Td>{d.customerName}</Td>
                <Td>{[d.incoterms, d.shipTo].filter(Boolean).join(' · ') || '—'}</Td>
                <Td className="whitespace-nowrap">{d.requestedDeliveryDate ? shortDate(d.requestedDeliveryDate) : '—'}</Td>
                <Td>
                  {d.containerStudy ? (
                    <>
                      <span className="block font-semibold">{d.containerStudy.containerTypes || `${d.containerStudy.containerCount} containers`}</span>
                      <span className="block text-[12px] text-muted">
                        {d.containerStudy.studyNumber} · {d.containerStudy.drums} drums
                        {d.containerStudy.avgWeightUtilizationPct != null ? ` · ${d.containerStudy.avgWeightUtilizationPct}% weight` : ''}
                      </span>
                    </>
                  ) : (
                    <span className="text-muted">No container study</span>
                  )}
                </Td>
                <Td><Badge tone={DISPATCH_STATUS[d.dispatchStatus].tone}>{DISPATCH_STATUS[d.dispatchStatus].label}</Badge></Td>
                <Td className="whitespace-nowrap">
                  <span className="flex justify-end gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => onOrder(d.salesOrderId)}>Order release</Button>
                    {d.inquiryId ? <Button size="sm" variant="secondary" onClick={() => onInquiry(d.inquiryId!)}>{d.containerStudy ? 'View container plan' : 'Plan containers'}</Button> : null}
                  </span>
                </Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  </section>
);

const ContainerStudies: React.FC<{ rows: StudySummary[]; onInquiry: (inquiryId: string) => void }> = ({ rows, onInquiry }) => (
  <section aria-label="Container studies">
    <Card title="Container studies" flushBody>
      {rows.length === 0 ? (
        <EmptyState title="No container study yet." hint="Studies are created from an inquiry (step 3 · Container study)." className="m-4" />
      ) : (
        <Table raised className={IN_CARD} minWidth={1000}>
          <THead><Tr><Th>Study</Th><Th>Inquiry · customer</Th><Th>Containers</Th><Th numeric>Drums</Th><Th numeric>Loaded</Th><Th numeric>Weight use</Th><Th>Status</Th><Th><span className="sr-only">Open</span></Th></Tr></THead>
          <TBody>
            {rows.map((s) => (
              <Tr key={s.id} tone={studyRowTone(s.status)}>
                <Td><RowNumber>{s.studyNumber}</RowNumber></Td>
                <Td>{s.inquiryNumber || '—'}<span className="block text-[12px] text-muted">{s.customerName || ''}</span></Td>
                <Td>{s.containerTypes || '—'}</Td>
                <Td numeric>{s.drums}</Td>
                <Td numeric>{s.loadedWeightKg ? `${Math.round(s.loadedWeightKg).toLocaleString()} kg` : '—'}</Td>
                <Td numeric>{s.avgWeightUtilizationPct != null ? `${s.avgWeightUtilizationPct}%` : '—'}</Td>
                <Td><Badge tone={STUDY_TONE[s.status] ?? 'neutral'}>{plainWord(s.status)}</Badge></Td>
                <Td className="text-end"><Button size="sm" variant="secondary" onClick={() => onInquiry(s.inquiryId)}>Open 3D study</Button></Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  </section>
);

const FreightRates: React.FC<{ rows: Overview['freightRates']; onManage: () => void }> = ({ rows, onManage }) => (
  <section aria-label="Freight rates">
    <Card title="Customer shipping cost rates" action={<Button size="sm" variant="secondary" onClick={onManage}>Manage rates in Master Data</Button>} flushBody>
      {rows.length === 0 ? (
        <EmptyState title="No active freight rate." className="m-4" />
      ) : (
        <Table className={IN_CARD} minWidth={760}>
          <THead><Tr><Th>Customer</Th><Th>Delivery point</Th><Th>Incoterm</Th><Th>Container</Th><Th numeric>Amount</Th><Th>Effective from</Th></Tr></THead>
          <TBody>
            {rows.map((r) => (
              <Tr key={r.id}>
                <Td className="font-medium">{r.customerName || '—'}</Td>
                <Td>{r.deliveryPoint}</Td>
                <Td>{r.incoterm || '—'}</Td>
                <Td>{r.containerType}</Td>
                <Td numeric>{r.amount == null ? '—' : `${r.currency} ${r.amount.toLocaleString()}`}</Td>
                <Td className="whitespace-nowrap">{shortDate(r.effectiveFrom)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  </section>
);

const DrumMaster: React.FC<{ total: number; rows: Overview['drumTypes']; onOpen: () => void }> = ({ total, rows, onOpen }) => (
  <section aria-label="Drum master">
    <Card title={`Drum master · ${total} drums`} action={<Button size="sm" variant="secondary" onClick={onOpen}>Open drum master</Button>} flushBody>
      <Table className={IN_CARD}>
        <THead><Tr><Th>Drum type</Th><Th numeric>Active drums</Th></Tr></THead>
        <TBody>{rows.map((d) => <Tr key={d.drumType}><Td className="font-medium">{d.drumType}</Td><Td numeric>{d.count}</Td></Tr>)}</TBody>
      </Table>
    </Card>
  </section>
);
