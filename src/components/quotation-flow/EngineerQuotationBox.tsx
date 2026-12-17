import React, { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Hand, Hourglass, Inbox, PauseCircle, RefreshCw } from 'lucide-react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import { quotationFlowLinks, quotationFlowApi, type FlowAction, type FlowListRow, type EngineerDashboard } from '../../services/quotationFlowApiService';
import { useEngineerDashboard } from '../dashboard/useDashboardData';
import { NeedsAttentionStrip } from '../dashboard/DashboardShell';
import { engineerBoxAttention, type EngineerAttentionTarget } from '../dashboard/attentionModels';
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
  workingDays,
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
export const EngineerQuotationBox: React.FC<{ onOpenFollowUp?: () => void }> = ({ onOpenFollowUp }) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = jwtToken || '';
  const asked = searchParams.get('card');
  const [card, setCard] = useState<EngineerCard>(isEngineerCard(asked) ? asked : 'inBox');
  // A follow-up page's link may preset the status (My work on hold / at Procurement) or the engineer (my late ones).
  const [filter, setFilter] = useState<FlowFilterValue>(() => ({ ...EMPTY_FILTER, status: searchParams.get('status') || '', engineerId: searchParams.get('engineer') || '' }));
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
  const pick = (next: EngineerCard) => ({ selected: card === next, onViewAll: () => setCard(next), viewAllLabel: 'Show' });
  const openAttention = (target: EngineerAttentionTarget) => {
    if ('page' in target) return navigate(VIP_CABLES_PATH);
    setCard(target.card);
    if (target.mine) setFilter((f) => ({ ...f, engineerId: currentUser?.id ?? '' }));
  };

  return (
    <div className="space-y-4" data-testid="to-quotation-box">
      {stats.error && <ErrorState title="The counts could not be loaded" message={stats.error} next="Press Refresh to try again." />}
      {actions.banner}
      {s && <NeedsAttentionStrip items={engineerBoxAttention(s).map((a) => ({ ...a, onPick: () => openAttention(a.target) }))} />}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-testid="to-box-counters">
        <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={s?.inBox ?? '—'} subtitle={s && s.urgentInBox > 0 ? <span>{s.urgentInBox} urgent</span> : undefined} {...pick('inBox')} />
        <DashboardStatCard size="compact" icon={Hand} label="My work" value={s?.myWork ?? '—'} subtitle={s ? <span>{s.mineInProgress} in progress · {s.mineAtProcurement} at Procurement</span> : undefined} {...pick('myWork')} />
        <DashboardStatCard size="compact" icon={PauseCircle} label="On hold" value={s?.onHold ?? '—'} subtitle={s ? <span>Mine: {s.mineOnHold}</span> : undefined} {...pick('onHold')} />
        <DashboardStatCard size="compact" icon={Hourglass} label="Mine close to the limit" value={s?.mineNearLimit ?? '—'} subtitle={<span>Within a day of {TECHNICAL_OFFICE_DUE_WORKING_DAYS} days</span>} {...pick('nearLimit')} />
        <DashboardStatCard
          size="compact"
          icon={AlertTriangle}
          label={`Late (over ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days)`}
          value={s?.late ?? '—'}
          subtitle={s ? <span className={s.mineLate > 0 ? 'text-red-700' : undefined}>Mine: {s.mineLate}</span> : undefined}
          {...pick('late')}
        />
        <DashboardStatCard
          size="compact"
          icon={CheckCircle2}
          label="Done today (mine)"
          value={s?.doneToday ?? '—'}
          subtitle={s ? <span>{s.releasedToday} released · {s.returnedToday} returned · {s.rejectedToday} rejected</span> : undefined}
          {...pick('doneToday')}
        />
      </div>

      {s && (
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 border border-[#ccdcec] bg-[#f8fafd] px-4 py-2 text-[13px] text-slate-800" data-testid="to-at-a-glance">
          <span>
            Done this week: <strong className="tabular-nums">{s.doneThisWeek}</strong>
          </span>
          <span>
            My oldest:{' '}
            {s.myOldest ? (
              <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => navigate(quotationFlowLinks.technicalOffice(s.myOldest!.inquiryId))}>
                {s.myOldest.number} · {workingDays(s.myOldest.days)}
              </button>
            ) : (
              'none'
            )}
          </span>
          <span>
            VIP cable requests with me:{' '}
            <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => navigate(VIP_CABLES_PATH)}>
              {s.myVipRequests}
            </button>
          </span>
          {onOpenFollowUp && (
            <button type="button" className="ml-auto text-[#0050a2] hover:underline" onClick={onOpenFollowUp}>
              My follow-up
            </button>
          )}
        </p>
      )}

      <section className="eq-panel p-0" aria-label={view.label}>
        <div className="space-y-2 border-b border-[#ccdcec] px-4 py-3">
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
          <p className="border-b border-[#ccdcec] bg-amber-50 px-4 py-2 text-[12px] text-amber-900">Many quotations matched. Add a date or region filter to be sure every one is listed.</p>
        )}
        <ToFlowTable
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

      {actions.dialog && (
        <FlowActionDialog token={token} inquiryId={actions.dialog.row.inquiryId} action={actions.dialog.action} marketRegion={actions.dialog.row.marketRegion} holderUserId={actions.dialog.row.holderUserId} onClose={actions.closeDialog} onDone={(a: FlowAction) => void actions.dialogDone(a)} />
      )}
    </div>
  );
};
