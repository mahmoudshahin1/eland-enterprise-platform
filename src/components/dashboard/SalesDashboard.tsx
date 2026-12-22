import React from 'react';
import { useNavigate } from 'react-router-dom';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import type { SalesWhereNow } from '../../services/technicalOfficeDashboardApiService';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { DashboardShell } from './DashboardShell';
import { BarList, ChartFrame, ColumnTrend, SERIES_COLORS, StackedBar } from './DashboardCharts';
import { useSalesDashboard } from './useDashboardData';
import { salesListLink } from './dashboardLinks';
import { PilotProvider, useUiPilotR13 } from '../ui/pilot';
import { SalesManagerPilot } from './SalesManagerPilot';

/** The four open groups drawn per region, in the fixed series order. */
const REGION_PARTS: Array<{ key: SalesWhereNow; label: string }> = [
  { key: 'TECHNICAL_OFFICE', label: 'Technical Office' },
  { key: 'PROCUREMENT', label: 'Procurement' },
  { key: 'COSTING', label: 'Costing' },
  { key: 'RETURNED', label: 'Returned to Sales' },
];

/**
 * The Sales dashboard (item 18): a rep sees their own quotations, a Sales manager the team, from the
 * one server summary. Every card, bar and part opens the Sales list filtered to what it counts
 * (item 31). Interactive charts: hover or focus a bar for its numbers, "Show table" for the figures.
 */
