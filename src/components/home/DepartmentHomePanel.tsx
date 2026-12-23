import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { BOX_WAITING_TEXT, HOME_WAITING_ROWS, type BoxDepartment, type HomePlan } from '../../domain/homePage';
import type { FlowPage } from '../../services/quotationFlowApiService';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { DashboardShell } from '../dashboard/DashboardShell';
import { departmentBoxLink, overviewCardLink, overviewLinkAccess } from '../dashboard/dashboardLinks';
import { useDepartmentHome } from '../dashboard/useDashboardData';
import { agoText } from '../quotation-flow/ToFlowModel';
import { LateBadge, lateRowClass } from '../quotation-flow/LateBadge';

/**
 * The home of Costing, Procurement, Planning and Finance (R5): the department's own counts (its section of the
 * company overview; each card opens its list) and, for a box department, the first quotations waiting in its box,
 * each opening that quotation in the box.
 */
export const DepartmentHomePanel: React.FC<{ plan: HomePlan; workPath: string }> = ({ plan, workPath }) => {
  const navigate = useNavigate();
  const { currentUser, hasPermission } = useAuth();
  const home = useDepartmentHome(plan.boxDepartment, HOME_WAITING_ROWS);
  const data = home.data;
  const can = overviewLinkAccess([...(currentUser?.roles || []), currentUser?.role || ''], hasPermission);
  const section = data?.overview.section ?? null;
  const attention = data
    ? data.overview.attention.map((a) => {
        const link = overviewCardLink(a.section, a.card, can);
        return { key: a.key, label: a.label, detail: a.detail, count: a.count, tone: a.tone, ...(link ? { onPick: () => navigate(link) } : {}) };
      })
    : null;

  return (
    <DashboardShell
      testId="home-department"
      generatedAt={data?.overview.generatedAt}
      nowMs={home.nowMs}
      loading={home.loading}
      error={home.error}
      onRefresh={() => void home.refresh()}
      attention={attention}
    >
      {data && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="home-cards">
          {section?.cards.map((card) => {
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
          {!section && plan.boxDepartment && data.waiting && (
            <DashboardStatCard size="compact" label={BOX_WAITING_TEXT[plan.boxDepartment].title} value={data.waiting.total} onViewAll={() => navigate(workPath)} viewAllLabel="Open list" />
          )}
        </div>
      )}
      {data?.waiting && plan.boxDepartment && (
        <WaitingList department={plan.boxDepartment} page={data.waiting} nowMs={home.nowMs} onOpen={(id) => navigate(departmentBoxLink(plan.boxDepartment!, id))} onOpenAll={() => navigate(workPath)} />
      )}
    </DashboardShell>
  );
};

/** The first quotations waiting in a department's box: number, customer, where it is, and its last step. */
const WaitingList: React.FC<{ department: BoxDepartment; page: FlowPage; nowMs: number; onOpen: (inquiryId: string) => void; onOpenAll: () => void }> = ({
  department,
  page,
  nowMs,
  onOpen,
  onOpenAll,
}) => {
  const text = BOX_WAITING_TEXT[department];
  return (
    <section className="eq-panel p-4" aria-label={text.title} data-testid="home-waiting">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-[#002f60]">
          {text.title} <span className="font-normal text-slate-600">({page.total})</span>
        </h2>
        {page.total > page.rows.length && (
          <button type="button" className="text-[13px] text-[#0050a2] hover:underline" onClick={onOpenAll}>
            Show all {page.total}
          </button>
        )}
      </div>
      {page.rows.length === 0 ? (
        <p className="text-[13px] text-slate-700">{text.empty}</p>
      ) : (
        <ul className="divide-y divide-[#ccdcec] text-[13px]">
          {page.rows.map((row) => (
            <li key={row.inquiryId} className={`flex flex-wrap items-center gap-2 py-1.5 ${department !== 'planning' ? lateRowClass(row) : ''}`} data-testid="home-waiting-row" data-late={department !== 'planning' && row.late ? 'true' : undefined}>
              <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => onOpen(row.inquiryId)}>
                {row.inquiryNumber}
              </button>
              {/* The same Late word as the box (the server decides); Planning has no late rule, so it shows none. */}
              {department !== 'planning' && <LateBadge late={row.late} lateDepartment={row.lateDepartment} />}
              <span className="text-slate-700">{row.customerName || '—'}</span>
              <span className="text-slate-500">{row.stageLabel}</span>
              {row.lastActionAt && <span className="ml-auto text-slate-600">Last step {agoText(row.lastActionAt, nowMs)}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
