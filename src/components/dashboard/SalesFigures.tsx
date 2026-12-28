/**
 * The figures of the Sales dashboard (item 18), one component per block, from the one server summary. The classic page and the new look
 * (R13-15) show the same blocks. Every card, bar and part opens the Sales list filtered to what it counts (item 31).
 */
import React from 'react';
import { NavIcon } from '../layout/navIcons';
import { useNavigate } from 'react-router-dom';
import { formatElapsed } from '../../domain/elapsedFormat';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import type { SalesDashboard as SalesDashboardData, SalesWhereNow } from '../../services/technicalOfficeDashboardApiService';
import { SALES_WHERE_NOW_LABEL } from '../../domain/salesDashboard';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { Row, RowList, RowNumber } from '../ui/Row';
import { BarList, ChartFrame, WorkingDayTrend, SERIES_COLORS, StackedBar } from './DashboardCharts';
import { salesListLink } from './dashboardLinks';
import { LateBadge } from '../quotation-flow/LateBadge';

/** The four open groups drawn per region, in the fixed series order. */
const REGION_PARTS: Array<{ key: SalesWhereNow; label: string }> = [
  { key: 'TECHNICAL_OFFICE', label: 'Technical Office' },
  { key: 'PROCUREMENT', label: 'Procurement' },
  { key: 'COSTING', label: 'Costing' },
  { key: 'RETURNED', label: 'Returned to Sales' },
];

/** Where the numbers of a summary go: the reader's own list, or the whole team's for a Sales manager. */
export function useSalesLinks(d: SalesDashboardData | null) {
  const navigate = useNavigate();
  const team = d?.scope === 'team';
  const go = (whereNow?: SalesWhereNow | 'OPEN' | null, region?: string | null) => navigate(salesListLink({ whereNow, region, team }));
  return { team, navigate, go };
}

/** Whose quotations the page counts, in a line. */
export function salesDashboardNote(d: SalesDashboardData | null): string {
  if (d?.scope !== 'team') return 'Your quotations.';
  const regionNames = d.byRegion?.filter((r) => r.region !== 'NONE' && (r.open > 0 || Object.values(r.counts).some((v) => v > 0))).map((r) => r.label) ?? [];
  if (d.byRegion.filter((r) => r.region !== 'NONE').length >= 3 && regionNames.length !== 1) return 'Head of Sales — All Sales Regions overview.';
  return regionNames.length === 1 ? `${regionNames[0]} division — your team’s quotations.` : 'Your team’s quotations.';
}

/** The eight cards; each opens its list (the turnaround has none). */
export const SalesCards: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { team, navigate, go } = useSalesLinks(d);
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-testid="sales-cards">
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="folder" label="Open quotations" value={d.totals.open} subtitle="Not yet priced" onViewAll={() => go('OPEN')} viewAllLabel="Show" />
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="cable" label="At the Technical Office" value={d.totals.atTechnicalOffice} onViewAll={() => go('TECHNICAL_OFFICE')} viewAllLabel="Show" />
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="calc" label="At Costing" value={d.totals.atCosting} onViewAll={() => go('COSTING')} viewAllLabel="Show" />
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="back" label="Waiting on Sales" value={d.totals.waitingOnSales} subtitle="Returned for changes" onViewAll={() => go('RETURNED')} viewAllLabel="Show" />
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="send" label="Priced, offer to approve" value={d.totals.priced} subtitle={d.totals.pricedLate ? <span className="font-semibold text-late">{d.totals.pricedLate} late</span> : undefined} onViewAll={() => go('PRICED')} viewAllLabel="Show" />
      <DashboardStatCard size="compact" className="!border !border-solid !border-line" picture="edit" label="Drafts not sent" value={d.totals.drafts} onViewAll={() => go('DRAFT')} viewAllLabel="Show" />
      <DashboardStatCard
        size="compact" className="!border !border-solid !border-line"
        picture="box"
        label="Sent this month"
        value={d.totals.sentMonth}
        subtitle="To the Technical Office"
        onViewAll={() => navigate(salesListLink({ team, sentFrom: d.totals.sentMonthFrom }))}
        viewAllLabel="Show"
      />
      <DashboardStatCard
        size="compact" className="!border !border-solid !border-line"
        picture="wait"
        label="Turnaround"
        value={d.totals.avgTurnaroundDays == null ? '—' : `${d.totals.avgTurnaroundDays} days`}
        subtitle={`Average from sent to priced, working days, last 30 days (${d.totals.turnaroundMeasured} quotations)`}
      />
    </div>
  );
};

/** Where the quotations are now, and the open ones per region. */
export const SalesNowCharts: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { go } = useSalesLinks(d);
  return (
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
                <button type="button" className="font-semibold text-brand-500 hover:underline" onClick={() => go('OPEN', r.region)}>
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
  );
};

/** Sent per working day, and the top customers. */
export const SalesTrendCharts: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { team, navigate } = useSalesLinks(d);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <ChartFrame title="Sent to the Technical Office per working day" rows={d.trend.map((t) => ({ label: t.day, value: t.total }))} testId="sales-trend">
        <WorkingDayTrend data={d.trend} unit="sent" />
      </ChartFrame>
      <ChartFrame title="Top customers (last 90 days)" rows={d.customers.map((c) => ({ label: c.name, value: c.quotations }))} valueHead="Quotations">
        <BarList
          ranked="quotations"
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
  );
};

/** The oldest open quotations; a number opens its quotation. `elapsed`: ages as "1 d 6 h" with the working days beside. */
export const SalesOldest: React.FC<{ d: SalesDashboardData; elapsed?: boolean }> = ({ d, elapsed = false }) => {
  const navigate = useNavigate();
  return (
    <section className="eq-panel eq-panel-pad min-w-0" aria-label="Oldest open" data-testid="sales-oldest">
      <h3 className="eq-h2 mb-3">Oldest open quotations</h3>
      {d.oldest.length === 0 && <p className="text-[15px] text-muted">No quotation that was sent is still open.</p>}
      <RowList label="Oldest open quotations">
        {d.oldest.map((o) => (
          <Row key={o.inquiryId} tone={o.late ? 'late' : o.whereNow === SALES_WHERE_NOW_LABEL.RETURNED ? 'returned' : 'info'} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px]">
            <span className="eq-icotile" aria-hidden>
              <NavIcon name="doc" />
            </span>
            <span className="min-w-0 flex-1 basis-[200px]">
              <RowNumber onClick={() => navigate(quotationFlowLinks.sales(o.inquiryId))}>{o.number}</RowNumber>
              <span className="block break-words text-[15px] text-muted">
                {o.customerName} · {o.whereNow}
              </span>
            </span>
            <LateBadge late={o.late} />
            <span className="text-[13px] tabular-nums text-muted">
              {elapsed && o.ageMs != null ? `${formatElapsed(o.ageMs)} · ${o.days} working days` : `${o.days} working days`} since sent
            </span>
          </Row>
        ))}
      </RowList>
    </section>
  );
};

/** The team's Sales reps. */
export const SalesReps: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  return (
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
  );
};
