/**
 * Inside the manager's "Engineers' performance and today's forecast" (design thome): eight counts, the forecast to 17:00 and one
 * table of the engineers. Every other list and figure of the older page is one press further, under "More lists and figures".
 */
import React from 'react';
import type { ManagerInsights, AssignSummary, ManagerOverview } from '../../../services/technicalOfficeDashboardApiService';
import { MANAGER_CARDS, engineerIncomingLink, managerCard } from '../../quotation-flow/ManagerDashboardModel';
import { ManagerEngineersPanel } from '../../quotation-flow/ManagerEngineersPanel';
import { Forecast } from '../../quotation-flow/ManagerTodayPanel';
import { managerFollowLink } from '../dashboardLinks';

export const PerformanceFold: React.FC<{
  summary: AssignSummary;
  overview: ManagerOverview;
  insights: ManagerInsights;
  onOpen: (link: string) => void;
  onQuotation: (inquiryId: string) => void;
  children: React.ReactNode;
}> = ({ summary, overview, insights, onOpen, onQuotation, children }) => (
  <div className="space-y-4">
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 2xl:grid-cols-8" data-testid="performance-tiles">
      {MANAGER_CARDS.map((def) => {
        const card = managerCard(def, summary);
        return (
          <button key={def.view} type="button" className="rounded-[12px] bg-brand-50 px-3 py-2.5 text-left hover:bg-tint" onClick={() => onOpen(card.link)} title={card.split ?? def.hint}>
            <span className="block text-[13px] text-muted">{def.label}</span>
            <b className="text-[21px] font-bold tabular-nums text-ink">{card.count ?? '—'}</b>
          </button>
        );
      })}
    </div>
    <div>
      <h3 className="dl-title">Forecast to 17:00</h3>
      <Forecast forecast={insights.forecast} />
    </div>
    <ManagerEngineersPanel
      flat
      engineers={overview.engineers}
      teams={overview.teams}
      total={overview.total}
      period={overview.period}
      onEngineer={(id) => onOpen(engineerIncomingLink(id))}
      onFollow={(scope, id) => onOpen(managerFollowLink(scope, id))}
      onQuotation={onQuotation}
    />
    <details className="border-t border-line pt-3" data-testid="more-figures">
      <summary className="cursor-pointer text-[15px] font-semibold text-brand-500">More lists and figures</summary>
      <div className="mt-3 space-y-4">{children}</div>
    </details>
  </div>
);
