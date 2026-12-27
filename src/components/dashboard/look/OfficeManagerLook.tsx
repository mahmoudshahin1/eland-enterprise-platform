import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavIcon } from '../../layout/navIcons';
import { NeedsAttentionStrip } from '../DashboardShell';
import { OVERVIEW_PERIODS } from '../../../domain/technicalOfficeManagerOverview';
import { useAuth } from '../../../context/AuthContext';
import type { OfficeListKey } from '../../../domain/dashboardStates';
import type { OverviewPeriod } from '../../../domain/technicalOfficeManagerOverview';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import { quotationFlowLinks, type MarketRegion } from '../../../services/quotationFlowApiService';
import { BottleneckPanel } from '../../quotation-flow/BottleneckPanel';
import { FlowActionDialog } from '../../quotation-flow/FlowActionDialog';
import { ManagerCards, RegionProgressPanel } from '../../quotation-flow/ManagerDashboardParts';
import { PERIOD_WORDS, engineerIncomingLink } from '../../quotation-flow/ManagerDashboardModel';
import { ManagerEngineersPanel } from '../../quotation-flow/ManagerEngineersPanel';
import { ManagerTodayPanel } from '../../quotation-flow/ManagerTodayPanel';
import { ManagerPilotFigures } from '../../quotation-flow/TechnicalOfficeManagerPilot';
import { attentionLink, managerFollowLink, officeListLink, overviewLinkAccess } from '../dashboardLinks';
import { useOfficeManagerFigures, useTechnicalOfficeManagerHome } from '../useDashboardData';
import { HomeHead, LookPage, LookPanel, MoreOnThisPage } from './LookParts';
import { EngineersToday, LeftOfficeLine, ThreeParts, TimeInOffice } from './OfficeFlow';
import { DaysGrid, NeedsYouNow } from './OfficeWork';
import { StateCards } from './StateCards';
import { DayAttention, DayTabs, DayWork, PeriodMenu, todayWords } from './TodayLook';

/**
 * The Technical Office manager's dashboard in the new look (R13-15): the office's Finished, Pending and Late, what needs the manager on
 * the left, the days and the flow beside it, each engineer's day, then the regions and where quotations wait. Everything the two older
 * layouts showed is still here, the less used under "More on this page". Technical Office work only.
 */
