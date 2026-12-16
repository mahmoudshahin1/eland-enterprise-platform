import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Hand, Inbox, PauseCircle, RefreshCw, ShoppingCart, Zap } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type FlowListRow,
  type ManagerDashboard,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { ToDonut, ToFlowFilters, ToFlowTable, ToLegendDot, useFlowPage } from './ToFlowParts';
import { EMPTY_FILTER, chipToneClass, clockTime, priorityEdgeClass, rowFlowActions, workingDays, type FlowFilterValue } from './ToFlowModel';

export const LIVE_REFRESH_MS = 30_000;
const PAGE_SIZE = 20;
const NEW_COLOR = '#0050a2';
const UPDATE_COLOR = '#f05335';

/**
 * The Technical Office manager's live dashboard. Refreshes itself every 30 seconds: what came in
 * today per region, where the open quotations are, how much of today's work is finished, one column
 * per engineer, and every open quotation with Assign on the row.
 */
export const TechnicalOfficeLiveDashboard: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const token = jwtToken || '';
  const [data, setData] = useState<ManagerDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<FlowFilterValue>(EMPTY_FILTER);
  const [assignRow, setAssignRow] = useState<FlowListRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const all = useFlowPage(
    (page) =>
      quotationFlowApi.technicalOfficeList(token, {
        scope: 'all',
        page,
        pageSize: PAGE_SIZE,
        region: filter.region,
        priority: filter.priority,
        search: filter.search,
      }),
    [token, filter.region, filter.priority, filter.search]
  );
  const reloadAll = useRef(all.reload);
  reloadAll.current = all.reload;

  const loadDashboard = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      setData(await quotationFlowApi.managerDashboard(token));
      setError(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The live dashboard could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  const refresh = useCallback(async () => {
    await Promise.all([loadDashboard(), reloadAll.current()]);
  }, [loadDashboard]);

  useEffect(() => {
    void loadDashboard();
    const timer = window.setInterval(() => void refresh(), LIVE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [loadDashboard, refresh]);

  const open = (inquiryId: string) => navigate(quotationFlowLinks.technicalOffice(inquiryId));

  const finished = data ? data.releasedToday + data.returnedToday + data.rejectedToday : 0;

  return (
    <div className="space-y-5" data-testid="to-live-dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-slate-600" aria-live="polite">
          {data ? <>Updated {clockTime(data.generatedAt)}</> : loading ? 'Loading…' : 'Not loaded yet'}
          <span className="ml-2 text-[12px] text-[#3373b5]">Refreshes every 30 seconds. Days count Sunday to Thursday only.</span>
        </p>
        <button type="button" className="eq-btn2" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      </div>

      {error && <ErrorState title="The live dashboard could not be loaded" message={error} next="Press Refresh to try again." />}
      {notice && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {notice}
        </div>
      )}

      {data && (
        <>
          <section className="eq-panel p-4" aria-label="Received today">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="eq-h2">Received today: {data.receivedToday}</h2>
              <div className="flex gap-3">
                <ToLegendDot color={NEW_COLOR} label={`New ${data.newToday}`} />
                <ToLegendDot color={UPDATE_COLOR} label={`Updates ${data.updatesToday}`} />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {MARKET_REGIONS.map((r) => {
                const v = data.receivedByRegion[r.value] || { new: 0, updates: 0 };
                return (
                  <ToDonut
                    key={r.value}
                    label={`${r.label}: ${v.new} new, ${v.updates} updates today`}
                    segments={[
                      { label: 'New', value: v.new, color: NEW_COLOR },
                      { label: 'Updates', value: v.updates, color: UPDATE_COLOR },
                    ]}
                    center={v.new + v.updates}
                    sub={
                      <>
                        <span className="block font-semibold text-[#002f60]">{r.label}</span>
                        {v.new} new · {v.updates} updates
                      </>
                    }
                  />
                );
              })}
              <ToDonut
                label={data.completionPercent == null ? 'Completion today: nothing received yet' : `Completion today: ${data.completionPercent}%`}
                segments={
                  data.completionPercent == null
                    ? []
                    : [
                        { label: 'Finished', value: Math.min(100, data.completionPercent), color: '#16a34a' },
                        { label: 'Open', value: Math.max(0, 100 - data.completionPercent), color: '#e6edf5' },
                      ]
                }
                center={data.completionPercent == null ? '—' : `${data.completionPercent}%`}
                sub={
                  <>
                    <span className="block font-semibold text-[#002f60]">Completion today</span>
                    {finished} finished of {data.receivedToday} received
                  </>
                }
              />
            </div>
          </section>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={data.status.inBox} />
            <DashboardStatCard size="compact" icon={Hand} label="In progress" value={data.status.inProgress} />
            <DashboardStatCard size="compact" icon={PauseCircle} label="On hold" value={data.status.onHold} />
            <DashboardStatCard size="compact" icon={ShoppingCart} label="At Procurement" value={data.status.atProcurement} />
            <DashboardStatCard size="compact" icon={Zap} label="Urgent open" value={data.status.urgentOpen} />
            <DashboardStatCard
              size="compact"
              icon={AlertTriangle}
              label="Late"
              value={data.status.late}
              subtitle={data.status.late > 0 ? <span className="text-red-700">Over 3 working days</span> : undefined}
            />
          </div>

          <section className="eq-panel p-4" aria-label="Finished today">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="eq-h2">Finished today: {finished}</h2>
              <span className="text-[12px] text-[#3373b5]">Worked on today: {data.workedOnToday}</span>
            </div>
            <FinishedBar released={data.releasedToday} returned={data.returnedToday} rejected={data.rejectedToday} />
          </section>

          <section className="eq-panel p-0" aria-label="Engineers">
            <header className="border-b border-[#ccdcec] px-4 py-3">
              <h2 className="eq-h2">Engineers</h2>
              <p className="text-[12px] text-[#3373b5]">What each engineer holds now. Red is late, green is done. Click a quotation to open it.</p>
            </header>
            {data.engineers.length === 0 ? (
              <p className="px-4 py-6 text-center text-[13px] text-slate-500">No Technical Office engineers found.</p>
            ) : (
              <div className="flex gap-3 overflow-x-auto p-4">
                {data.engineers.map((eng) => (
                  <div key={eng.userId} className="flex w-60 shrink-0 flex-col border border-[#ccdcec] bg-white" data-testid="to-engineer-column">
                    <div className="border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2">
                      <div className="font-semibold text-[#002f60]">
                        {eng.name}
                        {eng.isManager && <span className="ml-1 text-[11px] font-normal text-[#3373b5]">(manager)</span>}
                      </div>
                      {eng.teamName && <div className="text-[11px] text-slate-500">{eng.teamName}</div>}
                    </div>
                    <dl className="grid grid-cols-5 gap-1 border-b border-[#ccdcec] px-2 py-2 text-center text-[11px]">
                      <EngCount label="Prog." title="In progress" value={eng.inProgress} />
                      <EngCount label="Hold" title="On hold" value={eng.onHold} />
                      <EngCount label="Proc." title="At Procurement" value={eng.atProcurement} />
                      <EngCount label="Late" title="Late" value={eng.late} danger />
                      <EngCount label="Done" title="Finished today" value={eng.finishedToday} />
                    </dl>
                    <div className="flex flex-col gap-1.5 p-2">
                      {eng.quotations.length === 0 ? (
                        <p className="py-2 text-center text-[12px] text-slate-500">Nothing open.</p>
                      ) : (
                        eng.quotations.map((q) => (
                          <button
                            key={q.inquiryId}
                            type="button"
                            onClick={() => open(q.inquiryId)}
                            className={`flex items-center justify-between gap-2 border px-2 py-1 text-left text-[12px] hover:shadow-sm ${chipToneClass(q.tone)} ${priorityEdgeClass(q.priority)}`}
                            title={`${q.inquiryNumber} V${q.versionNo} · ${q.priority === 'URGENT' ? 'Urgent' : 'Normal'} · ${q.toStatus.replace(/_/g, ' ').toLowerCase()} · ${workingDays(q.days)} at the Technical Office`}
                          >
                            <span className="truncate font-semibold">
                              {q.inquiryNumber} <span className="font-normal">V{q.versionNo}</span>
                            </span>
                            <span className="shrink-0 tabular-nums">{workingDays(q.days)}</span>
                          </button>
                        ))
                      )}
                      {eng.inProgress + eng.onHold + eng.atProcurement > eng.quotations.length && (
                        <p className="text-center text-[11px] text-slate-500">
                          +{eng.inProgress + eng.onHold + eng.atProcurement - eng.quotations.length} more in the table below
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <section className="eq-panel p-0" aria-label="All open quotations">
        <header className="space-y-3 border-b border-[#ccdcec] px-4 py-3">
          <div>
            <h2 className="eq-h2">All open quotations</h2>
            <p className="text-[12px] text-[#3373b5]">Everything at the Technical Office or at Procurement. Assign from the row.</p>
          </div>
          <ToFlowFilters value={filter} onChange={setFilter} />
        </header>
        {all.error && <ErrorState className="m-3" title="The list could not be loaded" message={all.error} next="Press Refresh to try again." />}
        <ToFlowTable
          testId="to-all-open-table"
          caption="All open quotations at the Technical Office"
          columns={['quotation', 'customer', 'region', 'priority', 'where', 'arrived', 'counter']}
          rows={all.data?.rows || []}
          loading={all.loading}
          emptyText="No open quotations."
          onOpen={(row) => open(row.inquiryId)}
          renderActions={(row) =>
            rowFlowActions(row, currentUser).includes('assign') ? (
              <button type="button" className="eq-btn2" onClick={() => setAssignRow(row)} aria-label={`Assign ${row.inquiryNumber} V${row.versionNo}`}>
                Assign
              </button>
            ) : null
          }
          page={all.data ? { page: all.page, pageSize: all.data.pageSize, total: all.data.total, onPage: all.goTo } : undefined}
        />
      </section>

      {assignRow && (
        <FlowActionDialog
          token={token}
          inquiryId={assignRow.inquiryId}
          action="assign"
          onClose={() => setAssignRow(null)}
          onDone={() => {
            setNotice(`${assignRow.inquiryNumber} V${assignRow.versionNo} is assigned.`);
            setAssignRow(null);
            void refresh();
          }}
        />
      )}
    </div>
  );
};

const EngCount: React.FC<{ label: string; title: string; value: number; danger?: boolean }> = ({ label, title, value, danger }) => (
  <div title={title}>
    <dt className="text-slate-500">{label}</dt>
    <dd className={`text-[15px] font-semibold tabular-nums ${danger && value > 0 ? 'text-red-700' : 'text-[#002f60]'}`}>{value}</dd>
  </div>
);

const FinishedBar: React.FC<{ released: number; returned: number; rejected: number }> = ({ released, returned, rejected }) => {
  const total = released + returned + rejected;
  const parts = [
    { label: 'Released', value: released, color: '#16a34a' },
    { label: 'Returned to Sales', value: returned, color: '#0050a2' },
    { label: 'Rejected', value: rejected, color: '#f05335' },
  ];
  return (
    <div className="space-y-2">
      <div className="flex h-4 w-full overflow-hidden border border-[#ccdcec] bg-[#f4f8fc]" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
        {total > 0 && parts.map((p) => (p.value > 0 ? <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.label}: ${p.value}`} /> : null))}
      </div>
      <div className="flex flex-wrap gap-4">
        {parts.map((p) => (
          <ToLegendDot key={p.label} color={p.color} label={<><span className="font-semibold">{p.value}</span> {p.label.toLowerCase()}</>} />
        ))}
      </div>
    </div>
  );
};
