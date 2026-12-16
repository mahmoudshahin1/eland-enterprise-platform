import React, { useCallback, useEffect, useState } from 'react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Hand, Inbox, PauseCircle, RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import { Tabs } from '../ui/Tabs';
import {
  flowErrorMessage,
  quotationFlowApi,
  quotationFlowLinks,
  type EngineerDashboard,
  type FlowAction,
  type FlowListRow,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { ToFlowFilters, ToFlowTable, ToRowActions, useFlowPage, useVisibleInterval, type ToFlowColumn } from './ToFlowParts';
import {
  BOX_TABS,
  EMPTY_FILTER,
  TAB_STATUSES,
  canTakeRow,
  counterTarget,
  filterKey,
  filterQuery,
  isFlowConflict,
  rowDialogActions,
  selectedCounter,
  type BoxCounter,
  type BoxTab,
  type FlowFilterValue,
} from './ToFlowModel';

const PAGE_SIZE = 20;
export const BOX_REFRESH_MS = 30_000;

/** Columns of the box, in the order of the plan (Take first). */
export const BOX_COLUMNS: Record<BoxTab, ToFlowColumn[]> = {
  box: ['take', 'quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'],
  mine: ['take', 'quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'],
  all: ['take', 'quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'],
  done: ['quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'],
};

const EMPTY_TEXT: Record<BoxTab, string> = {
  box: 'The box is empty.',
  mine: 'You hold no quotations. Take one from the box.',
  all: 'No open quotations.',
  done: 'Nothing finished yet.',
};

/**
 * The Technical Office engineer box (like the Customer Request screen): four counters, the tabs
 * Box · My work · All · Done, the filters and one server-paged table. Take is the first column; a
 * click on a row or Open opens the quotation. Refreshes every 30 seconds while the tab is visible.
 */
export const TechnicalOfficeQuotationBox: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const token = jwtToken || '';
  const [tab, setTab] = useState<BoxTab>('box');
  const [filter, setFilter] = useState<FlowFilterValue>(EMPTY_FILTER);
  const [stats, setStats] = useState<EngineerDashboard | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [options, setOptions] = useState<TechnicalOfficeFilterOptions | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [takingId, setTakingId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ row: FlowListRow; action: FlowAction } | null>(null);

  const scope = BOX_TABS.find((t) => t.id === tab)?.scope ?? 'box';
  const list = useFlowPage(
    (page) => quotationFlowApi.technicalOfficeList(token, { scope, page, pageSize: PAGE_SIZE, ...filterQuery(filter) }),
    [token, scope, filterKey(filter)]
  );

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

  useEffect(() => {
    if (!token) return;
    quotationFlowApi
      .technicalOfficeFilterOptions(token)
      .then(setOptions)
      .catch(() => setOptions(null));
  }, [token]);

  const refreshAll = useCallback(async () => {
    await Promise.all([loadStats(), list.reload()]);
  }, [loadStats, list]);

  useVisibleInterval(() => void refreshAll(), BOX_REFRESH_MS, Boolean(token));

  const open = (row: FlowListRow) => navigate(quotationFlowLinks.technicalOffice(row.inquiryId));

  const take = async (row: FlowListRow) => {
    setNotice(null);
    setActionError(null);
    setTakingId(row.inquiryId);
    try {
      await quotationFlowApi.runAction(token, row.inquiryId, { action: 'take' });
      setNotice(`You took ${row.inquiryNumber} V${row.versionNo}. It is now in My work.`);
    } catch (e) {
      setActionError(isFlowConflict(e) ? `Someone else took ${row.inquiryNumber} first.` : flowErrorMessage(e, 'Take did not go through.'));
    } finally {
      setTakingId(null);
      await refreshAll();
    }
  };

  const onDialogDone = async (action: FlowAction) => {
    const row = dialog?.row;
    setDialog(null);
    setActionError(null);
    if (row) {
      const done: Partial<Record<FlowAction, string>> = { assign: 'is assigned', delegate: 'is delegated', return_to_box: 'is back in the box' };
      setNotice(`${row.inquiryNumber} V${row.versionNo} ${done[action] ?? 'is updated'}.`);
    }
    await refreshAll();
  };

  const selectTab = (next: BoxTab) => {
    setTab(next);
    // A status that the new tab does not list would hide every row.
    if (filter.status && !TAB_STATUSES[next].includes(filter.status)) setFilter({ ...filter, status: '' });
  };

  const pickCounter = (counter: BoxCounter) => {
    const target = counterTarget(counter, filter);
    setTab(target.tab);
    setFilter(target.filter);
  };

  const selected = selectedCounter(tab, filter);
  const s = stats;
  return (
    <div className="space-y-4" data-testid="to-quotation-box">
      {statsError && <ErrorState title="The counts could not be loaded" message={statsError} next="Press Refresh to try again." />}
      {actionError && <ErrorState title="That step did not go through" message={actionError} next="The list was refreshed." />}
      {notice && !actionError && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="to-box-counters">
        <DashboardStatCard
          size="compact"
          icon={Inbox}
          label="In the box"
          value={s?.inBox ?? '—'}
          selected={selected === 'inBox'}
          onViewAll={() => pickCounter('inBox')}
          viewAllLabel="Show"
          subtitle={s && s.urgentInBox > 0 ? <span>{s.urgentInBox} urgent</span> : undefined}
        />
        <DashboardStatCard
          size="compact"
          icon={Hand}
          label="My work"
          value={s?.myWork ?? '—'}
          selected={selected === 'myWork'}
          onViewAll={() => pickCounter('myWork')}
          viewAllLabel="Show"
          subtitle={s ? <span>{s.mineInProgress} in progress · {s.mineAtProcurement} at Procurement</span> : undefined}
        />
        <DashboardStatCard
          size="compact"
          icon={PauseCircle}
          label="On hold"
          value={s?.onHold ?? '—'}
          selected={selected === 'onHold'}
          onViewAll={() => pickCounter('onHold')}
          viewAllLabel="Show"
          subtitle={s ? <span>Mine: {s.mineOnHold}</span> : undefined}
        />
        <DashboardStatCard
          size="compact"
          icon={AlertTriangle}
          label={`Late (over ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days)`}
          value={s?.late ?? '—'}
          selected={selected === 'late'}
          onViewAll={() => pickCounter('late')}
          viewAllLabel="Show"
          subtitle={s ? <span className={s.mineLate > 0 ? 'text-red-700' : undefined}>Mine: {s.mineLate}</span> : undefined}
        />
      </div>

      <section className="eq-panel p-0" aria-label="Technical Office quotations">
        <Tabs
          className="px-1"
          label="Quotation lists"
          activeId={tab}
          onChange={(id) => selectTab(id as BoxTab)}
          items={BOX_TABS.map((t) => ({
            id: t.id,
            label: t.id === 'box' && s ? `Box (${s.inBox})` : t.id === 'mine' && s ? `My work (${s.myWork})` : t.label,
          }))}
        />
        <div className="border-b border-[#ccdcec] px-4 py-3">
          <ToFlowFilters
            value={filter}
            onChange={setFilter}
            extended={{ statuses: TAB_STATUSES[tab], options }}
            trailing={
              <button type="button" className="eq-btn2" onClick={() => void refreshAll()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
              </button>
            }
          />
          <p className="mt-2 text-[12px] text-[#3373b5]">
            {tab === 'box' ? 'Urgent first, then oldest. ' : ''}Refreshes every 30 seconds. Days count Sunday to Thursday, without hold.
          </p>
        </div>
        {list.error && <ErrorState className="m-3" title="The list could not be loaded" message={list.error} next="Press Refresh to try again." />}
        {list.data?.lateScanLimited && (
          <p className="border-b border-[#ccdcec] bg-amber-50 px-4 py-2 text-[12px] text-amber-900">Many quotations matched. Add a date or region filter to be sure every late one is listed.</p>
        )}
        <ToFlowTable
          testId={`to-${tab}-table`}
          caption={BOX_TABS.find((t) => t.id === tab)?.label ?? 'Quotations'}
          columns={BOX_COLUMNS[tab]}
          rows={list.data?.rows || []}
          loading={list.loading}
          emptyText={EMPTY_TEXT[tab]}
          onOpen={open}
          take={{ canTake: (row) => canTakeRow(row, currentUser), onTake: (row) => void take(row), takingId }}
          renderActions={(row) => (
            <ToRowActions row={row} actions={rowDialogActions(row, currentUser)} onOpen={open} onAction={(r, action) => setDialog({ row: r, action })} />
          )}
          page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
        />
      </section>

      {dialog && (
        <FlowActionDialog
          token={token}
          inquiryId={dialog.row.inquiryId}
          action={dialog.action}
          onClose={() => setDialog(null)}
          onDone={(a) => void onDialogDone(a)}
        />
      )}
    </div>
  );
};
