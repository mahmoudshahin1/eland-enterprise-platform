import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { Card, DataTable, KpiChip, KpiHero, PageHeader, StatusPill, type DataTableColumn } from '../ui/pilot';
import type { SalesDashboard as SalesDashboardData, SalesWhereNow } from '../../services/technicalOfficeDashboardApiService';
import { useSalesDashboard } from './useDashboardData';
import { salesListLink } from './dashboardLinks';

type ChipKey = 'TECHNICAL_OFFICE' | 'COSTING' | 'PRICED' | 'APPROVAL';
// The fourth chip is the manager's own queue: priced drafts whose approval-required pricing alarms wait for his approval.
// "Returned, waiting on Sales" stays on the classic dashboard and in the per-rep table.
const CHIPS: Array<{ key: ChipKey; label: string }> = [
  { key: 'TECHNICAL_OFFICE', label: 'At the Technical Office' },
  { key: 'COSTING', label: 'At Costing' },
  { key: 'PRICED', label: 'Ready to issue' },
  { key: 'APPROVAL', label: 'Waiting for my approval' },
];
const countOf = (d: SalesDashboardData, key: ChipKey) =>
  key === 'APPROVAL' ? d.totals.waitingForMyApproval : d.byWhereNow.find((w) => w.key === key)?.count ?? 0;

/**
 * R13-12 pilot 3 (UI_PILOT_R13): the Sales manager's dashboard. Same server summary and the same links as the classic
 * dashboard (scope per R13-0: the manager's regions, or all regions for the Head of Sales).
 */
export const SalesManagerPilot: React.FC<{ dash: ReturnType<typeof useSalesDashboard> }> = ({ dash }) => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const d = dash.data;
  const [chip, setChip] = useState<ChipKey | null>(null);
  const go = (whereNow?: SalesWhereNow | 'OPEN' | null, region?: string | null) => navigate(salesListLink({ whereNow, region, team: true }));
  const open = (key: ChipKey) => navigate(key === 'APPROVAL' ? salesListLink({ approval: true, team: true }) : salesListLink({ whereNow: key, team: true }));

  const hour = new Date().getHours();
  const greeting = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, ${(currentUser?.fullName || '').split(' ')[0] || 'there'}`;
  const regions = (d?.byRegion ?? []).filter((r) => r.region !== 'NONE' || r.open > 0);

  const reps = (d?.reps ?? []).filter((r) => {
    if (chip === 'PRICED') return r.priced > 0;
    return true;
  });
  const columns: Array<DataTableColumn<SalesDashboardData['reps'][number]>> = [
    { key: 'name', header: 'Sales rep', render: (r) => <span className="font-semibold">{r.name}</span> },
    { key: 'open', header: 'Open', align: 'right', render: (r) => <span className="tabular-nums">{r.open}</span> },
    { key: 'waiting', header: 'Waiting on Sales', align: 'right', render: (r) => <span className="tabular-nums">{r.waitingOnSales}</span> },
    { key: 'priced', header: 'Priced', align: 'right', render: (r) => <span className="tabular-nums">{r.priced}</span> },
    { key: 'sent', header: 'Sent this month', align: 'right', render: (r) => <span className="tabular-nums">{r.sentMonth}</span> },
  ];

  return (
    <div className="space-y-4" data-testid="sales-manager-pilot">
      <PageHeader title={greeting} subtitle="Open quotations in the regions you manage" />
      {dash.error && <p role="alert" className="text-[13px] text-red-700">{dash.error}</p>}
      {d?.regionCoverageWarning && (
        <p role="alert" className="border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] text-amber-900" data-testid="region-coverage-warning">
          {d.regionCoverageWarning}
        </p>
      )}
      {d?.noRegionAssigned && <p className="text-[13px]" data-testid="sales-no-region">No region is assigned to you yet.</p>}
      {d && !d.noRegionAssigned && (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-1" data-testid="pilot-sales-hero">
              <KpiHero label="Open quotations in my regions" value={d.totals.open} />
              <button type="button" className="mt-2 text-[12px] font-semibold underline" onClick={() => go('OPEN')} data-testid="pilot-sales-hero-open">
                Show the list
              </button>
            </div>
            <div className="lg:col-span-2 grid grid-cols-2 gap-3" data-testid="pilot-sales-chips">
              {CHIPS.map((c) => (
                <KpiChip key={c.key} testId={`pilot-sales-chip-${c.key}`} label={c.label} value={countOf(d, c.key)} selected={chip === c.key} onSelect={() => setChip(chip === c.key ? null : c.key)} onOpen={() => open(c.key)} />
              ))}
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="pilot-sales-regions">
            {regions.map((r) => (
              <Card key={r.region} data-testid={`pilot-sales-region-${r.region}`}>
                <div className="flex items-center justify-between">
                  <button type="button" className="text-[14px] font-bold underline" onClick={() => go('OPEN', r.region)}>
                    {r.label}
                  </button>
                  <StatusPill tone="info">{r.open} open</StatusPill>
                </div>
                <ul className="mt-2 space-y-1 text-[12px]">
                  {(['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'RETURNED'] as const).map((k) => (
                    <li key={k} className="flex justify-between">
                      <button type="button" className="underline" onClick={() => go(k, r.region)}>
                        {k === 'TECHNICAL_OFFICE' ? 'Technical Office' : k === 'PROCUREMENT' ? 'Procurement' : k === 'COSTING' ? 'Costing' : 'Returned to Sales'}
                      </button>
                      <span className="tabular-nums font-semibold">{r.counts[k]}</span>
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>

          <div>
            <p className="text-[13px] font-semibold mb-2">Sales reps{chip ? ` (filtered: ${CHIPS.find((c) => c.key === chip)!.label})` : ''}</p>
            <DataTable columns={columns} rows={reps} rowKey={(r) => r.id} emptyText="No Sales rep matches." />
          </div>
        </>
      )}
    </div>
  );
};
