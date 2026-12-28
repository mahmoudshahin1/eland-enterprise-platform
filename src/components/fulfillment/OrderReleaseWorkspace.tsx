import { Badge } from '../ui/Badge';
import { Table, THead, TBody, Tr, Th, Td } from '../ui/Table';
import { rowTone } from '../ui/rowTone';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CableMarks, mayReadCableMarks } from '../quotation-flow/CableMarks';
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
export default function OrderReleaseWorkspace({ initialStage, onOrderOpen }: { initialStage?: ReleaseStage; onOrderOpen?: (open: boolean) => void }) {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken || '';
  const [searchParams] = useSearchParams();
  const stageParam = searchParams.get('stage') as ReleaseStage | null;
  const [stage, setStage] = useState<ReleaseStage>(
    initialStage || (stageParam && (RELEASE_STAGES as readonly string[]).includes(stageParam) ? stageParam : 'PO_VALIDATION')
  );
  const [queue, setQueue] = useState<ReleaseQueue | null>(null);
  // Deep link: ?order=<salesOrderId> opens that order's release panel directly (Sales drawer, Logistics, notifications).
  const [selected, setSelected] = useState<string | null>(searchParams.get('order'));
  // The page keeps its queue-level tools off the screen while one order is open.
  useEffect(() => onOrderOpen?.(Boolean(selected)), [selected, onOrderOpen]);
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
  // Planning sees quantities only.
  const showMoney = caps?.money !== false;
  const rows = (queue?.rows || []).filter((r) => r.stage === stage);
  const id = detail?.salesOrder.id || '';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Order release"
        breadcrumbs={[{ label: 'Home' }, { label: 'Order Release' }]}
        description="After the customer accepts: check the PO, release financially, then hand over to production planning. Every step and override is kept in the audit trail."
        actions={
          <button type="button" className="eq-btn2 inline-flex items-center gap-1.5" onClick={() => void loadQueue()}>
            <RefreshCw size={14} aria-hidden /> Refresh
          </button>
        }
        className="mb-0"
      />
      {error ? <div role="alert" className="rounded-field border border-error-500 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600">{error}</div> : null}
      {notice ? <div role="status" className="rounded-field border border-line bg-brand-50 px-3.5 py-2.5 text-[14px] text-ink">{notice}</div> : null}

      <div role="tablist" aria-label="Release stage" className="eq-tabs flex flex-wrap gap-0 border-b border-line">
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
            className={`px-4 py-2 text-[14px] border-b-2 -mb-px ${stage === s ? 'border-brand-500 text-brand-500 font-semibold' : 'border-transparent text-muted'}`}
          >
            {RELEASE_STAGE_LABEL[s]} <span className="tabular-nums">({queue?.counts?.[s] ?? 0})</span>
          </button>
        ))}
      </div>

      {!selected ? (
        <Table raised minWidth={760}>
          <THead>
            <Tr><Th>Sales order</Th><Th>Customer</Th>{showMoney ? <Th numeric>Value</Th> : null}<Th>Quantity</Th><Th>Owner</Th><Th>In stage</Th><Th><span className="sr-only">Actions</span></Th></Tr>
          </THead>
          <TBody>
            {rows.length === 0 ? (
              <Tr><Td colSpan={showMoney ? 7 : 6}><span className="eq-muted">{queue ? 'Nothing waiting in this stage.' : 'Loading…'}</span></Td></Tr>
            ) : (
              rows.map((r) => (
                <Tr key={r.salesOrderId} tone={rowTone({ late: r.late, returned: Boolean(r.returnedReason) })}>
                  <Td><strong className="block font-semibold">{r.salesOrderNumber}</strong><SalesOrderRevisionMarks salesOrderNumber={r.salesOrderNumber} revisionNo={r.revisionNo} amendmentPending={r.amendmentPending} />{r.returnedReason ? <div className="text-returned">Returned: {r.returnedReason}</div> : null}</Td>
                  <Td>{r.customerName}</Td>
                  {showMoney ? <Td numeric>{money(r.totalValue, r.currency)}</Td> : null}
                  <Td>{r.totalQuantityKm ?? '—'} km · {r.lineCount} {r.lineCount === 1 ? 'line' : 'lines'}</Td>
                  <Td>{r.owner}</Td>
                  <Td>
                    <Badge tone={r.late ? 'late' : 'neutral'}>{formatDuration(r.hoursInStage)}{r.late ? ' · late' : ''}</Badge>
                  </Td>
                  <Td><button type="button" className="eq-btn2 !bg-tint" onClick={() => setSelected(r.salesOrderId)} aria-label={`Open ${r.salesOrderNumber}`}>Open</button></Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
      ) : !detail ? (
        <p className="eq-muted">Loading order…</p>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="eq-btn2" onClick={() => setSelected(null)}>← Back to queue</button>
            <h2 className="eq-h2">{detail.salesOrder.salesOrderNumber} · {detail.salesOrder.customerName}</h2>
            {(detail.salesOrder as { inquiryId?: string | null }).inquiryId && (
              <a
                className="eq-btn2 ms-auto"
                href={`/internal/quotations?inquiry=${encodeURIComponent((detail.salesOrder as { inquiryId?: string }).inquiryId as string)}&tab=workflow`}
              >
                Workflow &amp; lifecycle
              </a>
            )}
            <Badge tone={detail.release.late ? 'late' : 'neutral'}>
              {detail.release.stageLabel} · {formatDuration(detail.release.hoursInStage)}
              {detail.release.targetHours ? ` of ${detail.release.targetHours} h target` : ''}
            </Badge>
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
              showMoney={showMoney}
              canAct={!!caps?.po}
              busy={busy}
              onSave={(po) => run('PO details saved.', () => savePo(token, id, po))}
              onValidate={(po, reason) => run('PO validated and sent to Finance.', () => validatePo(token, id, po, reason))}
              onReturn={(reason) => run('Returned.', () => returnStage(token, id, reason))}
            />
          ) : detail.release.stage === 'FINANCIAL_RELEASE' ? (
            <FinanceReleasePanel
              detail={detail}
              showMoney={showMoney}
              canAct={!!caps?.finance}
              busy={busy}
              onRelease={(reason) => run('Released financially; production planning has it now.', () => releaseFinance(token, id, reason))}
              onReturn={(reason) => run('Returned to PO review.', () => returnStage(token, id, reason))}
            />
          ) : detail.release.stage === 'TECHNICAL_RELEASE' ? (
            <>
            {detail.salesOrder.inquiryId && mayReadCableMarks(currentUser) && <CableMarks token={token} inquiryId={detail.salesOrder.inquiryId} />}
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
                  <span className="tabular-nums text-muted">{new Date(ev.createdAt).toLocaleString()}</span>
                  <span className="font-semibold">{ACTION_LABEL[ev.action] || ev.action}</span>
                  {ev.overridden ? <Badge tone="near">override</Badge> : null}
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
