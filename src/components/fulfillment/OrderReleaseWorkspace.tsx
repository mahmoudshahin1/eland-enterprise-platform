import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CableMarks } from '../quotation-flow/CableMarks';
import { SalesOrderRevisionsPanel } from '../sales-order-revisions/SalesOrderRevisionsPanel';
import { SalesOrderRevisionMarks } from '../sales-order-revisions/SalesOrderRevisionMarks';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { liveTopics } from '../../domain/liveTopics';
import { RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { PageHeader } from '../ui/PageHeader';
import { OrderJourneyBar } from '../ui/OrderJourneyBar';
import { RELEASE_STAGES, RELEASE_STAGE_LABEL, formatDuration, type ReleaseStage } from '../../domain/salesOrderRelease';
import {
  fetchRelease,
  fetchReleaseQueue,
  releaseFinance,
  releaseTechnical,
  returnStage,
  savePo,
  validatePo,
  type ReleaseDetail,
  type ReleaseQueue,
} from '../../services/orderReleaseApiService';
import { FinanceReleasePanel, PoReviewPanel, ProductionReleasePanel } from './OrderReleaseStagePanels';

const JOURNEY = [
  { title: 'Inquiry & cables', subtitle: 'Sales' },
  { title: 'Technical & costing', subtitle: 'Technical Office' },
  { title: 'Quotation approval', subtitle: 'Sales manager' },
  { title: 'Customer decision', subtitle: 'Customer' },
  { title: 'PO review', subtitle: 'Sales' },
  { title: 'Finance release', subtitle: 'Finance' },
  { title: 'Production release', subtitle: 'Plant' },
];
const JOURNEY_INDEX: Record<ReleaseStage, number> = { PO_VALIDATION: 5, FINANCIAL_RELEASE: 6, TECHNICAL_RELEASE: 7, RELEASED: 8 };
const ACTION_LABEL: Record<string, string> = {
  STARTED: 'Release started',
  PREFILL_PO: 'PO number pre-filled',
  SAVE_PO: 'PO details saved',
  VALIDATE_PO: 'PO validated',
  FINANCE_RELEASE: 'Financial release',
  TECHNICAL_RELEASE: 'Production release',
  RETURN: 'Returned',
};
const money = (n: number | null, cur: string) => (n == null ? '—' : `${cur} ${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`);

/** /internal/order-release — sales order release after the customer accepts: PO review → Finance → Production. */
export default function OrderReleaseWorkspace({ initialStage }: { initialStage?: ReleaseStage }) {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const [searchParams] = useSearchParams();
  const stageParam = searchParams.get('stage') as ReleaseStage | null;
  const [stage, setStage] = useState<ReleaseStage>(
    initialStage || (stageParam && (RELEASE_STAGES as readonly string[]).includes(stageParam) ? stageParam : 'PO_VALIDATION')
  );
  const [queue, setQueue] = useState<ReleaseQueue | null>(null);
  // Deep link: ?order=<salesOrderId> opens that order's release panel directly (Sales drawer, Logistics, notifications).
  const [selected, setSelected] = useState<string | null>(searchParams.get('order'));
  const [detail, setDetail] = useState<ReleaseDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    if (!token) return;
    try {
      setQueue(await fetchReleaseQueue(token));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [token]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    if (!selected || !token) return setDetail(null);
    setDetail(null);
    fetchRelease(token, selected).then(
      (d) => {
        setDetail(d);
        setStage(d.release.stage);
      },
      (e) => setError((e as Error).message)
    );
  }, [selected, token]);

  // Live refresh (item 8): the queue follows every order change; the open order reloads in place (no blank panel,
  // the stage tab stays where the user put it). A reply for an order no longer open is dropped.
  const openOrder = useRef(selected);
  openOrder.current = selected;
  const reloadDetail = useCallback(async () => {
    const id = openOrder.current;
    if (!id || !token) return;
    try {
      const next = await fetchRelease(token, id);
      if (openOrder.current === id) setDetail(next);
    } catch {
      /* the next change or the Refresh button tries again */
    }
  }, [token]);
  useLiveRefresh([liveTopics.orders], () => void loadQueue(), { enabled: Boolean(token), paused: busy });
  useLiveRefresh(selected ? [liveTopics.order(selected)] : [], () => void reloadDetail(), { enabled: Boolean(token && selected), paused: busy });

  const run = async (label: string, fn: () => Promise<ReleaseDetail>) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await fn();
      setDetail(next);
      setNotice(label);
      await loadQueue();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const caps = queue?.capabilities;
  const rows = (queue?.rows || []).filter((r) => r.stage === stage);
  const id = detail?.salesOrder.id || '';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Order release"
        description="After the customer accepts: check the PO, release financially, then hand over to production planning. Every step and override is kept in the audit trail."
        actions={
          <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={() => void loadQueue()}>
            <RefreshCw size={14} aria-hidden /> Refresh
          </button>
        }
        className="mb-0"
      />
      {error ? <div role="alert" className="border border-[#f05335] bg-[#fdeeea] px-3 py-2 text-[14px]">{error}</div> : null}
      {notice ? <div role="status" className="border border-[#99b9da] bg-[#eef4fa] px-3 py-2 text-[14px]">{notice}</div> : null}

      <div role="tablist" aria-label="Release stage" className="eq-tabs flex flex-wrap gap-0 border-b border-[#ccdcec]">
        {RELEASE_STAGES.map((s) => (
          <button
            key={s}
            role="tab"
            type="button"
            aria-selected={stage === s}
            onClick={() => {
              setStage(s);
              setSelected(null);
            }}
            className={`px-4 py-2 text-[14px] border-b-2 -mb-px ${stage === s ? 'border-[#f05335] text-[#002f60] font-semibold' : 'border-transparent text-[#3373b5]'}`}
          >
            {RELEASE_STAGE_LABEL[s]} <span className="tabular-nums">({queue?.counts?.[s] ?? 0})</span>
          </button>
        ))}
      </div>

      {!selected ? (
        <section className="eq-card p-0 overflow-x-auto">
          <table className="eq-table min-w-[760px]">
            <thead>
              <tr><th>Sales order</th><th>Customer</th><th>Value</th><th>Quantity</th><th>Owner</th><th>In stage</th><th /></tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={7} className="eq-muted">{queue ? 'Nothing waiting in this stage.' : 'Loading…'}</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.salesOrderId}>
                    <td className="font-semibold">{r.salesOrderNumber}<SalesOrderRevisionMarks salesOrderNumber={r.salesOrderNumber} revisionNo={r.revisionNo} amendmentPending={r.amendmentPending} />{r.returnedReason ? <div className="eq-muted">Returned: {r.returnedReason}</div> : null}</td>
                    <td>{r.customerName}</td>
                    <td className="tabular-nums">{money(r.totalValue, r.currency)}</td>
                    <td className="tabular-nums">{r.totalQuantityKm ?? '—'} km · {r.lineCount} lines</td>
                    <td>{r.owner}</td>
                    <td>
                      <span className={`eq-chip ${r.late ? 'bg-[#f05335] text-black' : 'bg-[#eef4fa] text-[#002f60]'}`}>
                        {formatDuration(r.hoursInStage)}{r.late ? ' · late' : ''}
                      </span>
                    </td>
                    <td><button type="button" className="eq-btn3" onClick={() => setSelected(r.salesOrderId)}>Open</button></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      ) : !detail ? (
        <p className="eq-muted">Loading order…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="eq-btn3" onClick={() => setSelected(null)}>← Back to queue</button>
            <h2 className="eq-h2">{detail.salesOrder.salesOrderNumber} · {detail.salesOrder.customerName}</h2>
            {(detail.salesOrder as { inquiryId?: string | null }).inquiryId && (
              <a
                className="eq-btn2 ms-auto"
                href={`/internal/quotations?inquiry=${encodeURIComponent((detail.salesOrder as { inquiryId?: string }).inquiryId as string)}&tab=workflow`}
              >
                Workflow &amp; lifecycle
              </a>
            )}
            <span className={`eq-chip ${detail.release.late ? 'bg-[#f05335] text-black' : 'bg-[#eef4fa] text-[#002f60]'}`}>
              {detail.release.stageLabel} · {formatDuration(detail.release.hoursInStage)}
              {detail.release.targetHours ? ` of ${detail.release.targetHours} h target` : ''}
            </span>
          </div>
          <SalesOrderRevisionsPanel token={token} salesOrder={detail.salesOrder.id} />
          <OrderJourneyBar
            steps={JOURNEY}
            current={JOURNEY_INDEX[detail.release.stage]}
            description={`Now with ${detail.release.owner}.`}
            note={detail.release.returnedReason ? `Returned: ${detail.release.returnedReason}` : undefined}
          />
          {detail.release.stage === 'PO_VALIDATION' ? (
            <PoReviewPanel
              detail={detail}
              canAct={!!caps?.po}
              busy={busy}
              onSave={(po) => run('PO details saved.', () => savePo(token, id, po))}
              onValidate={(po, reason) => run('PO validated and sent to Finance.', () => validatePo(token, id, po, reason))}
              onReturn={(reason) => run('Returned.', () => returnStage(token, id, reason))}
            />
          ) : detail.release.stage === 'FINANCIAL_RELEASE' ? (
            <FinanceReleasePanel
              detail={detail}
              canAct={!!caps?.finance}
              busy={busy}
              onRelease={(reason) => run('Released financially; production planning has it now.', () => releaseFinance(token, id, reason))}
              onReturn={(reason) => run('Returned to PO review.', () => returnStage(token, id, reason))}
            />
          ) : detail.release.stage === 'TECHNICAL_RELEASE' ? (
            <>
            {detail.salesOrder.inquiryId && <CableMarks token={token} inquiryId={detail.salesOrder.inquiryId} />}
            <ProductionReleasePanel
              detail={detail}
              canAct={!!caps?.technical}
              busy={busy}
              onRelease={(body) => run('Released to production.', () => releaseTechnical(token, id, body))}
              onReturn={(reason) => run('Returned to Finance.', () => returnStage(token, id, reason))}
            />
            </>
          ) : (
            <section className="eq-card p-4 flex flex-col gap-2">
              <h3 className="eq-h2">Released to production{detail.release.releasedAt ? ` on ${new Date(detail.release.releasedAt).toLocaleDateString()}` : ''}</h3>
              <table className="eq-table">
                <thead><tr><th>Work order</th><th>Cable</th><th>Quantity</th><th>Drums</th><th>Planned finish</th></tr></thead>
                <tbody>
                  {detail.release.workOrders.map((w) => (
                    <tr key={w.workOrder}>
                      <td className="tabular-nums">{w.workOrder}</td>
                      <td>{w.description}</td>
                      <td className="tabular-nums">{w.quantity ?? '—'} {w.quantityUom}</td>
                      <td>{w.drums || '—'}</td>
                      <td>{w.plannedFinish ? new Date(w.plannedFinish).toLocaleDateString() : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <section className="eq-card p-4">
            <h3 className="eq-h2 mb-2">Stage history</h3>
            <ol className="flex flex-col gap-1.5 text-[14px]">
              {detail.release.events.map((ev) => (
                <li key={ev.id} className="flex flex-wrap gap-x-2">
                  <span className="tabular-nums text-[#3373b5]">{new Date(ev.createdAt).toLocaleString()}</span>
                  <span className="font-semibold">{ACTION_LABEL[ev.action] || ev.action}</span>
                  {ev.overridden ? <span className="eq-chip bg-[#f05335] text-black">override</span> : null}
                  <span>{ev.actorName || 'system'}</span>
                  {ev.note ? <span className="eq-muted">— {ev.note}</span> : null}
                </li>
              ))}
            </ol>
          </section>
        </div>
      )}
    </div>
  );
}
