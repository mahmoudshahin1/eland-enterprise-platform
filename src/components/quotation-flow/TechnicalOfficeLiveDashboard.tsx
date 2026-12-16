import React, { useCallback, useEffect, useState } from 'react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, CornerUpLeft, Hand, Inbox, PauseCircle, RefreshCw, ShoppingCart, XCircle } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type FlowAction,
  type FlowListRow,
  type ManagerDashboard,
  type MarketRegion,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { ToDonut, ToFlowFilters, ToFlowTable, ToLegendDot, ToRowActions, useFlowPage, useVisibleInterval, type ToFlowColumn } from './ToFlowParts';
import {
  LIVE_DEFAULT_VIEW,
  TAB_STATUSES,
  agoText,
  filterKey,
  filterQuery,
  liveView,
  rowDialogActions,
  workingDays,
  type FlowFilterValue,
  type LiveScope,
  type LiveTarget,
  type LiveView,
} from './ToFlowModel';

export const LIVE_REFRESH_MS = 30_000;
const PAGE_SIZE = 20;
/** Validated pair (dataviz validator, light surface): new work in the brand blue, updates in the accent. */
const NEW_COLOR = '#0050a2';
const UPDATE_COLOR = '#f05335';
const DONE_COLOR = '#16a34a';
const REST_COLOR = '#e6edf5';

type CardKey = Extract<LiveTarget, { kind: 'card' }>['card'];

const LIVE_COLUMNS: ToFlowColumn[] = ['quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'];

const SCOPE_STATUSES: Record<LiveScope, string[]> = {
  all: TAB_STATUSES.all,
  box: [],
  done_today: TAB_STATUSES.done,
  returned: [],
};

/**
 * The Technical Office manager's live dashboard, refreshed every 30 seconds while visible: what came
 * in today per region and in total, a card per state, completion, the three teams with their
 * engineers, and the table below. A click on a ring, card, team box or engineer filters the table.
 */
