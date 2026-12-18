import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DashboardShell, type AttentionChip } from '../dashboard/DashboardShell';
import { useTechnicalOfficeManagerHome } from '../dashboard/useDashboardData';
import { attentionLink } from '../dashboard/dashboardLinks';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import type { OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { BottleneckPanel } from './BottleneckPanel';
import { ManagerCards, PeriodSwitch, RegionProgressPanel } from './ManagerDashboardParts';
import { ManagerEngineersPanel } from './ManagerEngineersPanel';
import { engineerIncomingLink } from './ManagerDashboardModel';

/**
 * The Technical Office manager's Dashboard (R3), his landing page: what needs attention, the cards
 * (each opens the Incoming page already filtered), progress per region (Local, Export Europe, Export
 * Africa, Export, Total) and each engineer's work now and performance for today, this week or this
 * month, and where quotations wait. Updates when the work changes.
 */
export const TechnicalOfficeManagerDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [period, setPeriod] = useState<OverviewPeriod>('week');
  const dash = useTechnicalOfficeManagerHome(period);
  const data = dash.data;
  const attention: AttentionChip[] | null = data
    ? data.insights.attention.map((a) => {
        const link = a.target ? attentionLink(a.target) : null;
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
      actions={<PeriodSwitch value={period} onChange={setPeriod} />}
    >
      <ManagerCards summary={data?.summary ?? null} onOpen={navigate} />
      {data && (
        <>
          <RegionProgressPanel regions={data.overview.regions} period={data.overview.period} onOpen={navigate} />
          <ManagerEngineersPanel
            engineers={data.overview.engineers}
            teams={data.overview.teams}
            total={data.overview.total}
            period={data.overview.period}
            onEngineer={(id) => navigate(engineerIncomingLink(id))}
            onQuotation={(inquiryId) => navigate(quotationFlowLinks.technicalOffice(inquiryId))}
          />
          <BottleneckPanel insights={data.insights} />
        </>
      )}
    </DashboardShell>
  );
};
