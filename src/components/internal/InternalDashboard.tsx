import React from 'react';
import { useNavigate } from 'react-router-dom';
import { InternalPortalTab } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { DashboardShell } from '../dashboard/DashboardShell';
import { BarList, ChartFrame } from '../dashboard/DashboardCharts';
import { useCompanyOverview } from '../dashboard/useDashboardData';
import { overviewCardLink, overviewFlowLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { countLabel } from '../../utils/plainCounts';

interface InternalDashboardProps {
  /** Kept for the shell; the overview has no actions of its own. */
  onNavigateTab?: (tab: InternalPortalTab) => void;
}

/**
 * The internal home (item 30): a read-only overview of the whole company that every internal user can
 * open, one section per department, read from one server summary. It has no actions: a number opens
 * its list only where the reader's role can open that list, otherwise it is plain text. Each
 * department keeps its own dashboard.
 */
export const InternalDashboard: React.FC<InternalDashboardProps> = () => {
  const { currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const overview = useCompanyOverview();
  const data = overview.data;
  const can = overviewLinkAccess([...(currentUser?.roles || []), currentUser?.role || ''], hasPermission);

  return (
    <div className="space-y-6" data-testid="company-overview">
      <section className="relative overflow-hidden bg-[#0050a2] px-[26px] py-6 text-white">
        <img src="/customer-home/hero-drums.jpg" alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-[0.22]" />
        <div className="relative min-w-0">
          <span className="block text-[12px] tracking-[0.14em] text-[#ccdcec]">INTERNAL WORKSPACE · COMPANY OVERVIEW</span>
          <h1 className="mt-1 text-[30px] font-normal uppercase leading-tight text-white">
            Welcome back{currentUser?.fullName ? `, ${currentUser.fullName.split(' ')[0]}` : ''}
          </h1>
          <p className="mt-1.5 max-w-3xl text-[15px] text-[#eef4fa]">Where the work stands in every department today.</p>
        </div>
      </section>

      <DashboardShell
        generatedAt={data?.generatedAt}
        nowMs={overview.nowMs}
        loading={overview.loading}
        error={overview.error}
        onRefresh={() => void overview.refresh()}
        note="Read-only. Each department has its own dashboard for its work."
        attention={
          data
            ? (data.attention ?? []).map((a) => {
                const link = overviewCardLink(a.section, a.card, can);
                return { key: a.key, label: a.label, detail: a.detail, count: a.count, tone: a.tone, ...(link ? { onPick: () => navigate(link) } : {}) };
              })
            : null
        }
      >
        {data && (
          <>
            <ChartFrame title="Where the quotations are now" rows={data.flow.map((f) => ({ label: f.label, value: f.value }))} testId="overview-flow">
              <BarList
                data={data.flow.map((f) => {
                  const link = overviewFlowLink(f.groups ?? [], can);
                  return { key: f.key, label: f.label, value: f.value, hint: `${f.label}: ${countLabel(f.value, 'quotation')} now`, ...(link ? { onPick: () => navigate(link) } : {}) };
                })}
              />
            </ChartFrame>
            <div className="grid gap-4 xl:grid-cols-2">
              {data.sections.map((section) => (
                <section key={section.key} className="space-y-2" aria-label={section.label} data-testid={`overview-${section.key}`}>
                  <h2 className="text-[15px] font-semibold text-[#002f60]">{section.label}</h2>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
                    {section.cards.map((card) => {
                      const link = overviewCardLink(section.key, card.key, can);
                      return (
                        <DashboardStatCard
                          key={card.key}
                          size="compact"
                          label={card.label}
                          value={card.value}
                          subtitle={card.tone === 'critical' && card.value > 0 ? <span className="font-semibold text-red-700">Needs attention</span> : undefined}
                          {...(link ? { onViewAll: () => navigate(link), viewAllLabel: 'Open list' } : {})}
                        />
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </DashboardShell>
    </div>
  );
};