export const TechnicalOfficeLiveDashboard: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const token = jwtToken || '';
  const [data, setData] = useState<ManagerDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<LiveView>(LIVE_DEFAULT_VIEW);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [options, setOptions] = useState<TechnicalOfficeFilterOptions | null>(null);
  const [dialog, setDialog] = useState<{ row: FlowListRow; action: FlowAction } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const list = useFlowPage(
    (page) => quotationFlowApi.technicalOfficeList(token, { scope: view.scope, page, pageSize: PAGE_SIZE, ...filterQuery(view.filter) }),
    [token, view.scope, filterKey(view.filter)]
  );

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
      setNowMs(Date.now());
    }
  }, [token]);

  const refresh = useCallback(async () => {
    await Promise.all([loadDashboard(), list.reload()]);
  }, [loadDashboard, list]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (!token) return;
    quotationFlowApi
      .technicalOfficeFilterOptions(token)
      .then(setOptions)
      .catch(() => setOptions(null));
  }, [token]);

  useVisibleInterval(() => void refresh(), LIVE_REFRESH_MS, Boolean(token));
  // The "updated … ago" line moves on between refreshes.
  useVisibleInterval(() => setNowMs(Date.now()), 5_000);

  const open = (row: FlowListRow) => navigate(quotationFlowLinks.technicalOffice(row.inquiryId));

  const pick = (key: string, target: LiveTarget) => {
    if (selectedKey === key) {
      setSelectedKey(null);
      setView(LIVE_DEFAULT_VIEW);
      return;
    }
    setSelectedKey(key);
    setView(liveView(target));
  };
  const card = (c: CardKey) => ({ selected: selectedKey === `card:${c}`, onViewAll: () => pick(`card:${c}`, { kind: 'card', card: c }), viewAllLabel: 'Show' });

  const onDialogDone = (action: FlowAction) => {
    const row = dialog?.row;
    setDialog(null);
    if (row) {
      const done: Partial<Record<FlowAction, string>> = { assign: 'is assigned', delegate: 'is delegated', return_to_box: 'is back in the box' };
      setNotice(`${row.inquiryNumber} V${row.versionNo} ${done[action] ?? 'is updated'}.`);
    }
    void refresh();
  };

  const totalNew = data?.newToday ?? 0;
  const totalUpdates = data?.updatesToday ?? 0;

  return (
    <div className="space-y-5" data-testid="to-live-dashboard">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-slate-700" aria-live="polite">
          {data ? <>Updated {agoText(data.generatedAt, nowMs)}</> : loading ? 'Loading…' : 'Not loaded yet'}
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
              <h2 className="eq-h2">Received today</h2>
              <div className="flex gap-3">
                <ToLegendDot color={NEW_COLOR} label="New" />
                <ToLegendDot color={UPDATE_COLOR} label="Updates (new version or resent)" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {MARKET_REGIONS.map((r) => {
                const v = data.receivedByRegion[r.value] || { new: 0, updates: 0 };
                return (
                  <RingButton
                    key={r.value}
                    selected={selectedKey === `region:${r.value}`}
                    onClick={() => pick(`region:${r.value}`, { kind: 'region', region: r.value, label: r.label })}
                    label={r.label}
                    newCount={v.new}
                    updates={v.updates}
                  />
                );
              })}
              <RingButton
                selected={selectedKey === null}
                onClick={() => {
                  setSelectedKey(null);
                  setView(LIVE_DEFAULT_VIEW);
                }}
                label="Total"
                newCount={totalNew}
                updates={totalUpdates}
              />
            </div>
          </section>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="to-live-cards">
            <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={data.status.inBox} subtitle="Nobody took it yet" {...card('inBox')} />
            <DashboardStatCard size="compact" icon={Hand} label="In progress" value={data.status.inProgress} {...card('inProgress')} />
            <DashboardStatCard size="compact" icon={CornerUpLeft} label="Returned to Sales" value={data.status.returnedToSales} subtitle="Waiting for Sales now" {...card('returnedToSales')} />
            <DashboardStatCard size="compact" icon={PauseCircle} label="On hold" value={data.status.onHold} {...card('onHold')} />
            <DashboardStatCard size="compact" icon={ShoppingCart} label="At Procurement" value={data.status.atProcurement} {...card('atProcurement')} />
            <DashboardStatCard size="compact" icon={XCircle} label="Rejected today" value={data.status.rejectedToday} {...card('rejectedToday')} />
            <DashboardStatCard size="compact" icon={CheckCircle2} label="Released today" value={data.status.releasedToday} {...card('releasedToday')} />
            <DashboardStatCard
              size="compact"
              icon={AlertTriangle}
              label="Late"
              value={data.status.late}
              subtitle={<span className={data.status.late > 0 ? 'text-red-700' : undefined}>Over {TECHNICAL_OFFICE_DUE_WORKING_DAYS} working days</span>}
              {...card('late')}
            />
          </div>

          <section className="eq-panel grid grid-cols-1 gap-4 p-4 md:grid-cols-2" aria-label="Performance today">
            <div className="flex items-center gap-4">
              <ToDonut
                size={104}
                label={data.completionPercent == null ? 'Completion today: nothing received yet' : `Completion today: ${data.completionPercent}%`}
                segments={
                  data.completionPercent == null
                    ? []
                    : [
                        { label: 'Finished', value: data.finishedOfReceivedToday, color: DONE_COLOR },
                        { label: 'Still open', value: Math.max(0, data.receivedToday - data.finishedOfReceivedToday), color: REST_COLOR },
                      ]
                }
                center={data.completionPercent == null ? '—' : `${data.completionPercent}%`}
              />
              <div className="text-[13px] text-slate-700">
                <h3 className="font-semibold text-[#002f60]">Completion today</h3>
                <p>
                  {data.finishedOfReceivedToday} of {data.receivedToday} received today are finished.
                </p>
                <p className="text-[12px] text-slate-600">Worked on today: {data.workedOnToday} · Finished today in all: {data.finishedToday}</p>
              </div>
            </div>
            <div className="text-[13px] text-slate-700">
              <h3 className="mb-2 font-semibold text-[#002f60]">New and updates today</h3>
              <SplitBar
                parts={[
                  { label: 'New', value: totalNew, color: NEW_COLOR },
                  { label: 'Updates', value: totalUpdates, color: UPDATE_COLOR },
                ]}
              />
            </div>
          </section>

          <section className="grid grid-cols-1 gap-3 lg:grid-cols-3" aria-label="Teams" data-testid="to-live-teams">
            {data.teams.map((team) => {
              const regionKey = team.marketRegion ?? 'none';
              return (
                <div key={regionKey} className="eq-panel flex flex-col p-0" data-testid="to-team-column">
                  <header className="flex items-center justify-between gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2">
                    <h3 className="font-semibold text-[#002f60]">{team.label}</h3>
                    {team.marketRegion && (
                      <button
                        type="button"
                        className={`border px-2 py-0.5 text-[12px] ${selectedKey === `team:${regionKey}` ? 'border-[#0050a2] bg-[#eef4fa] text-[#002f60]' : 'border-[#ccdcec] bg-white text-[#0050a2]'}`}
                        onClick={() => pick(`team:${regionKey}`, { kind: 'teamBox', region: team.marketRegion as MarketRegion, label: team.label })}
                      >
                        In the box: <span className="font-semibold tabular-nums">{team.inBox}</span>
                      </button>
                    )}
                  </header>
                  {team.engineers.length === 0 ? (
                    <p className="px-3 py-4 text-center text-[12px] text-slate-500">No engineers in this team.</p>
                  ) : (
                    <table className="w-full text-[12px]">
                      <thead>
                        <tr className="text-left text-slate-600">
                          <th className="px-3 py-1.5 font-normal">Engineer</th>
                          <th className="px-2 py-1.5 text-right font-normal" title="Quotations held now">Holds</th>
                          <th className="px-2 py-1.5 text-right font-normal">Done today</th>
                          <th className="px-3 py-1.5 text-right font-normal" title="Technical Office days of the oldest quotation held">Oldest</th>
                        </tr>
                      </thead>
                      <tbody>
                        {team.engineers.map((eng) => (
                          <tr key={eng.userId} className={`border-t border-[#ccdcec] ${selectedKey === `eng:${eng.userId}` ? 'bg-[#eef4fa]' : ''}`} data-testid="to-engineer-row">
                            <td className="px-3 py-1.5">
                              <button
                                type="button"
                                className="text-left font-semibold text-[#002f60] hover:underline"
                                onClick={() => pick(`eng:${eng.userId}`, { kind: 'engineer', userId: eng.userId, name: eng.name })}
                                title={`Show what ${eng.name} holds`}
                              >
                                {eng.name}
                              </button>
                              {eng.isManager && <span className="ml-1 text-[11px] text-[#3373b5]">(manager)</span>}
                              {eng.late > 0 && <span className="ml-1 text-[11px] font-semibold text-red-700">{eng.late} late</span>}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-800" title={`${eng.inProgress} in progress, ${eng.onHold} on hold, ${eng.atProcurement} at Procurement`}>
                              {eng.open}
                            </td>
                            <td className="px-2 py-1.5 text-right tabular-nums text-slate-800">{eng.finishedToday}</td>
                            <td className={`px-3 py-1.5 text-right tabular-nums ${eng.oldestDays != null && eng.oldestDays > TECHNICAL_OFFICE_DUE_WORKING_DAYS ? 'font-semibold text-red-700' : 'text-slate-800'}`}>
                              {eng.oldestDays == null ? '—' : workingDays(eng.oldestDays)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              );
            })}
          </section>
        </>
      )}

      <section className="eq-panel p-0" aria-label={view.label}>
        <header className="space-y-3 border-b border-[#ccdcec] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="eq-h2" data-testid="to-live-table-title">{view.label}</h2>
            {view !== LIVE_DEFAULT_VIEW && (
              <button
                type="button"
                className="eq-btn2"
                onClick={() => {
                  setSelectedKey(null);
                  setView(LIVE_DEFAULT_VIEW);
                }}
              >
                Show all open
              </button>
            )}
          </div>
          <ToFlowFilters
            value={view.filter}
            onChange={(filter: FlowFilterValue) => setView({ ...view, filter })}
            extended={{ statuses: SCOPE_STATUSES[view.scope], options }}
          />
        </header>
        {list.error && <ErrorState className="m-3" title="The list could not be loaded" message={list.error} next="Press Refresh to try again." />}
        <ToFlowTable
          testId="to-all-open-table"
          caption={view.label}
          columns={LIVE_COLUMNS}
          rows={list.data?.rows || []}
          loading={list.loading}
          emptyText="No quotations here."
          onOpen={open}
          renderActions={(row) => (
            <ToRowActions row={row} actions={rowDialogActions(row, currentUser)} onOpen={open} onAction={(r, action) => setDialog({ row: r, action })} />
          )}
          page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
        />
      </section>

      {dialog && (
        <FlowActionDialog token={token} inquiryId={dialog.row.inquiryId} action={dialog.action} onClose={() => setDialog(null)} onDone={onDialogDone} />
      )}
    </div>
  );
};

/** One "received today" ring; a click filters the table to that region (Total shows everything). */
export const RingButton: React.FC<{ label: string; newCount: number; updates: number; selected: boolean; onClick: () => void }> = ({ label, newCount, updates, selected, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    aria-pressed={selected}
    className={`flex justify-center border p-2 hover:bg-[#f4f8fc] ${selected ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-transparent'}`}
    data-testid="to-received-ring"
  >
    <ToDonut
      size={116}
      label={`${label}: ${newCount} new, ${updates} updates today`}
      segments={[
        { label: 'New', value: newCount, color: NEW_COLOR },
        { label: 'Updates', value: updates, color: UPDATE_COLOR },
      ]}
      center={newCount + updates}
      sub={
        <>
          <span className="block font-semibold text-[#002f60]">{label}</span>
          {newCount} new · {updates} updates
        </>
      }
    />
  </button>
);

/** A thin two-part bar with a 2px gap and a legend under it. */
const SplitBar: React.FC<{ parts: Array<{ label: string; value: number; color: string }> }> = ({ parts }) => {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div className="space-y-2">
      <div className="flex h-3 w-full gap-[2px] overflow-hidden bg-[#e6edf5]" role="img" aria-label={parts.map((p) => `${p.label} ${p.value}`).join(', ')}>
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
