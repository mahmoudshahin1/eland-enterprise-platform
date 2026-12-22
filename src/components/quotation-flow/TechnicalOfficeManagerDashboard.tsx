import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardShell, type AttentionChip } from '../dashboard/DashboardShell';
import { TeamFollowUpPage } from '../dashboard/TeamFollowUpPage';
import { useTechnicalOfficeManagerHome } from '../dashboard/useDashboardData';
import { attentionLink, managerFollowLink, overviewLinkAccess, parseFollow } from '../dashboard/dashboardLinks';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import type { OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { BottleneckPanel } from './BottleneckPanel';
import { ManagerCards, PeriodSwitch, RegionProgressPanel } from './ManagerDashboardParts';
import { ManagerEngineersPanel } from './ManagerEngineersPanel';
import { ManagerTodayPanel } from './ManagerTodayPanel';
import { engineerIncomingLink } from './ManagerDashboardModel';
import { PilotProvider, useUiPilotR13 } from '../ui/pilot';
import { TechnicalOfficeManagerPilotDashboard } from './TechnicalOfficeManagerPilot';

/**
 * The Technical Office manager's Dashboard (R3), his landing page. With `?follow=office`,
 * `team:<REGION>` or `engineer:<id>` it shows that follow-up page (output, time and quality, load)
 * instead; Back returns to the Dashboard.
 */
export const TechnicalOfficeManagerDashboard: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const follow = parseFollow(searchParams.get('follow'));
  if (follow) {
    const back = () => {
      const next = new URLSearchParams(searchParams);
      next.delete('follow');
      setSearchParams(next);
    };
    return <TeamFollowUpPage scope={follow.scope} id={follow.id} onBack={back} />;
  }
  return <ManagerDashboardEntry />;
};

/** R13-12 (D9): the pilot layout for a user whose "New design" switch is on; the classic page otherwise (and while the switch loads). */
const ManagerDashboardEntry: React.FC = () => {
  const pilot = useUiPilotR13();
  if (pilot.loading) return null;
  if (pilot.state?.enabled) {
    return (
      <PilotProvider enabled>
        <TechnicalOfficeManagerPilotDashboard />
      </PilotProvider>
    );
  }
  return <ManagerDashboardHome />;
};

/**
 * What needs attention, the cards (each opens the Incoming page already filtered), today (received per
 * region, done and not done, and the forecast to 17:00), progress per region and each engineer's work
 * now and performance for today, this week or this month, and where quotations wait. Updates when the
 * work changes. A name of an engineer, a team or the whole office opens its follow-up page.
 */
const ManagerDashboardHome: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser, hasPermission } = useAuth();
  const [period, setPeriod] = useState<OverviewPeriod>('week');
  const dash = useTechnicalOfficeManagerHome(period);
  const data = dash.data;
  // "Waiting on Sales" opens the Sales list only for a reader whose menu has it (an administrator).
  const canOpenSales = overviewLinkAccess([...(currentUser?.roles || []), currentUser?.role || ''], hasPermission).sales;
  const attention: AttentionChip[] | null = data
    ? data.insights.attention.map((a) => {
        const link = a.target ? attentionLink(a.target, canOpenSales) : null;
        return { ...a, onPick: link ? () => navigate(link) : undefined };
      })
    : null;

  return (
    <DashboardShell
      testId="to-manager-dashboard"
      generatedAt={data?.overview.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading}
      error={dash.error}
      onRefresh={() => void dash.refresh()}
      note="Updates when the work changes. Days count Sunday to Thursday only."
      attention={attention}
      actions={
        <>
          <button type="button" className="eq-btn2" onClick={() => navigate(managerFollowLink('office'))}>
            <Users className="h-3.5 w-3.5" aria-hidden /> Whole office
          </button>
          <PeriodSwitch value={period} onChange={setPeriod} />
        </>
      }
    >
      <ManagerCards summary={data?.summary ?? null} onOpen={navigate} />
      {data && (
        <>
          <ManagerTodayPanel today={data.today} forecast={data.insights.forecast} onOpen={navigate} />
          <RegionProgressPanel regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />
          <ManagerEngineersPanel
            engineers={data.overview.engineers}
            teams={data.overview.teams}
            total={data.overview.total}
            period={data.overview.period}
            onEngineer={(id) => navigate(engineerIncomingLink(id))}
            onFollow={(scope, id) => navigate(managerFollowLink(scope, id))}
            onQuotation={(inquiryId) => navigate(quotationFlowLinks.technicalOffice(inquiryId))}
          />
          <BottleneckPanel insights={data.insights} />
        </>
      )}
    </DashboardShell>
  );
};
