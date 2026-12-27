import React, { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, BarChart3, Check, Clock, RotateCw, User, Users } from 'lucide-react';
import { TrayIcon } from './DesignIcons';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { useAuth } from '../../context/AuthContext';
import { ErrorState } from '../ui/ErrorState';
import { quotationFlowLinks, quotationFlowApi, type FlowAction, type FlowListRow, type EngineerDashboard } from '../../services/quotationFlowApiService';
import { useEngineerDashboard } from '../dashboard/useDashboardData';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { PageHeader } from '../ui/PageHeader';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { CABLE_QUEUE_LINK } from '../dashboard/dashboardLinks';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { FlowActionDialog } from './FlowActionDialog';
import { useFlowPage, type ToFlowColumn } from './ToFlowParts';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { useTechnicalOfficeFilterOptions } from './ToFlowFilters';
import { EngineerBoxMoreFilters, EngineerBoxSearch } from './EngineerBoxFilters';
import { EngineerBoxTable } from './EngineerBoxTable';
import { useFlowRowActions } from './useFlowRowActions';
import {
  EMPTY_FILTER,
  canTakeRow,
  engineerCardView,
  engineerListQuery,
  filterKey,
  isEngineerCard,
  rowDialogActions,
  filterIsSet,
  workingDays,
  type EngineerCard,
  type FlowFilterValue,
} from './ToFlowModel';

export interface EngineerBoxPage {
  links: Array<{ id: string; label: string }>;
  onOpen: (id: string) => void;
}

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
 * The Technical Office engineer's box (items 15, 17, 31): six cards that are also the filter, the same
 * lists as tabs, the search row and "More filters" under the list, the server-paged list, and my own
 * work at a glance beside it. `?card=` opens a card from a link (`?status=` and `?engineer=` preset its filter).
 * Refreshes when the work changes (live), and every 30 seconds while the live channel is down.
 */
