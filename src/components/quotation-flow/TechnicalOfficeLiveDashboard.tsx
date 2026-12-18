import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, CircleDashed, CornerUpLeft, Hand, Hourglass, Inbox, PauseCircle, ShoppingCart, Sparkles, Users } from 'lucide-react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { ErrorState } from '../ui/ErrorState';
import { MARKET_REGIONS, quotationFlowApi, quotationFlowLinks, type FlowListRow, type MarketRegion } from '../../services/quotationFlowApiService';
import { DashboardShell, type AttentionChip } from '../dashboard/DashboardShell';
import { TeamFollowUpPage } from '../dashboard/TeamFollowUpPage';
import { useTechnicalOfficeManagerDashboard } from '../dashboard/useDashboardData';
import { attentionLink, incomingLink, parseFollow } from '../dashboard/dashboardLinks';
import { FlowActionDialog } from './FlowActionDialog';
import { BottleneckPanel, ForecastPanel, RingButton, TeamsPanel } from './LiveDashboardPanels';
import { ToFlowTable, ToRowActions, useFlowPage, type ToFlowColumn } from './ToFlowParts';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { ToFlowFilters, useTechnicalOfficeFilterOptions } from './ToFlowFilters';
import { useFlowRowActions } from './useFlowRowActions';
import { LIST_STATUSES, LIVE_DEFAULT_VIEW, filterKey, filterQuery, liveView, rowDialogActions, type LiveCardKey, type LiveScope, type LiveTarget, type LiveView } from './ToFlowModel';

export { RingButton } from './LiveDashboardPanels';
export const LIVE_REFRESH_MS = 30_000;
const LIVE_TOPICS = [liveTopics.quotations, liveTopics.requests];
const PAGE_SIZE = 20;

const LIVE_COLUMNS: ToFlowColumn[] = ['quotation', 'priority', 'trxDate', 'customer', 'sales', 'region', 'status', 'engineer', 'days', 'statusDate', 'files'];
const SCOPE_STATUSES: Record<LiveScope, string[]> = { all: LIST_STATUSES.open, box: [], done_today: LIST_STATUSES.done, returned: [], received_today: [], received_today_open: LIST_STATUSES.open };
const CARD_KEYS: LiveCardKey[] = ['inBox', 'inProgress', 'onHold', 'atProcurement', 'returnedToSales', 'rejectedToday', 'releasedToday', 'late', 'urgent', 'nearLimit', 'doneToday', 'open'];
const isCardKey = (v: string | null): v is LiveCardKey => Boolean(v && (CARD_KEYS as string[]).includes(v));

/**
 * The Technical Office manager's live dashboard (items 16, 18, 31, 32, 36), refreshed when the work
 * changes (every 30 seconds while the live channel is down): the "needs attention" strip, what came in today per region with done and
 * not done, a card per state (each opens its list), today's forecast, where quotations wait, the
 * teams, and the list. A team or an engineer's name opens their follow-up page (`?follow=`).
 *
 * Retired from the manager's tab bar in R3: the Dashboard and Incoming pages replace it, and its links
 * redirect (managerLegacyLink). Not mounted any more; kept until its tests are moved, then removed.
 */
