import React, { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { useAuth } from '../../context/AuthContext';
import { ErrorState } from '../ui/ErrorState';
import { quotationFlowLinks, quotationFlowApi, type FlowAction, type FlowListRow, type EngineerDashboard } from '../../services/quotationFlowApiService';
import { useEngineerDashboard } from '../dashboard/useDashboardData';
import { EngineerAtAGlance, EngineerBoxCards } from './EngineerBoxCards';
import { NeedsAttentionStrip } from '../dashboard/DashboardShell';
import { engineerBoxAttention, type EngineerAttentionTarget } from '../dashboard/attentionModels';
import { CABLE_QUEUE_LINK } from '../dashboard/dashboardLinks';
import { FlowActionDialog } from './FlowActionDialog';
import { ToFlowTable, ToRowActions, useFlowPage, type ToFlowColumn } from './ToFlowParts';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { ToFlowFilters, useTechnicalOfficeFilterOptions } from './ToFlowFilters';
import { useFlowRowActions } from './useFlowRowActions';
import {
  EMPTY_FILTER,
  canTakeRow,
  engineerCardView,
  engineerListQuery,
  filterKey,
  isEngineerCard,
  rowDialogActions,
  type EngineerCard,
  type FlowFilterValue,
} from './ToFlowModel';

const PAGE_SIZE = 20;
export const BOX_REFRESH_MS = 30_000;
const BOX_TOPICS = [liveTopics.quotations, liveTopics.requests];

const OPEN_COLUMNS: ToFlowColumn[] = ['take', 'quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'];
const DONE_COLUMNS: ToFlowColumn[] = ['quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'];

/** Columns of each card's list: Take first on the open lists; the done list has no Take. */
export function boxColumns(card: EngineerCard): ToFlowColumn[] {
  return card === 'doneToday' ? DONE_COLUMNS : OPEN_COLUMNS;
}

/**
 * The Technical Office engineer's box (items 15, 17, 31): six cards that are also the filter (no
 * tabs), a line with my own work at a glance, one compact filter row with "More filters", and the
 * server-paged list. `?card=` opens a card from a link (`?status=` and `?engineer=` preset its filter).
 * Refreshes when the work changes (live), and every 30 seconds while the live channel is down.
 */
export const EngineerQuotationBox: React.FC<{
  onOpenFollowUp?: () => void;
  onOpenTeam?: () => void;
  /** The "Waiting on the office" counters beside the list. */
  waiting?: React.ReactNode;
  /** The Shared Box and Tracking, the last tab of the row. */
  shared?: React.ReactNode;
}> = ({ onOpenFollowUp, onOpenTeam, waiting, shared }) => {
  const [sharedOpen, setSharedOpen] = useState(false);
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = jwtToken || '';
  const asked = searchParams.get('card');
  const [card, setCard] = useState<EngineerCard>(isEngineerCard(asked) ? asked : 'inBox');
  // A follow-up page's link may preset the status (My work on hold / at Procurement) or the engineer (my late ones).
  const [filter, setFilter] = useState<FlowFilterValue>(() => ({ ...EMPTY_FILTER, status: searchParams.get('status') || '', engineerId: searchParams.get('engineer') || '', lateOnly: searchParams.get('due') === 'late', nearOnly: searchParams.get('due') === 'near' }));
  const stats = useEngineerDashboard();
  const people = useTechnicalOfficeFilterOptions(token);
  const view = engineerCardView(card);

  const list = useFlowPage((page) => quotationFlowApi.technicalOfficeList(token, { ...engineerListQuery(view, filter), page, pageSize: PAGE_SIZE }), [token, card, filterKey(filter)]);
  const refreshAll = useCallback(async () => {
    await Promise.all([stats.refresh(), list.reload()]);
  }, [stats, list]);
  useLiveRefresh(BOX_TOPICS, () => void list.reload(), { fallbackMs: BOX_REFRESH_MS, enabled: Boolean(token) });
  const actions = useFlowRowActions(token, refreshAll);
  const open = (row: FlowListRow) => navigate(quotationFlowLinks.technicalOffice(row.inquiryId));
  const s: EngineerDashboard | null = stats.data;
  const show = (next: EngineerCard) => {
    setSharedOpen(false);
    setCard(next);
  };
  const pick = (next: EngineerCard) => ({ selected: !sharedOpen && card === next, onViewAll: () => show(next), viewAllLabel: 'Show' });
  const tabs: Array<[EngineerCard, number | undefined]> = [
    ['inBox', s?.inBox], ['myWork', s?.myWork], ['onHold', s?.onHold], ['nearLimit', s?.mineNearLimit], ['late', s?.late], ['doneToday', s?.doneToday],
  ];
  const openAttention = (target: EngineerAttentionTarget) => {
    if ('page' in target) return navigate(target.page === 'cables' ? CABLE_QUEUE_LINK : VIP_CABLES_PATH);
    setCard(target.card);
    if (target.mine) setFilter((f) => ({ ...f, engineerId: currentUser?.id ?? '' }));
  };

  return (
    <div className="space-y-4" data-testid="to-quotation-box">
      {stats.error && <ErrorState title="The counts could not be loaded" message={stats.error} next="Press Refresh to try again." />}
      {actions.banner}
      {s && <NeedsAttentionStrip items={engineerBoxAttention(s).map((a) => ({ ...a, onPick: () => openAttention(a.target) }))} />}

      <EngineerBoxCards stats={s} cardProps={pick} />

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap gap-x-5 border-b border-line" role="group" aria-label="Lists">
        {tabs.map(([key, n]) => (
          <button key={key} type="button" aria-pressed={!sharedOpen && card === key} onClick={() => show(key)} className={`-mb-px border-b-2 px-1 py-2 text-[13px] font-semibold ${!sharedOpen && card === key ? 'border-brand-500 text-brand-500' : 'border-transparent text-muted hover:text-brand-500'}`}>
            {engineerCardView(key).label}
            {n !== undefined && <span className="ml-1.5 rounded-chip bg-tint px-1.5 text-[12px] tabular-nums text-brand-500">{n}</span>}
          </button>
        ))}
        {shared && (
          <button type="button" aria-pressed={sharedOpen} onClick={() => setSharedOpen(true)} className={`-mb-px border-b-2 px-1 py-2 text-[13px] font-semibold ${sharedOpen ? 'border-brand-500 text-brand-500' : 'border-transparent text-muted hover:text-brand-500'}`}>
            Shared Box and Tracking
          </button>
        )}
      </div>
      {sharedOpen && shared}
      <section className="eq-panel p-0" aria-label={view.label} hidden={sharedOpen}>
        <div className="space-y-2 border-b border-line px-4 py-3">
          <h2 className="eq-h2" data-testid="to-box-title">
            {view.label}
            {list.data && <span className="ml-2 text-[13px] font-normal text-slate-600">({list.data.total})</span>}
          </h2>
          <ToFlowFilters
            value={filter}
            onChange={setFilter}
            extended={{ statuses: view.statuses, options: people.options, optionsError: people.error, onRetryOptions: people.retry, showLateOnly: card !== 'late' && card !== 'doneToday' }}
            trailing={
              <button type="button" className="eq-btn2" onClick={() => void refreshAll()}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
              </button>
            }
          />
        </div>
        {list.error && <ErrorState className="m-3" title="The list could not be loaded" message={list.error} next="Press Refresh to try again." />}
        {list.data?.lateScanLimited && (
          <p className="border-b border-line bg-amber-50 px-4 py-2 text-[12px] text-amber-900">Many quotations matched. Add a date or region filter to be sure every one is listed.</p>
        )}
        <ToFlowTable
          merged
          testId={`to-${card}-table`}
          caption={view.label}
          columns={boxColumns(card)}
          rows={list.data?.rows || []}
          loading={list.loading}
          emptyText={view.emptyText}
          onOpen={open}
          take={{ canTake: (row) => canTakeRow(row, currentUser), onTake: (row) => void actions.take(row), takingId: actions.takingId }}
          renderActions={(row) => <ToRowActions row={row} actions={rowDialogActions(row, currentUser)} onOpen={open} onAction={actions.openDialog} />}
          page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
        />
      </section>
      </div>
      <aside className="min-w-0 space-y-4" aria-label="My work at a glance and the office">
        {s && (
          <EngineerAtAGlance
            stacked
            stats={s}
            onOpenOldest={(inquiryId) => navigate(quotationFlowLinks.technicalOffice(inquiryId))}
            onOpenVip={() => navigate(VIP_CABLES_PATH)}
            onOpenFollowUp={onOpenFollowUp}
            onOpenTeam={onOpenTeam}
          />
        )}
        {waiting && (
          <section className="eq-panel space-y-2 px-4 py-3 [&_[data-testid=flow-counters]]:!grid-cols-1 [&_[data-testid=flow-counters]>button]:!flex-row-reverse [&_[data-testid=flow-counters]>button]:!justify-between [&_[data-testid=flow-counters]>button]:!border-0 [&_[data-testid=flow-counters]>button]:!px-0 [&_[data-testid=flow-counters]>button]:!py-1 [&_[data-testid=flow-counters]>button]:!shadow-none [&_[data-testid=flow-counters]_span:first-child]:!text-[13px]">
            <h3 className="eq-h2">Waiting on the office</h3>
            {waiting}
          </section>
        )}
      </aside>
      </div>

      {actions.dialog && (
        <FlowActionDialog token={token} inquiryId={actions.dialog.row.inquiryId} action={actions.dialog.action} marketRegion={actions.dialog.row.marketRegion} holderUserId={actions.dialog.row.holderUserId} onClose={actions.closeDialog} onDone={(a: FlowAction) => void actions.dialogDone(a)} />
      )}
    </div>
  );
};