export const EngineerQuotationBox: React.FC<{
  onOpenFollowUp?: () => void;
  onOpenTeam?: () => void;
  /** The "Waiting on the office" counters beside the list. */
  waiting?: React.ReactNode;
  /** The Shared Box and Tracking, the last tab of the row. */
  shared?: React.ReactNode;
  /** The engineer's own page: the box draws the title, with the other Technical Office pages in its More menu. */
  page?: EngineerBoxPage;
}> = ({ onOpenFollowUp, onOpenTeam, waiting, shared, page }) => {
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
  const tabs: Array<[EngineerCard, number | undefined]> = [
    ['inBox', s?.inBox], ['myWork', s?.myWork], ['onHold', s?.onHold], ['nearLimit', s?.mineNearLimit], ['late', s?.late], ['doneToday', s?.doneToday],
  ];
  // A whole card opens its list: the figure is its button, stretched over the card.
  const open_ = (next: EngineerCard) => ({ size: 'compact' as const, onViewAll: () => show(next), viewAllLabel: 'Show' });
  const tab = (on: boolean) => `-mb-px border-b-[3px] px-3.5 py-3 text-[15px] font-semibold ${on ? 'border-brand-500 text-brand-500' : 'border-transparent text-muted hover:text-brand-500'}`;
  const count = 'ml-2 rounded-chip bg-tint px-1.5 text-[12px] tabular-nums text-brand-500';
  const extended = { statuses: view.statuses, options: people.options, optionsError: people.error, onRetryOptions: people.retry, showLateOnly: card !== 'late' && card !== 'doneToday' };
  // The design searches the box and my work; another list shows the row only while a filter narrows it.
  const searchable = card === 'inBox' || card === 'myWork' || filterIsSet(filter);
  const followUp = onOpenFollowUp && (
    <button type="button" className="eq-btn2" onClick={onOpenFollowUp}>
      <BarChart3 className="h-4 w-4" aria-hidden /> My follow-up
    </button>
  );
  const fact = 'flex items-start justify-between gap-3';
  const linkValue = 'font-semibold text-brand-500 hover:underline';

  return (
    <div className="space-y-5 [&_h1]:!text-[30px] max-md:[&_h1]:!text-[24px]" data-testid="to-quotation-box">
      {page && (
        <PageHeader
          title="Technical Office"
          description="Take a quotation from the box, or go on with your own"
          actions={
            <>
              {followUp}
              <button type="button" className="eq-btn2" onClick={() => void refreshAll()}>
                <RotateCw className="h-4 w-4" aria-hidden /> Refresh
              </button>
              <RowMenu label="More Technical Office pages">
                {page.links.map((l) => (
                  <button key={l.id} type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => page.onOpen(l.id)}>
                    {l.label}
                  </button>
                ))}
              </RowMenu>
            </>
          }
        />
      )}
      {stats.error && <ErrorState title="The counts could not be loaded" message={stats.error} next="Press Refresh to try again." />}
      {actions.banner}

      <div className="grid grid-cols-2 gap-5 max-md:gap-3 md:grid-cols-3 xl:grid-cols-6 max-md:[&_.eq-stat-icon]:hidden max-md:[&_.eq-stat]:!grid-cols-1 [&_.eq-stat-icon]:!h-9 [&_.eq-stat-icon]:!w-9 [&_.eq-stat-icon]:!rounded-[10px] [&>div]:!border-transparent [&>div]:cursor-pointer [&>div]:relative [&_.eq-link]:hidden [&_.eq-stat-value]:after:absolute [&_.eq-stat-value]:after:inset-0" data-testid="to-box-counters">
        <DashboardStatCard {...open_('inBox')} icon={TrayIcon} tone="info" label="In the box" value={s?.inBox ?? '—'} subtitle={s && s.urgentInBox > 0 ? <span>{s.urgentInBox} urgent</span> : undefined} />
        <DashboardStatCard {...open_('myWork')} icon={User} tone="done" label="My work" value={s?.myWork ?? '—'} subtitle={s ? <span>{s.mineInProgress} in progress · {s.mineAtProcurement} at Procurement</span> : undefined} />
        <DashboardStatCard {...open_('onHold')} icon={Clock} tone="honey" label="On hold" value={s?.onHold ?? '—'} subtitle={s ? <span>Mine: {s.mineOnHold}</span> : undefined} />
        <DashboardStatCard {...open_('nearLimit')} icon={Clock} tone="near" label="Mine close to the limit" value={s?.mineNearLimit ?? '—'} subtitle={<span>Within a day of {TECHNICAL_OFFICE_DUE_WORKING_DAYS} days</span>} />
        <DashboardStatCard {...open_('late')} icon={AlertTriangle} tone="late" label={`Late (over ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} days)`} value={s?.late ?? '—'} subtitle={s ? <span>Mine: {s.mineLate}</span> : undefined} />
        <DashboardStatCard {...open_('doneToday')} icon={Check} tone="done" label="Done today (mine)" value={s?.doneToday ?? '—'} subtitle={s ? <span>{s.releasedToday} released · {s.returnedToday} returned · {s.rejectedToday} rejected</span> : undefined} />
        {s?.sectionHead && (
          <DashboardStatCard {...open_('team')} icon={Users} label="My team" value={s.sectionHead.teamOpen} subtitle={<span>{s.sectionHead.note ? 'No team set' : 'Open quotations, to assign'}</span>} />
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-5">
      <div className="flex gap-x-1 border-b border-line max-md:overflow-x-auto max-md:[&>button]:flex-none md:flex-wrap" role="group" aria-label="Lists">
        {tabs.map(([key, n]) => (
          <button key={key} type="button" aria-pressed={!sharedOpen && card === key} onClick={() => show(key)} className={tab(!sharedOpen && card === key)}>
            {engineerCardView(key).label}
            {n !== undefined && <span className={count}>{n}</span>}
          </button>
        ))}
        {shared && (
          <button type="button" aria-pressed={sharedOpen} onClick={() => setSharedOpen(true)} className={tab(sharedOpen)}>
            Shared Box and Tracking
          </button>
        )}
      </div>
      {sharedOpen && shared}
      <section className="eq-panel p-0" aria-label={view.label} hidden={sharedOpen}>
        <div className="space-y-4 px-5 pb-2 pt-5">
          <h2 className="eq-h2" data-testid="to-box-title">
            {view.label}
            {list.data && <span className="ml-1.5">({list.data.total})</span>}
          </h2>
          {searchable && <EngineerBoxSearch value={filter} onChange={setFilter} extended={extended} withStatus={card === 'myWork'} />}
        </div>
        {list.error && <ErrorState className="m-3" title="The list could not be loaded" message={list.error} next="Press Refresh to try again." />}
        {list.data?.lateScanLimited && (
          <p className="bg-warning-50 px-4 py-2 text-[12px] text-warning-700">Many quotations matched. Add a date or region filter to be sure every one is listed.</p>
        )}
        <EngineerBoxTable
          testId={`to-${card}-table`}
          caption={view.label}
          withTake={boxColumns(card).includes('take')}
          rows={list.data?.rows || []}
          loading={list.loading}
          emptyText={view.emptyText}
          onOpen={open}
          take={{ canTake: (row) => canTakeRow(row, currentUser), onTake: (row) => void actions.take(row), takingId: actions.takingId }}
          actionsOf={(row) => rowDialogActions(row, currentUser)}
          onAction={actions.openDialog}
          page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
        />
      </section>
      {!sharedOpen && searchable && <EngineerBoxMoreFilters value={filter} onChange={setFilter} extended={extended} />}
      </div>
      <aside className="min-w-0 space-y-5" aria-label="My work at a glance and the office">
        {s && (
          <section className="eq-panel space-y-3 p-5 text-[14px]" data-testid="to-at-a-glance">
            <div className="flex flex-wrap items-center justify-between gap-3 max-sm:flex-col max-sm:items-start">
              <h3 className="eq-h2 whitespace-nowrap">My work at a glance</h3>
              {followUp}
            </div>
            <p className={fact}>
              <span className="text-muted">Done this week:</span>{' '}
              <strong className="tabular-nums text-ink">{s.doneThisWeek}</strong>
            </p>
            <p className={fact}>
              <span className="whitespace-nowrap text-muted">My oldest:</span>{' '}
              {s.myOldest ? (
                <button type="button" className={`text-left ${linkValue}`} onClick={() => navigate(quotationFlowLinks.technicalOffice(s.myOldest!.inquiryId))}>
                  {s.myOldest.number} · {workingDays(s.myOldest.days)}
                </button>
              ) : (
                <span>none</span>
              )}
            </p>
            <p className={fact}>
              <span className="text-muted">VIP cable requests with me:</span>{' '}
              <button type="button" className={linkValue} onClick={() => navigate(VIP_CABLES_PATH)}>
                {s.myVipRequests}
              </button>
            </p>
            {/* A Section Head decides the cables the own team brought. */}
            {s.sectionHead && s.sectionHead.cablesWaiting > 0 && (
              <p className={fact}>
                <span className="text-muted">Cables waiting for approval:</span>{' '}
                <button type="button" className={linkValue} onClick={() => navigate(CABLE_QUEUE_LINK)} data-testid="attention-cables">
                  {s.sectionHead.cablesWaiting}
                </button>
              </p>
            )}
            {onOpenTeam && s.sectionHead && !s.sectionHead.note && (
              <button type="button" className="eq-link" onClick={onOpenTeam} data-testid="to-team-follow-up">
                Team follow-up
              </button>
            )}
            {s.sectionHead?.note && <p className="text-accent-700" role="note" data-testid="to-section-head-note">{s.sectionHead.note}</p>}
          </section>
        )}
        {waiting && (
          <section className="eq-panel space-y-2 p-5 [&_[data-testid=flow-counters]]:!grid-cols-1 [&_[data-testid=flow-counters]]:!gap-0 [&_[data-testid=flow-counters]>button]:!flex-row-reverse [&_[data-testid=flow-counters]>button]:!justify-between [&_[data-testid=flow-counters]>button]:!border-0 [&_[data-testid=flow-counters]>button]:!px-0 [&_[data-testid=flow-counters]>button]:!py-2 [&_[data-testid=flow-counters]>button]:!shadow-none [&_[data-testid=flow-counters]_span]:!text-[14px] [&_[data-testid=flow-counters]_span:first-child]:!text-brand-500">
            <h3 className="eq-h2">Waiting on the office</h3>
            {waiting}
          </section>
        )}
      </aside>
      </div>

      {actions.dialog && (
        <FlowActionDialog token={token} inquiryId={actions.dialog.row.inquiryId} action={actions.dialog.action} subject={[actions.dialog.row.inquiryNumber, `V${actions.dialog.row.versionNo}`, actions.dialog.row.customerName].filter(Boolean).join(' · ')} marketRegion={actions.dialog.row.marketRegion} holderUserId={actions.dialog.row.holderUserId} onClose={actions.closeDialog} onDone={(a: FlowAction) => void actions.dialogDone(a)} />
      )}
    </div>
  );
};
