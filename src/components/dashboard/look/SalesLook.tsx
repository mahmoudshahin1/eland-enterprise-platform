import React from 'react';
import { SalesManagerFigures } from '../SalesManagerPilot';
import { SalesCards, SalesNowCharts, SalesOldest, SalesTrendCharts, salesDashboardNote, useSalesLinks } from '../SalesFigures';
import { salesListLink } from '../dashboardLinks';
import { useSalesStates, type useSalesDashboard } from '../useDashboardData';
import { LookPage, MoreOnThisPage } from './LookParts';
import { StateCards } from './StateCards';

/**
 * The Sales dashboard in the new look (R13-15): Finished, Pending and Late first, then everything the page showed before, from the same
 * server summary. A representative reads their own quotations, a Sales manager their regions, the Head of Sales every region.
 */
export const SalesLook: React.FC<{ dash: ReturnType<typeof useSalesDashboard> }> = ({ dash }) => {
  const d = dash.data;
  const states = useSalesStates();
  const { team, navigate, go } = useSalesLinks(d);
  const counts = states.data?.states ?? null;
  if (!d) return null;
  const oldest = d.oldest.length > 0 ? <SalesOldest d={d} elapsed /> : null;
  return (
    <LookPage
      title="Sales dashboard"
      note={salesDashboardNote(d)}
      testId={team ? 'sales-manager-pilot' : 'sales-rep-look'}
      generatedAt={d.generatedAt}
      nowMs={dash.nowMs}
      loading={dash.loading}
      errors={[dash.error, states.error]}
      onRefresh={() => {
        void dash.refresh();
        void states.refresh();
      }}
      attention={d.attention.map((a) => ({ ...a, onPick: () => go(a.key) }))}
    >
      {d.regionCoverageWarning && (
        <p role="alert" className="border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900" data-testid="region-coverage-warning">
          {d.regionCoverageWarning}
        </p>
      )}
      {d.noRegionAssigned ? (
        <p className="text-[13px]" data-testid="sales-no-region">No region is assigned to you yet.</p>
      ) : (
        <>
          <StateCards
            counts={counts}
            how={{
              finished: 'Issued to the customer this month',
              pending: `Open and not late${counts?.onHold ? `, ${counts.onHold} on hold` : ''}`,
              late: 'Over 3 working days in one department',
            }}
            onOpen={(state) => navigate(salesListLink({ state, team }))}
          />
          {team ? (
            <SalesManagerFigures d={d} work={oldest} />
          ) : (
            <>
              {oldest}
              <SalesCards d={d} />
            </>
          )}
          <SalesNowCharts d={d} />
          <MoreOnThisPage>
            {team && <SalesCards d={d} />}
            <SalesTrendCharts d={d} />
          </MoreOnThisPage>
        </>
      )}
    </LookPage>
  );
};