export const TechnicalOfficeLiveDashboard: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const token = jwtToken || '';
  const askedCard = searchParams.get('card');
  const [view, setView] = useState<LiveView>(isCardKey(askedCard) ? liveView({ kind: 'card', card: askedCard }) : LIVE_DEFAULT_VIEW);
  const [selectedKey, setSelectedKey] = useState<string | null>(isCardKey(askedCard) ? `card:${askedCard}` : null);
  const dash = useTechnicalOfficeManagerDashboard();
  const people = useTechnicalOfficeFilterOptions(token);
  const list = useFlowPage((page) => quotationFlowApi.technicalOfficeList(token, { scope: view.scope, page, pageSize: PAGE_SIZE, ...filterQuery(view.filter) }), [token, view.scope, filterKey(view.filter)]);
  const refresh = async () => {
    await Promise.all([dash.refresh(), list.reload()]);
  };
  const actions = useFlowRowActions(token, refresh);
  // The cards refresh themselves (useTechnicalOfficeManagerDashboard); the list on the same beat.
  useLiveRefresh(LIVE_TOPICS, () => void list.reload(), { fallbackMs: LIVE_REFRESH_MS, enabled: Boolean(token) });
  const follow = parseFollow(searchParams.get('follow'));

  const setFollow = (value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set('follow', value);
    else next.delete('follow');
    setSearchParams(next);
  };
  if (follow) return <TeamFollowUpPage scope={follow.scope} id={follow.id} onBack={() => setFollow(null)} />;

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
  const card = (c: LiveCardKey) => ({ selected: selectedKey === `card:${c}`, onViewAll: () => pick(`card:${c}`, { kind: 'card', card: c }), viewAllLabel: 'Show' });
  const live = dash.data?.live ?? null;
  const insights = dash.data?.insights ?? null;
  const attention: AttentionChip[] | null = insights
    ? insights.attention.map((a) => ({
        ...a,
        onPick: a.target
          ? () => {
              const t = a.target!;
              if (t.screen === 'live') pick(`card:${t.card}`, { kind: 'card', card: t.card });
              else {
                const link = attentionLink(t);
                if (link) navigate(link);
              }
            }
          : undefined,
      }))
    : null;

  return (
    <DashboardShell
      testId="to-live-dashboard"
      generatedAt={live?.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading}
      error={dash.error}
      onRefresh={() => void refresh()}
      note="Updates when the work changes. Days count Sunday to Thursday only."
      attention={attention}
      actions={
        <button type="button" className="eq-btn2" onClick={() => setFollow('office')}>
          <Users className="h-3.5 w-3.5" aria-hidden /> Team follow-up
        </button>
      }
    >
      {actions.banner}
      {live && insights && (
        <>
          <section className="eq-panel p-4" aria-label="Received today">
            <h2 className="eq-h2 mb-3">Received today: done and not done</h2>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              {MARKET_REGIONS.map((r) => {
                const v = live.receivedByRegion[r.value] || { new: 0, updates: 0, done: 0 };
                return (
                  <RingButton
                    key={r.value}
                    selected={selectedKey === `region:${r.value}`}
                    onClick={() => pick(`received:${r.value}`, { kind: 'received', region: r.value, label: r.label })}
                    label={r.label}
                    newCount={v.new}
                    updates={v.updates}
                    done={v.done}
                  />
                );
              })}
              <RingButton
                selected={selectedKey === 'received:all'}
                onClick={() => pick('received:all', { kind: 'received', region: '', label: 'All regions' })}
                label="Total"
                newCount={live.newToday}
                updates={live.updatesToday}
                done={live.finishedOfReceivedToday}
              />
            </div>
          </section>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5" data-testid="to-live-cards">
            <DashboardStatCard size="compact" icon={Inbox} label="In the box" value={live.status.inBox} subtitle="Nobody took it yet" {...card('inBox')} />
            <DashboardStatCard size="compact" icon={Hand} label="In progress" value={live.status.inProgress} {...card('inProgress')} />
            <DashboardStatCard size="compact" icon={Hourglass} label="Close to the limit" value={live.status.nearLimit} subtitle="Within a working day" {...card('nearLimit')} />
            <DashboardStatCard
              size="compact"
              icon={AlertTriangle}
              label="Late"
              value={live.status.late}
              subtitle={<span className={live.status.late > 0 ? 'text-red-700' : undefined}>Over {TECHNICAL_OFFICE_DUE_WORKING_DAYS} working days</span>}
              {...card('late')}
            />
            <DashboardStatCard size="compact" icon={PauseCircle} label="On hold" value={live.status.onHold} {...card('onHold')} />
            <DashboardStatCard size="compact" icon={ShoppingCart} label="At Procurement" value={live.status.atProcurement} {...card('atProcurement')} />
            <DashboardStatCard size="compact" icon={CornerUpLeft} label="Returned to Sales" value={live.status.returnedToSales} subtitle="Waiting for Sales now" {...card('returnedToSales')} />
            <DashboardStatCard
              size="compact"
              icon={CheckCircle2}
              label="Done today"
              value={live.finishedToday}
              subtitle={<span>{live.releasedToday} released · {live.returnedToday} returned · {live.rejectedToday} rejected</span>}
              {...card('doneToday')}
            />
            <DashboardStatCard size="compact" icon={CircleDashed} label="Not done (open)" value={live.openTotal} subtitle="Everything with the office now" {...card('open')} />
            <DashboardStatCard
              size="compact"
              icon={Sparkles}
              label="VIP cable requests"
              value={insights.vip.open}
              subtitle={<span>{insights.vip.unassigned} without an engineer · {insights.vip.late} late</span>}
              onViewAll={() => navigate(incomingLink('open', { source: 'VIP' }))}
              viewAllLabel="Assign"
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <ForecastPanel
              live={live}
              insights={insights}
              onPickDone={() => pick('card:doneToday', { kind: 'card', card: 'doneToday' })}
              onPickOpen={() => pick('received:open', { kind: 'received', region: '', label: '', openOnly: true })}
            />
            <BottleneckPanel insights={insights} />
          </div>

          <TeamsPanel
            live={live}
            selectedKey={selectedKey}
            onTeamBox={(region: MarketRegion, label) => pick(`team:${region}`, { kind: 'teamBox', region, label })}
            onOpenTeam={(region) => setFollow(`team:${region}`)}
            onOpenEngineer={(userId) => setFollow(`engineer:${userId}`)}
            onEngineerList={(userId, name) => pick(`eng:${userId}`, { kind: 'engineer', userId, name })}
          />
        </>
      )}

      <section className="eq-panel p-0" aria-label={view.label}>
        <header className="space-y-2 border-b border-[#ccdcec] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="eq-h2" data-testid="to-live-table-title">
              {view.label}
              {list.data && <span className="ml-2 text-[13px] font-normal text-slate-600">({list.data.total})</span>}
            </h2>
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
          <ToFlowFilters value={view.filter} onChange={(filter) => setView({ ...view, filter })} extended={{ statuses: SCOPE_STATUSES[view.scope], options: people.options, optionsError: people.error, onRetryOptions: people.retry }} />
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
          renderActions={(row) => <ToRowActions row={row} actions={rowDialogActions(row, currentUser)} onOpen={open} onAction={actions.openDialog} />}
          page={list.data ? { page: list.page, pageSize: list.data.pageSize, total: list.data.total, onPage: list.goTo } : undefined}
        />
      </section>

      {actions.dialog && <FlowActionDialog token={token} inquiryId={actions.dialog.row.inquiryId} action={actions.dialog.action} marketRegion={actions.dialog.row.marketRegion} holderUserId={actions.dialog.row.holderUserId} onClose={actions.closeDialog} onDone={actions.dialogDone} />}
    </DashboardShell>
  );
};
