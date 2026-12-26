import React, { useState } from 'react';
import { SalesKeyFigures, SalesRepCards, type ChipKey } from '../SalesManagerPilot';
import { SalesCards, SalesOldest, SalesTrendCharts, salesDashboardNote, useSalesLinks } from '../SalesFigures';
import { salesListLink } from '../dashboardLinks';
import { useSalesStates, type useSalesDashboard } from '../useDashboardData';
import { LookPage, MoreOnThisPage } from './LookParts';
import { SalesAttention, SalesRegionsCard, SalesWhereNowCard } from './SalesNow';
import { FigureCard, StateCards } from './StateCards';

/**
 * The Sales dashboard in the approved look (R13-15, shape A): the open quotations with Finished, Pending and Late first, then the oldest
 * beside what needs attention, where the quotations are now, the regions and the team, and every other number in a fold. One page for a
 * representative (their own quotations), a Sales manager (their regions) and the Head of Sales (every region), from the one server summary.
 */
export const SalesLook: React.FC<{ dash: ReturnType<typeof useSalesDashboard> }> = ({ dash }) => {
  const d = dash.data;
  const states = useSalesStates();
  const { team, navigate, go } = useSalesLinks(d);
  const [chip, setChip] = useState<ChipKey | null>(null);
  const counts = states.data?.states ?? null;
  if (!d) return null;
  const isTeam = Boolean(team);
  return (
    <LookPage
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
    >
      {d.regionCoverageWarning && (
        <p role="alert" className="rounded-field bg-near-tint px-3.5 py-2.5 text-[14px] text-near" data-testid="region-coverage-warning">
          {d.regionCoverageWarning}
        </p>
      )}
      {d.noRegionAssigned ? (
        <p className="text-[14px]" data-testid="sales-no-region">No region is assigned to you yet.</p>
      ) : (
        <>
          <StateCards
            counts={counts}
            lead={
              <div className="min-w-0" data-testid="pilot-sales-hero">
                <FigureCard
                  picture="folder"
                  label={team ? 'Open quotations in my regions' : 'My open quotations'}
                  value={d.totals.open}
                  note="Show the list"
                  onOpen={() => go('OPEN')}
                  testId="pilot-sales-hero-open"
                />
              </div>
            }
            how={{
              finished: 'Issued to the customer this month',
              pending: `Open and not late${counts?.onHold ? `, ${counts.onHold} on hold` : ''}`,
              late: 'Over 3 working days in one department',
            }}
            onOpen={(state) => navigate(salesListLink({ state, team }))}
          />
          <div className="grid items-start gap-[18px] lg:grid-cols-[minmax(0,1fr)_330px]">
            <SalesOldest d={d} elapsed />
            <div className="min-w-0 space-y-[18px]">
              <SalesAttention d={d} />
              <SalesKeyFigures d={d} team={isTeam} chip={chip} onChip={setChip} />
            </div>
          </div>
          <SalesWhereNowCard d={d} />
          <div className={`grid items-start gap-[18px] ${isTeam ? 'lg:grid-cols-2' : ''}`}>
            <SalesRegionsCard d={d} />
            {isTeam && <SalesRepCards d={d} chip={chip} />}
          </div>
          <MoreOnThisPage title="All my numbers, turnaround and top customers" startOpen>
            <SalesCards d={d} />
            <SalesTrendCharts d={d} />
          </MoreOnThisPage>
        </>
      )}
    </LookPage>
  );
};