export const OfficeManagerLook: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser, hasPermission, jwtToken } = useAuth();
  const [period, setPeriod] = useState<OverviewPeriod>('week');
  const [assigning, setAssigning] = useState<DashboardWorkRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const home = React.useContext(HomeHead);
  const isDay = period === 'today';
  const dash = useTechnicalOfficeManagerHome(period);
  const look = useOfficeManagerFigures(period);
  const data = dash.data;
  const f = look.data;
  const refresh = () => {
    void dash.refresh();
    void look.refresh();
  };
  const openList = (list: OfficeListKey) => navigate(officeListLink(list, period));
  const openQuotation = (inquiryId: string) => navigate(quotationFlowLinks.technicalOffice(inquiryId));
  // "Waiting on Sales" opens the Sales list only for a reader whose menu has it (an administrator).
  const canOpenSales = overviewLinkAccess([...(currentUser?.roles || []), currentUser?.role || ''], hasPermission).sales;
  const attention = data
    ? data.insights.attention.map((a) => {
        const link = a.target ? attentionLink(a.target, canOpenSales) : null;
        return { ...a, onPick: link ? () => navigate(link) : undefined };
      })
    : null;

  const inOffice = data?.insights.bottleneck.departments.find((d) => d.department === 'TECHNICAL_OFFICE')?.avgDaysPerQuotation ?? null;

  const moreFigures = (
    <>
        <ManagerPilotFigures dash={dash} period={period} />
        <ManagerCards summary={data?.summary ?? null} onOpen={navigate} />
        {data && (
          <>
            <ManagerTodayPanel today={data.today} forecast={data.insights.forecast} onOpen={navigate} />
            <ManagerEngineersPanel
              engineers={data.overview.engineers}
              teams={data.overview.teams}
              total={data.overview.total}
              period={data.overview.period}
              onEngineer={(id) => navigate(engineerIncomingLink(id))}
              onFollow={(scope, id) => navigate(managerFollowLink(scope, id))}
              onQuotation={openQuotation}
            />
            <RegionProgressPanel part="meters" regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />
            <BottleneckPanel insights={data.insights} />
          </>
        )}
    </>
  );

  return (
    <HomeHead.Provider value={isDay && home ? { title: 'Technical Office dashboard' } : home}>
    <LookPage
      managerHead={!isDay}
      title="Technical Office dashboard"
      note={isDay ? `${todayWords(new Date(dash.nowMs))}. Days count Sunday to Thursday only` : 'Days count Sunday to Thursday only'}
      testId="to-manager-pilot"
      generatedAt={data?.overview.generatedAt ?? f?.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading || look.loading}
      errors={[dash.error, look.error]}
      onRefresh={refresh}
      actions={
        <>
          {isDay && <PeriodMenu period={period} onPeriod={setPeriod} />}
          <button type="button" className="eq-btn2" onClick={() => navigate(managerFollowLink('office'))} data-testid="pilot-whole-office">
            <NavIcon name="team" className="h-[18px] w-[18px]" /> Whole office
          </button>
          {!isDay && (
            <div className="eq-seg" role="group" aria-label="Period">
              {OVERVIEW_PERIODS.map((p) => (
                <button key={p.value} type="button" aria-pressed={period === p.value} onClick={() => setPeriod(p.value)}>
                  {p.label}
                </button>
              ))}
            </div>
          )}
        </>
      }
    >
      {notice && <p role="status" className="dl-panel px-4 py-2 text-[13px]">{notice}</p>}
      <StateCards
        order={isDay ? ['finished', 'pending', 'late'] : ['late', 'pending', 'finished']}
        counts={f?.states ?? null}
        how={{
          finished: `Released, returned, rejected or replaced ${PERIOD_WORDS[period]}`,
          pending: `In the box, in progress or on hold${f?.states.onHold ? `, ${f.states.onHold} on hold` : ''}${f?.states.onHoldPastLimit ? ` (${f.states.onHoldPastLimit} already past 3 days)` : ''}`,
          late: 'Over 3 working days with the office',
        }}
        onOpen={openList}
      />
      {isDay ? (
        <>
          {attention && <DayAttention items={attention} />}
          <DayTabs
            work={
              f && (
                <>
                  <div className="dl-panel px-5 py-4"><LeftOfficeLine left={f.left} period={period} onList={openList} labelLast /></div>
                  <DayWork groups={f.needs} onList={openList} onOpen={openQuotation} onAssign={setAssigning} />
                  <LookPanel title="Days with the office" sub="Working days, the limit is 3. The number is how many quotations.">
                    <DaysGrid columns={f.days} onOpen={openQuotation} onList={openList} />
                  </LookPanel>
                  <ThreeParts figures={f} onList={openList} />
                </>
              )
            }
            engineers={
              <>
                {f && <EngineersToday figures={f} onEngineer={(id) => navigate(managerFollowLink('engineer', id))} />}
                {data && <RegionProgressPanel part="table" title={`By region ${PERIOD_WORDS[period]}`} regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />}
              </>
            }
            performance={
              <>
                {data && <TimeInOffice days={inOffice} range={data.insights.bottleneck.days} split={data.insights.bottleneck.officeTime} />}
                {moreFigures}
              </>
            }
          />
        </>
      ) : (
        <>
      {f && (
        <>
          <LeftOfficeLine left={f.left} period={period} onList={openList} />
          <div className="grid gap-5 lg:grid-cols-[3fr_2fr]">
            <NeedsYouNow groups={f.needs} onList={openList} onOpen={openQuotation} onAssign={setAssigning} />
            <div className="min-w-0 space-y-5">
              <LookPanel title="Days with the office" sub="Working days, the limit is 3. The number is how many quotations.">
                <DaysGrid columns={f.days} onOpen={openQuotation} onList={openList} />
              </LookPanel>
              <ThreeParts figures={f} onList={openList} />
              {data && <TimeInOffice days={inOffice} range={data.insights.bottleneck.days} split={data.insights.bottleneck.officeTime} />}
            </div>
          </div>
        </>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {f && <EngineersToday figures={f} onEngineer={(id) => navigate(managerFollowLink('engineer', id))} />}
        {data && <RegionProgressPanel part="table" title={`By region ${PERIOD_WORDS[period]}`} regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />}
      </div>
      <MoreOnThisPage title="Engineers’ performance and today’s forecast" sub="Counts by state, what will finish by 17:00, and each engineer’s open work, average days and on-time share">
        {attention && attention.length > 0 && <NeedsAttentionStrip items={attention} />}
        {moreFigures}
      </MoreOnThisPage>
        </>
      )}
      {assigning && (
        <FlowActionDialog
          token={jwtToken || ''}
          inquiryId={assigning.inquiryId}
          action="assign"
          marketRegion={assigning.marketRegion as MarketRegion | null}
          holderUserId={assigning.holderUserId}
          onClose={() => setAssigning(null)}
          onDone={() => {
            setNotice(`${assigning.number} is assigned.`);
            setAssigning(null);
            refresh();
          }}
        />
      )}
    </LookPage>
    </HomeHead.Provider>
  );
};
