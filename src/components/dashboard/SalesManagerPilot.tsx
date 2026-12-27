import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Card } from '../ui/Card';
import type { SalesDashboard as SalesDashboardData } from '../../services/technicalOfficeDashboardApiService';
import { salesListLink } from './dashboardLinks';

export type ChipKey = 'TECHNICAL_OFFICE' | 'COSTING' | 'PRICED' | 'APPROVAL';
// The fourth figure is the manager's own queue: priced drafts whose approval-required pricing alarms wait for his approval.
const CHIPS: Array<{ key: ChipKey; label: string; managerOnly?: boolean }> = [
  { key: 'TECHNICAL_OFFICE', label: 'At the Technical Office' },
  { key: 'COSTING', label: 'At Costing' },
  { key: 'PRICED', label: 'Ready to issue' },
  { key: 'APPROVAL', label: 'Waiting for my approval', managerOnly: true },
];
const countOf = (d: SalesDashboardData, key: ChipKey) =>
  key === 'APPROVAL' ? d.totals.waitingForMyApproval : d.byWhereNow.find((w) => w.key === key)?.count ?? 0;

/**
 * The key figures beside the oldest quotations (R13-12, approved look): the number opens its list. For a Sales manager the name also
 * picks the figure, which narrows the Sales reps under it.
 */
export const SalesKeyFigures: React.FC<{ d: SalesDashboardData; team: boolean; chip: ChipKey | null; onChip: (chip: ChipKey | null) => void }> = ({ d, team, chip, onChip }) => {
  const navigate = useNavigate();
  const open = (key: ChipKey) => navigate(key === 'APPROVAL' ? salesListLink({ approval: true, team }) : salesListLink({ whereNow: key, team }));
  return (
    <Card data-testid="pilot-sales-chips">
      <dl className="-my-2 divide-y divide-line text-[15px]">
        {CHIPS.filter((c) => team || !c.managerOnly).map((c) => (
          <div key={c.key} className="flex items-baseline justify-between gap-3 py-2.5" data-testid={`pilot-sales-chip-${c.key}`}>
            <dt className="min-w-0 break-words text-muted">
              {team ? (
                <button
                  type="button"
                  className={`text-start hover:text-brand-500 ${chip === c.key ? 'font-semibold text-brand-500' : ''}`}
                  aria-pressed={chip === c.key}
                  onClick={() => onChip(chip === c.key ? null : c.key)}
                  data-testid={`pilot-sales-chip-${c.key}-select`}
                >
                  {c.label}
                </button>
              ) : (
                c.label
              )}
            </dt>{' '}
            <dd className="shrink-0">
              <button type="button" className="eq-link text-[16px] tabular-nums" onClick={() => open(c.key)} aria-label={`${c.label}: ${countOf(d, c.key)}. Open the list`} data-testid={`pilot-sales-chip-${c.key}-open`}>
                {countOf(d, c.key)}
              </button>
            </dd>
          </div>
        ))}
      </dl>
    </Card>
  );
};

/** The team's Sales reps, one line each, and the whole team under them. */
export const SalesRepCards: React.FC<{ d: SalesDashboardData; chip: ChipKey | null }> = ({ d, chip }) => {
  const reps = d.reps.filter((r) => (chip === 'PRICED' ? r.priced > 0 : true));
  return (
    <Card title={`Sales reps${chip ? ` (filtered: ${CHIPS.find((c) => c.key === chip)!.label})` : ''}`} subtitle="The team" data-testid="sales-reps">
      {reps.length === 0 ? (
        <p className="text-[15px] text-muted">No Sales rep matches.</p>
      ) : (
        <ul className="grid gap-3 text-[15px] sm:grid-cols-2">
          {reps.map((r) => (
            <li key={r.id} className="rounded-panel border border-line p-3">
              <p className="flex items-center gap-2.5">
                <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>
                  {r.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                </span>
                <b className="min-w-0 flex-1 break-words font-semibold text-ink">{r.name}</b>{' '}
                <span className="shrink-0 text-muted">
                  <b className="text-[18px] tabular-nums text-ink">{r.open}</b> open
                </span>
              </p>
              <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-[13px]">
                <Fact label="Waiting on Sales" value={r.waitingOnSales} returned={r.waitingOnSales > 0} />
                <Fact label="Priced" value={r.priced} />
                <Fact label="Sent this month" value={r.sentMonth} />
              </dl>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 rounded-field bg-brand-50 px-3 py-2 text-[13px] text-muted" data-testid="sales-reps-total">
        <span><b className="tabular-nums text-ink">{d.totals.open}</b> open</span>
        <span><b className="tabular-nums text-ink">{d.totals.waitingOnSales}</b> waiting on Sales</span>
        <span><b className="tabular-nums text-ink">{d.totals.priced}</b> priced</span>
        <span><b className="tabular-nums text-ink">{d.totals.sentMonth}</b> sent this month</span>
      </p>
    </Card>
  );
};

const Fact: React.FC<{ label: string; value: number; returned?: boolean }> = ({ label, value, returned = false }) => (
  <div className={`flex min-w-0 flex-col-reverse rounded-field px-1 py-1.5 ${returned ? 'bg-returned-tint' : 'bg-brand-50'}`}>
    <dt className="text-[12px] text-muted">{label}</dt>
    <dd className={`text-[15px] font-semibold tabular-nums ${returned ? 'text-returned' : 'text-ink'}`}>{value}</dd>
  </div>
);