export const SalesDashboard: React.FC = () => {
  const navigate = useNavigate();
  const dash = useSalesDashboard();
  const d = dash.data;
  const team = d?.scope === 'team';
  const pilot = useUiPilotR13();
  const go = (whereNow?: SalesWhereNow | 'OPEN' | null, region?: string | null) => navigate(salesListLink({ whereNow, region, team }));

  const regionNames = d?.byRegion?.filter((r) => r.region !== 'NONE' && (r.open > 0 || Object.values(r.counts).some((v) => v > 0))).map((r) => r.label) ?? [];
  const dashboardNote = !team
    ? 'Your quotations.'
    : d && d.byRegion.filter((r) => r.region !== 'NONE').length >= 3 && regionNames.length !== 1
      ? 'Head of Sales — All Sales Regions overview.'
      : regionNames.length === 1
        ? `${regionNames[0]} division — your team’s quotations.`
        : 'Your team’s quotations.';

  // R13-12 (D9): a Sales manager whose "New design" switch is on sees the pilot layout (same data, same links).
  if (team && pilot.state?.enabled) {
    return (
      <PilotProvider enabled>
        <SalesManagerPilot dash={dash} />
      </PilotProvider>
    );
  }

  return (
    <DashboardShell
      testId="sales-dashboard"
      generatedAt={d?.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading}
      error={dash.error}
      onRefresh={() => void dash.refresh()}
      note={dashboardNote}
      attention={d ? d.attention.map((a) => ({ ...a, onPick: () => go(a.key) })) : null}
    >
      {d?.regionCoverageWarning && (
        <p role="alert" className="border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900" data-testid="region-coverage-warning">
          {d.regionCoverageWarning}
        </p>
      )}
      {d && d.noRegionAssigned && (
        <section className="eq-panel p-4" aria-label="No region assigned" data-testid="sales-no-region">
          <p className="text-[13px] text-slate-700">No region is assigned to you yet.</p>
        </section>
      )}
      {d && !d.noRegionAssigned && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="sales-cards">
            <DashboardStatCard size="compact" label="Open quotations" value={d.totals.open} subtitle="Not yet priced" onViewAll={() => go('OPEN')} viewAllLabel="Show" />
            <DashboardStatCard size="compact" label="At the Technical Office" value={d.totals.atTechnicalOffice} onViewAll={() => go('TECHNICAL_OFFICE')} viewAllLabel="Show" />
            <DashboardStatCard size="compact" label="At Costing" value={d.totals.atCosting} onViewAll={() => go('COSTING')} viewAllLabel="Show" />
            <DashboardStatCard size="compact" label="Waiting on Sales" value={d.totals.waitingOnSales} subtitle="Returned for changes" onViewAll={() => go('RETURNED')} viewAllLabel="Show" />
            <DashboardStatCard size="compact" label="Priced, ready to send" value={d.totals.priced} onViewAll={() => go('PRICED')} viewAllLabel="Show" />
            <DashboardStatCard size="compact" label="Drafts not sent" value={d.totals.drafts} onViewAll={() => go('DRAFT')} viewAllLabel="Show" />
            <DashboardStatCard
              size="compact"
              label="Sent this month"
              value={d.totals.sentMonth}
              subtitle="To the Technical Office"
              onViewAll={() => navigate(salesListLink({ team, sentFrom: d.totals.sentMonthFrom }))}
              viewAllLabel="Show"
            />
            <DashboardStatCard
              size="compact"
              label="Turnaround"
              value={d.totals.avgTurnaroundDays == null ? '—' : `${d.totals.avgTurnaroundDays} days`}
              subtitle={`Average from sent to priced, working days, last 30 days (${d.totals.turnaroundMeasured} quotations)`}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartFrame title="Where the quotations are now" rows={d.byWhereNow.map((w) => ({ label: w.label, value: w.count }))} testId="sales-where-now">
              <BarList data={d.byWhereNow.map((w) => ({ key: w.key, label: w.label, value: w.count, hint: `${w.label}: ${w.count}`, onPick: () => go(w.key) }))} />
            </ChartFrame>
            <ChartFrame
              title="Open per region"
              rows={d.byRegion.map((r) => ({ label: r.label, value: REGION_PARTS.map((p) => `${p.label} ${r.counts[p.key]}`).join(' · ') }))}
              valueHead="Open"
              testId="sales-by-region"
            >
              <div className="space-y-4">
                {d.byRegion.map((r) => (
                  <div key={r.region}>
                    <p className="mb-1 text-[12px] text-slate-700">
                      <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => go('OPEN', r.region)}>
                        {r.label}
                      </button>{' '}
                      · {r.open} open
                    </p>
                    <StackedBar
                      parts={REGION_PARTS.map((p, i) => ({
                        key: p.key,
                        label: p.label,
                        value: r.counts[p.key],
                        color: SERIES_COLORS[i],
                        hint: `${r.label}, ${p.label}: ${r.counts[p.key]}`,
                        onPick: () => go(p.key, r.region),
                      }))}
                    />
                  </div>
                ))}
              </div>
            </ChartFrame>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartFrame title="Sent to the Technical Office per working day" rows={d.trend.map((t) => ({ label: t.day, value: t.total }))} testId="sales-trend">
              <ColumnTrend data={d.trend} unit="sent" />
            </ChartFrame>
            <ChartFrame title="Top customers (last 90 days)" rows={d.customers.map((c) => ({ label: c.name, value: c.quotations }))} valueHead="Quotations">
              <BarList
                data={d.customers.map((c) => ({
                  key: c.name,
                  label: c.name,
                  value: c.quotations,
                  hint: `${c.name}: ${c.quotations} quotations`,
                  onPick: () => navigate(salesListLink({ team, customer: c.name, dateFrom: d.customersFrom })),
                }))}
              />
            </ChartFrame>
          </div>

          {d.oldest.length > 0 && (
            <section className="eq-panel p-4" aria-label="Oldest open" data-testid="sales-oldest">
              <h3 className="mb-2 text-[14px] font-semibold text-[#002f60]">Oldest open quotations</h3>
              <ul className="divide-y divide-[#ccdcec] text-[13px]">
                {d.oldest.map((o) => (
                  <li key={o.inquiryId} className="flex flex-wrap items-center gap-2 py-1.5">
                    <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => navigate(quotationFlowLinks.sales(o.inquiryId))}>
                      {o.number}
                    </button>
                    <span className="text-slate-700">{o.customerName}</span>
                    <span className="text-slate-500">{o.whereNow}</span>
                    <span className="ml-auto tabular-nums text-slate-800">{o.days} working days since sent</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {team && d.reps.length > 0 && (
            <section className="eq-panel overflow-x-auto p-0" aria-label="The team" data-testid="sales-reps">
              <table className="eq-table w-full text-[12px]">
                <thead>
                  <tr>
                    <th className="text-left">Sales rep</th>
                    <th className="text-right">Open</th>
                    <th className="text-right">Waiting on Sales</th>
                    <th className="text-right">Priced</th>
                    <th className="text-right">Sent this month</th>
                  </tr>
                </thead>
                <tbody>
                  {d.reps.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td className="text-right tabular-nums">{r.open}</td>
                      <td className="text-right tabular-nums">{r.waitingOnSales}</td>
                      <td className="text-right tabular-nums">{r.priced}</td>
                      <td className="text-right tabular-nums">{r.sentMonth}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </DashboardShell>
  );
};
