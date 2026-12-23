import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import type { OfficeListKey } from '../../../domain/dashboardStates';
import type { OverviewPeriod } from '../../../domain/technicalOfficeManagerOverview';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import { quotationFlowLinks, type MarketRegion } from '../../../services/quotationFlowApiService';
import { BottleneckPanel } from '../../quotation-flow/BottleneckPanel';
import { FlowActionDialog } from '../../quotation-flow/FlowActionDialog';
import { ManagerCards, PeriodSwitch, RegionProgressPanel } from '../../quotation-flow/ManagerDashboardParts';
import { PERIOD_WORDS, engineerIncomingLink } from '../../quotation-flow/ManagerDashboardModel';
import { ManagerEngineersPanel } from '../../quotation-flow/ManagerEngineersPanel';
import { ManagerTodayPanel } from '../../quotation-flow/ManagerTodayPanel';
import { ManagerPilotFigures } from '../../quotation-flow/TechnicalOfficeManagerPilot';
import { attentionLink, managerFollowLink, officeListLink, overviewLinkAccess } from '../dashboardLinks';
import { useOfficeManagerFigures, useTechnicalOfficeManagerHome } from '../useDashboardData';
import { LookPage, LookPanel, MoreOnThisPage } from './LookParts';
import { EngineersToday, LeftOfficeLine, ThreeParts } from './OfficeFlow';
import { DaysGrid, NeedsYouNow } from './OfficeWork';
import { StateCards } from './StateCards';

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

  return (
    <LookPage
      title="Technical Office dashboard"
      note="Days count Sunday to Thursday only"
      testId="to-manager-pilot"
      generatedAt={data?.overview.generatedAt ?? f?.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading || look.loading}
      errors={[dash.error, look.error]}
      onRefresh={refresh}
      attention={attention}
      actions={
        <>
          <button type="button" className="dl-btn" onClick={() => navigate(managerFollowLink('office'))} data-testid="pilot-whole-office">
            <Users className="h-3.5 w-3.5" aria-hidden /> Whole office
          </button>
          <PeriodSwitch value={period} onChange={setPeriod} />
        </>
      }
    >
      {notice && <p role="status" className="dl-panel px-4 py-2 text-[13px]">{notice}</p>}
      <StateCards
        counts={f?.states ?? null}
        how={{
          finished: `Released, returned or rejected ${PERIOD_WORDS[period]}`,
          pending: `In the box, in progress or on hold${f?.states.onHold ? `, ${f.states.onHold} on hold` : ''}${f?.states.onHoldPastLimit ? ` (${f.states.onHoldPastLimit} already past 3 days)` : ''}`,
          late: 'Over 3 working days with the office',
        }}
        onOpen={openList}
      />
      {f && (
        <>
          <LeftOfficeLine left={f.left} period={period} onList={openList} />
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <NeedsYouNow groups={f.needs} onList={openList} onOpen={openQuotation} onAssign={setAssigning} />
            <div className="min-w-0 space-y-4">
              <LookPanel title="Days with the office" hint="Working days; the limit is 3">
                <DaysGrid columns={f.days} onOpen={openQuotation} onList={openList} />
              </LookPanel>
              <ThreeParts figures={f} onList={openList} />
            </div>
          </div>
          <EngineersToday figures={f} onEngineer={(id) => navigate(managerFollowLink('engineer', id))} />
        </>
      )}
      {data && (
        <>
          <RegionProgressPanel regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />
          <BottleneckPanel insights={data.insights} />
        </>
      )}
      <MoreOnThisPage>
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
          </>
        )}
      </MoreOnThisPage>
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
  );
};
