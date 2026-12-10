import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Anchor, Container, Package, RefreshCw, Ship, Truck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../ui/PageHeader';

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

const STATUS_LABEL: Record<Overview['dispatch'][number]['dispatchStatus'], { label: string; cls: string }> = {
  READY_TO_BOOK: { label: 'Ready to book', cls: 'bg-[#e6f4ea] text-[#0f5a24] border-[#c6e6c6]' },
  CONTAINER_PLAN_MISSING: { label: 'Container plan missing', cls: 'bg-[#fef1ee] text-[#9e2e19] border-[#f69380]' },
  AWAITING_PRODUCTION_RELEASE: { label: 'Awaiting production release', cls: 'bg-[#eef4fa] text-[#002f60] border-[#99b9da]' },
};

type Tab = 'dispatch' | 'studies' | 'rates' | 'drums';

const Kpi: React.FC<{ label: string; value: number | string; icon: React.ElementType; tone?: 'orange' }> = ({ label, value, icon: Icon, tone }) => (
  <div className={`eq-card px-4 py-3 ${tone === 'orange' ? 'border-s-4 border-s-[#f05335]' : 'border-s-4 border-s-[#0050a2]'}`}>
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] uppercase tracking-[0.1em] text-[#3373b5]">{label}</span>
      <Icon className="h-4 w-4 text-[#0050a2]" aria-hidden />
    </div>
    <p className="mt-1 text-[26px] font-semibold tabular-nums text-[#002f60]">{value}</p>
  </div>
);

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
    <div className="space-y-5" data-testid="logistics-workspace">
      <PageHeader
        title="Logistics & dispatch"
        description="Turn released orders and their 3D container plans into bookings. Freight rates (DAP / CIF) and the drum master are read live from PostgreSQL."
        actions={
          <button type="button" className="eq-btn2" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
          </button>
        }
        className="mb-0"
      />
      {error && <div role="alert" className="border border-[#f05335] bg-[#fef1ee] px-3 py-2 text-[14px] text-[#9e2e19]">{error}</div>}

      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Ready to book" value={data.counts.readyToBook} icon={Ship} tone="orange" />
          <Kpi label="Plan missing" value={data.counts.planMissing} icon={Container} tone="orange" />
          <Kpi label="In production release" value={data.counts.awaitingRelease} icon={Truck} />
          <Kpi label="Container studies" value={data.counts.containerStudies} icon={Container} />
          <Kpi label="Drums in master" value={data.counts.drums} icon={Package} />
          <Kpi label="Freight rates" value={data.counts.freightRates} icon={Anchor} />
        </div>
      )}

      <div role="tablist" aria-label="Logistics sections" className="eq-tabs flex flex-wrap bg-white border border-[#ccdcec]">
        {(
          [
            ['dispatch', 'Dispatch queue'],
            ['studies', 'Container studies'],
            ['rates', 'Freight rates (DAP / CIF)'],
            ['drums', 'Drum master'],
          ] as Array<[Tab, string]>
        ).map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>

      {!data && !error && <p className="eq-muted">Loading…</p>}

      {data && tab === 'dispatch' && (
        <section className="eq-card p-0 overflow-x-auto" aria-label="Dispatch queue">
          <table className="eq-table min-w-[980px]">
            <thead>
              <tr>
                <th>Sales order</th>
                <th>Customer</th>
                <th>Incoterm · ship to</th>
                <th>Requested</th>
                <th>Container plan</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.dispatch.length === 0 ? (
                <tr>
                  <td colSpan={7} className="eq-muted">No order has reached production release yet. Released orders appear here with their container plan.</td>
                </tr>
              ) : (
                data.dispatch.map((d) => (
                  <tr key={d.salesOrderId}>
                    <td className="font-semibold tabular-nums">{d.salesOrderNumber}</td>
                    <td>{d.customerName}</td>
                    <td>{[d.incoterms, d.shipTo].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="tabular-nums">{d.requestedDeliveryDate ? new Date(d.requestedDeliveryDate).toLocaleDateString() : '—'}</td>
                    <td>
                      {d.containerStudy ? (
                        <>
                          <div className="font-semibold">{d.containerStudy.containerTypes || `${d.containerStudy.containerCount} containers`}</div>
                          <div className="eq-muted">
                            {d.containerStudy.studyNumber} · {d.containerStudy.drums} drums
                            {d.containerStudy.avgWeightUtilizationPct != null ? ` · ${d.containerStudy.avgWeightUtilizationPct}% weight` : ''}
                          </div>
                        </>
                      ) : (
                        <span className="eq-muted">No container study</span>
                      )}
                    </td>
                    <td>
                      <span className={`border px-2 py-0.5 text-[11px] font-bold ${STATUS_LABEL[d.dispatchStatus].cls}`}>{STATUS_LABEL[d.dispatchStatus].label}</span>
                    </td>
                    <td className="whitespace-nowrap">
                      <div className="flex gap-1.5">
                        <button type="button" className="eq-btn2 !min-h-[34px] !py-1 !text-[12px]" onClick={() => openOrder(d.salesOrderId)}>
                          Order release
                        </button>
                        {d.inquiryId && (
                          <button type="button" className="eq-btn !min-h-[34px] !py-1 !text-[12px]" onClick={() => openInquiry(d.inquiryId!)}>
                            {d.containerStudy ? 'View container plan' : 'Plan containers'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {data && tab === 'studies' && (
        <section className="eq-card p-0 overflow-x-auto" aria-label="Container studies">
          <table className="eq-table min-w-[980px]">
            <thead>
              <tr>
                <th>Study</th>
                <th>Inquiry · customer</th>
                <th>Containers</th>
                <th>Drums</th>
                <th>Loaded</th>
                <th>Weight use</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.containerStudies.length === 0 ? (
                <tr>
                  <td colSpan={8} className="eq-muted">No container study yet. Studies are created from an inquiry (step 3 · Container study).</td>
                </tr>
              ) : (
                data.containerStudies.map((s) => (
                  <tr key={s.id}>
                    <td className="font-semibold tabular-nums">{s.studyNumber}</td>
                    <td>
                      {s.inquiryNumber || '—'}
                      <div className="eq-muted">{s.customerName || ''}</div>
                    </td>
                    <td>{s.containerTypes || '—'}</td>
                    <td className="tabular-nums">{s.drums}</td>
                    <td className="tabular-nums">{s.loadedWeightKg ? `${Math.round(s.loadedWeightKg).toLocaleString()} kg` : '—'}</td>
                    <td className="tabular-nums">{s.avgWeightUtilizationPct != null ? `${s.avgWeightUtilizationPct}%` : '—'}</td>
                    <td>
                      <span className="border border-[#99b9da] bg-[#eef4fa] px-2 py-0.5 text-[11px] font-bold text-[#002f60]">{s.status}</span>
                    </td>
                    <td>
                      <button type="button" className="eq-btn2 !min-h-[34px] !py-1 !text-[12px]" onClick={() => openInquiry(s.inquiryId)}>
                        Open 3D study
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {data && tab === 'rates' && (
        <section className="eq-card p-0 overflow-x-auto" aria-label="Freight rates">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-3">
            <h2 className="eq-h2">Customer shipping cost rates</h2>
            <button type="button" className="eq-btn2" onClick={() => navigate('/internal/master-data?tab=shipping')}>
              Manage rates in Master Data
            </button>
          </header>
          <table className="eq-table min-w-[760px]">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Delivery point</th>
                <th>Incoterm</th>
                <th>Container</th>
                <th>Amount</th>
                <th>Effective from</th>
              </tr>
            </thead>
            <tbody>
              {data.freightRates.length === 0 ? (
                <tr>
                  <td colSpan={6} className="eq-muted">No active freight rate.</td>
                </tr>
              ) : (
                data.freightRates.map((r) => (
                  <tr key={r.id}>
                    <td>{r.customerName || '—'}</td>
                    <td>{r.deliveryPoint}</td>
                    <td>{r.incoterm || '—'}</td>
                    <td>{r.containerType}</td>
                    <td className="tabular-nums">{r.amount == null ? '—' : `${r.currency} ${r.amount.toLocaleString()}`}</td>
                    <td className="tabular-nums">{new Date(r.effectiveFrom).toLocaleDateString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {data && tab === 'drums' && (
        <section className="eq-card p-0" aria-label="Drum master">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-3">
            <h2 className="eq-h2">Drum master · {data.counts.drums} drums</h2>
            <button type="button" className="eq-btn2" onClick={() => navigate('/internal/master-data?tab=drums')}>
              Open drum master
            </button>
          </header>
          <table className="eq-table">
            <thead>
              <tr>
                <th>Drum type</th>
                <th>Active drums</th>
              </tr>
            </thead>
            <tbody>
              {data.drumTypes.map((d) => (
                <tr key={d.drumType}>
                  <td>{d.drumType}</td>
                  <td className="tabular-nums">{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="eq-card border-dashed px-4 py-3" aria-label="External integration">
        <h2 className="eq-h2">Carrier booking & shipping documents</h2>
        <p className="mt-1 text-[13px] text-[#3373b5]">
          External integration — not connected. Bookings, bills of lading and packing lists are issued in D365 F&amp;O / by the forwarder until the
          integration is live; this workspace does not show sample shipments.
        </p>
      </section>
    </div>
  );
};
