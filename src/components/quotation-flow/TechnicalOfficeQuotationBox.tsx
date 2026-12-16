import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, CornerUpLeft, Hand, Inbox, PauseCircle, RefreshCw, ShoppingCart, XCircle, Zap } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import {
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type EngineerDashboard,
  type FlowAction,
  type FlowListRow,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { ToFlowFilters, ToFlowTable, useFlowPage } from './ToFlowParts';
import { EMPTY_FILTER, isFlowConflict, rowFlowActions, type FlowFilterValue } from './ToFlowModel';

const PAGE_SIZE = 20;

/**
 * The Technical Office engineer dashboard and shared box (like the Customer Request screen):
 * counts across the top, then the box (Take on every row), my quotations and what was done today.
 * A click on a row opens the Technical Office quotation page.
 */
export const TechnicalOfficeQuotationBox: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const token = jwtToken || '';
  const [filter, setFilter] = useState<FlowFilterValue>(EMPTY_FILTER);
  const [stats, setStats] = useState<EngineerDashboard | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [takingId, setTakingId] = useState<string | null>(null);
  const [assignRow, setAssignRow] = useState<FlowListRow | null>(null);

  const query = (scope: string, page: number) =>
    quotationFlowApi.technicalOfficeList(token, {
      scope,
      page,
      pageSize: PAGE_SIZE,
      region: filter.region,
      priority: filter.priority,
      search: filter.search,
    });
  const deps = [token, filter.region, filter.priority, filter.search];
  const box = useFlowPage((p) => query('box', p), deps);
  const mine = useFlowPage((p) => query('mine', p), deps);
  const doneToday = useFlowPage((p) => query('done_today', p), deps);

  const loadStats = useCallback(async () => {
    if (!token) return;
    try {
      setStats(await quotationFlowApi.engineerDashboard(token));
      setStatsError(null);
    } catch (e) {
      setStatsError(flowErrorMessage(e, 'The counts could not be loaded.'));
    }
  }, [token]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStats(), box.reload(), mine.reload(), doneToday.reload()]);
  }, [loadStats, box, mine, doneToday]);

  const open = (row: FlowListRow) => navigate(quotationFlowLinks.technicalOffice(row.inquiryId));

  const take = async (row: FlowListRow) => {
    setNotice(null);
    setActionError(null);
    setTakingId(row.inquiryId);
    try {
      await quotationFlowApi.runAction(token, row.inquiryId, { action: 'take' });
      setNotice(`You took ${row.inquiryNumber} V${row.versionNo}. It is now in My quotations.`);
    } catch (e) {
      setActionError(isFlowConflict(e) ? `Someone else took ${row.inquiryNumber} first.` : flowErrorMessage(e, 'Take did not go through.'));
    } finally {
      setTakingId(null);
      await refreshAll();
    }
  };

  const onAssigned = async (_action: FlowAction) => {
    const row = assignRow;
    setAssignRow(null);
    setActionError(null);
    if (row) setNotice(`${row.inquiryNumber} V${row.versionNo} is assigned.`);
    await refreshAll();
  };

  const boxActions = (row: FlowListRow) => {
    const actions = rowFlowActions(row, currentUser);
    return (
      <div className="flex justify-end gap-1.5">
        {actions.includes('take') && (
          <button
            type="button"
            className="eq-btn2"
            disabled={takingId !== null}
            onClick={() => void take(row)}
            aria-label={`Take ${row.inquiryNumber} V${row.versionNo}`}
          >
            <Hand className="h-3.5 w-3.5" aria-hidden /> {takingId === row.inquiryId ? 'Taking…' : 'Take'}
          </button>
        )}
        {actions.includes('assign') && (
          <button type="button" className="eq-btn2" onClick={() => setAssignRow(row)} aria-label={`Assign ${row.inquiryNumber} V${row.versionNo}`}>
            Assign
          </button>
        )}
      </div>
    );
  };

  const s = stats;
  return (
    <div className="space-y-5" data-testid="to-quotation-box">
      {statsError && <ErrorState title="The counts could not be loaded" message={statsError} next="Press Refresh to try again." />}
      {actionError && <ErrorState title="That step did not go through" message={actionError} next="The lists were refreshed." />}
      {notice && !actionError && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-9">
        <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={s?.inBox ?? '—'} />
        <DashboardStatCard size="compact" icon={Zap} label="Urgent in the box" value={s?.urgentInBox ?? '—'} />
        <DashboardStatCard size="compact" icon={Hand} label="Mine in progress" value={s?.mineInProgress ?? '—'} />
        <DashboardStatCard size="compact" icon={PauseCircle} label="Mine on hold" value={s?.mineOnHold ?? '—'} />
        <DashboardStatCard size="compact" icon={ShoppingCart} label="Mine at Procurement" value={s?.mineAtProcurement ?? '—'} />
        <DashboardStatCard size="compact" icon={CheckCircle2} label="Released today" value={s?.releasedToday ?? '—'} />
        <DashboardStatCard size="compact" icon={CornerUpLeft} label="Returned today" value={s?.returnedToday ?? '—'} />
        <DashboardStatCard size="compact" icon={XCircle} label="Rejected today" value={s?.rejectedToday ?? '—'} />
        <DashboardStatCard size="compact" icon={AlertTriangle} label="Mine late" value={s?.mineLate ?? '—'} subtitle={s && s.mineLate > 0 ? <span className="text-red-700">Over 3 working days</span> : undefined} />
      </div>

      <div className="eq-panel px-4 py-3">
        <ToFlowFilters
          value={filter}
          onChange={setFilter}
          trailing={
            <button type="button" className="eq-btn2" onClick={() => void refreshAll()}>
              <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
            </button>
          }
        />
      </div>

      <Section title="The box" subtitle="Waiting for an engineer. Urgent first, then the oldest. Take one to start; it stays read-only until someone takes it." error={box.error}>
        <ToFlowTable
          testId="to-box-table"
          caption="Quotations waiting in the Technical Office box"
          columns={['quotation', 'customer', 'region', 'priority', 'sales', 'arrived', 'counter']}
          rows={box.data?.rows || []}
          loading={box.loading}
          emptyText="The box is empty."
          onOpen={open}
          renderActions={boxActions}
          page={box.data ? { page: box.page, pageSize: box.data.pageSize, total: box.data.total, onPage: box.goTo } : undefined}
        />
      </Section>

      <Section title="My quotations" subtitle="Quotations you hold: in progress, on hold or waiting for Procurement." error={mine.error}>
        <ToFlowTable
          testId="to-mine-table"
          caption="Quotations I hold"
          columns={['quotation', 'customer', 'region', 'priority', 'where', 'counter', 'lastComment']}
          rows={mine.data?.rows || []}
          loading={mine.loading}
          emptyText="You hold no quotations. Take one from the box."
          onOpen={open}
          page={mine.data ? { page: mine.page, pageSize: mine.data.pageSize, total: mine.data.total, onPage: mine.goTo } : undefined}
        />
      </Section>

      <Section title="Done today" subtitle="Released, returned to Sales or rejected today." error={doneToday.error}>
        <ToFlowTable
          testId="to-done-table"
          caption="Quotations finished today"
          columns={['quotation', 'customer', 'region', 'priority', 'where', 'lastAction', 'counter']}
          rows={doneToday.data?.rows || []}
          loading={doneToday.loading}
          emptyText="Nothing finished yet today."
          onOpen={open}
          page={doneToday.data ? { page: doneToday.page, pageSize: doneToday.data.pageSize, total: doneToday.data.total, onPage: doneToday.goTo } : undefined}
        />
      </Section>

      {assignRow && (
        <FlowActionDialog
          token={token}
          inquiryId={assignRow.inquiryId}
          action="assign"
          onClose={() => setAssignRow(null)}
          onDone={(a) => void onAssigned(a)}
        />
      )}
    </div>
  );
};

const Section: React.FC<{ title: string; subtitle: string; error: string | null; children: React.ReactNode }> = ({ title, subtitle, error, children }) => (
  <section className="eq-panel p-0" aria-label={title}>
    <header className="border-b border-[#ccdcec] px-4 py-3">
      <h2 className="eq-h2">{title}</h2>
      <p className="text-[12px] text-[#3373b5]">{subtitle}</p>
    </header>
    {error ? <ErrorState className="m-3" title={`${title} could not be loaded`} message={error} next="Press Refresh to try again." /> : null}
    {children}
  </section>
);
