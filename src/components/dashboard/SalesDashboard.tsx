import React from 'react';
import { useUiPilotR13 } from '../ui/pilot';
import { DashboardShell } from './DashboardShell';
import { SalesCards, SalesNowCharts, SalesOldest, SalesReps, SalesTrendCharts, salesDashboardNote, useSalesLinks } from './SalesFigures';
import { useSalesDashboard } from './useDashboardData';
import { SalesLook } from './look/SalesLook';

/**
 * The Sales dashboard (item 18): a rep sees their own quotations, a Sales manager the team, from the
 * one server summary. Every card, bar and part opens the Sales list filtered to what it counts
 * (item 31). The page above it names it. Interactive charts: hover or focus a bar for its numbers, "Show table" for the figures.
 */
export const SalesDashboard: React.FC = () => {
  const dash = useSalesDashboard();
  const d = dash.data;
  const pilot = useUiPilotR13();
  const { team, go } = useSalesLinks(d);

  // R13-12 (D9), R13-15: with the "New design" switch on, the new look (same data, same links, plus Finished, Pending and Late).
  if (d && pilot.state?.enabled) return <SalesLook dash={dash} />;

  return (
    <DashboardShell
      testId="sales-dashboard"
      generatedAt={d?.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading}
      error={dash.error}
      onRefresh={() => void dash.refresh()}
      note={salesDashboardNote(d)}
      attention={d ? d.attention.map((a) => ({ ...a, onPick: () => go(a.key) })) : null}
    >
      {d?.regionCoverageWarning && (
        <p role="alert" className="rounded-field bg-near-tint px-3.5 py-2.5 text-[14px] text-near" data-testid="region-coverage-warning">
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
          <SalesCards d={d} />
          <SalesNowCharts d={d} />
          <SalesTrendCharts d={d} />
          {d.oldest.length > 0 && <SalesOldest d={d} />}
          {team && d.reps.length > 0 && <SalesReps d={d} />}
        </>
      )}
    </DashboardShell>
  );
};
