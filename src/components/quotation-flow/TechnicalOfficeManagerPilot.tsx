import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useTechnicalOfficeManagerHome } from '../dashboard/useDashboardData';
import { managerFollowLink } from '../dashboard/dashboardLinks';
import { Card, DataTable, KpiChip, KpiHero, PageHeader, PeriodSwitch as PilotPeriodSwitch, SolidCard, StatusPill, type DataTableColumn } from '../ui/pilot';
import { flowErrorMessage, quotationFlowApi, type PilotCount, type TechnicalOfficeManagerPilot } from '../../services/quotationFlowApiService';
import type { EngineerOverviewRow, OverviewPeriod } from '../../domain/technicalOfficeManagerOverview';
import { FlowCountersPanel } from './FlowCounters';
import { PERIOD_WORDS, engineerIncomingLink, managerCard, percentText, workingDaysText, MANAGER_CARDS } from './ManagerDashboardModel';

/** The Tracking list a pilot number opens: the Technical Office page, Tracking view, with the filter the number counted. */
export function trackingLink(count: PilotCount): string {
  const q = new URLSearchParams({ tab: 'quotations', view: 'tracking' });
  for (const [k, v] of Object.entries(count.open.query)) if (k !== 'scope') q.set(k, v);
  return `/internal/technical-office?${q.toString()}`;
}

type ChipKey = 'in_box' | 'in_progress' | 'late' | 'done_today';
const CHIPS: Array<{ key: ChipKey; view: 'unassigned' | 'in_progress' | 'late' | 'done_today'; label: string }> = [
  { key: 'in_box', view: 'unassigned', label: 'In the box' },
  { key: 'in_progress', view: 'in_progress', label: 'In progress' },
  { key: 'late', view: 'late', label: 'Late' },
  { key: 'done_today', view: 'done_today', label: 'Done today' },
];

const PERIODS: Array<{ value: OverviewPeriod; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
];

/** R13-12 pilot 1 (UI_PILOT_R13): the Technical Office manager's dashboard. Same data and links as the classic page. */
export const TechnicalOfficeManagerPilotDashboard: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser, jwtToken } = useAuth();
  const token = jwtToken || '';
  const [period, setPeriod] = useState<OverviewPeriod>('week');
  const [chip, setChip] = useState<ChipKey | null>(null);
  const dash = useTechnicalOfficeManagerHome(period);
  const data = dash.data;
  const [pilot, setPilot] = useState<TechnicalOfficeManagerPilot | null>(null);
  const [pilotError, setPilotError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    quotationFlowApi
      .managerPilot(token)
      .then((p) => !cancelled && (setPilot(p), setPilotError(null)))
      .catch((e) => !cancelled && setPilotError(flowErrorMessage(e, 'The workload numbers could not be loaded.')));
    return () => {
      cancelled = true;
    };
  }, [token, dash.nowMs]);

  const card = (view: (typeof CHIPS)[number]['view']) => managerCard(MANAGER_CARDS.find((c) => c.view === view)!, data?.summary ?? null);
  const total = data?.overview.total;
  const greeting = `Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${(currentUser?.fullName || '').split(' ')[0] || 'there'}`;
  const open = data?.summary.cards.open?.total ?? null;

  const engineers = (data?.overview.engineers ?? []).filter((e) => {
    if (chip === 'in_progress') return e.open > 0;
    if (chip === 'late') return e.late > 0;
    if (chip === 'done_today') return e.finished > 0;
    return true;
  });
  const columns: Array<DataTableColumn<EngineerOverviewRow>> = [
    {
      key: 'name',
      header: 'Engineer',
      render: (e) => (
        <button type="button" className="font-semibold underline" onClick={() => navigate(managerFollowLink('engineer', e.id))} data-testid="pilot-engineer-follow">
          {e.name}
        </button>
      ),
    },
    {
      key: 'open',
      header: 'Open',
      align: 'right',
      render: (e) => (
        <button type="button" className="tabular-nums underline" onClick={() => navigate(engineerIncomingLink(e.id))} aria-label={`Open work of ${e.name}`}>
          {e.open}
        </button>
      ),
    },
    { key: 'finished', header: `Finished ${PERIOD_WORDS[period]}`, align: 'right', render: (e) => <span className="tabular-nums">{e.finished}</span> },
    { key: 'avg', header: 'Average working days', align: 'right', render: (e) => <span className="tabular-nums">{workingDaysText(e.avgWorkingDays)}</span> },
    { key: 'ontime', header: 'On time', align: 'right', render: (e) => <span className="tabular-nums">{percentText(e.onTimePct)}</span> },
    { key: 'late', header: 'Late now', align: 'right', render: (e) => (e.late > 0 ? <StatusPill tone="critical">{e.late}</StatusPill> : <span className="tabular-nums">0</span>) },
  ];

  return (
    <div className="space-y-4" data-testid="to-manager-pilot">
      <PageHeader
        title={greeting}
        subtitle={data ? `${PERIOD_WORDS[period]}, days count Sunday to Thursday only` : undefined}
        actions={
          <>
            <button type="button" className="pilot-pressable px-3 py-1.5 text-[13px] font-semibold border" style={{ borderColor: 'var(--pilot-border)' }} onClick={() => navigate(managerFollowLink('office'))} data-testid="pilot-whole-office">
              <Users className="inline h-4 w-4 mr-1" aria-hidden /> Whole office
            </button>
            <PilotPeriodSwitch<OverviewPeriod> value={period} onChange={setPeriod} options={PERIODS} />
          </>
        }
      />
      {dash.error && <p role="alert" className="text-[13px] text-red-700">{dash.error}</p>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2" data-testid="pilot-hero">
          <KpiHero label="Open in Technical Office" value={open ?? '—'} trend={total ? { direction: 'flat', label: `${total.finished} finished ${PERIOD_WORDS[period]}, ${total.released} released` } : undefined} />
        </div>
        <div className="grid grid-cols-2 gap-3" data-testid="pilot-chips">
          {CHIPS.map((c) => {
            const k = card(c.view);
            return <KpiChip key={c.key} testId={`pilot-chip-${c.key}`} label={c.label} value={k.count ?? '—'} selected={chip === c.key} onSelect={() => setChip(chip === c.key ? null : c.key)} onOpen={() => navigate(k.link)} />;
          })}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-4">
        <SolidCard data-testid="pilot-live-now">
          <p className="text-[13px] font-semibold">Live now</p>
          <p className="text-[22px] font-extrabold">{total ? percentText(total.onTimePct) : '—'}</p>
          <p className="text-[12px]">on time {PERIOD_WORDS[period]}</p>
          <p className="text-[12px] mt-1">{(data?.overview.engineers ?? []).filter((e) => e.open > 0).length} engineers holding quotations</p>
        </SolidCard>
        <Card data-testid="pilot-workload">
          <p className="text-[13px] font-semibold mb-2">Workload by classification</p>
          {pilotError && <p role="alert" className="text-[12px] text-red-700">{pilotError}</p>}
          <table className="w-full text-[12px]">
            <tbody>
              {(pilot?.classifications ?? []).map((c) => (
                <tr key={c.key} data-testid={`pilot-workload-${c.key}`}>
                  <td>
                    <button type="button" className="underline text-left" onClick={() => navigate(trackingLink(c.total))}>
                      {c.label}
                    </button>
                  </td>
                  <td className="text-right tabular-nums font-semibold">{c.total.count}</td>
                  <td className="pl-2 text-right text-[11px]" style={{ color: 'var(--pilot-fg-subtle)' }}>
                    {c.byStatus
                      .filter((s) => s.count > 0)
                      .map((s) => (
                        <button key={s.key} type="button" className="ml-1 underline" onClick={() => navigate(trackingLink(s))} aria-label={`${c.label}, ${s.label}`}>
                          {s.label} {s.count}
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card data-testid="pilot-where-now">
          <p className="text-[13px] font-semibold mb-2">Where TO quotations are now</p>
          <ul className="space-y-1 text-[12px]">
            {(pilot?.owners ?? []).map((o) => (
              <li key={o.key} className="flex justify-between" data-testid={`pilot-owner-${o.key}`}>
                <button type="button" className="underline" onClick={() => navigate(trackingLink(o))}>
                  {o.label}
                </button>
                <span className="tabular-nums font-semibold">{o.count}</span>
              </li>
            ))}
          </ul>
        </Card>
        <Card data-testid="pilot-wait">
          <p className="text-[13px] font-semibold mb-2">Where quotations wait</p>
          <ul className="space-y-1 text-[12px]">
            {(data?.insights.bottleneck.departments ?? []).map((b) => (
              <li key={b.department} className="flex justify-between">
                <span>{b.label}</span>
                <span className="tabular-nums font-semibold">{b.waitingNow} waiting</span>
              </li>
            ))}
            {!data && <li style={{ color: 'var(--pilot-fg-subtle)' }}>Loading…</li>}
          </ul>
        </Card>
      </div>

      <FlowCountersPanel token={token} audience="TECHNICAL_OFFICE" reloadKey={dash.nowMs} />

      <div>
        <p className="text-[13px] font-semibold mb-2">Engineers{chip ? ` (filtered: ${CHIPS.find((c) => c.key === chip)!.label})` : ''}</p>
        <DataTable columns={columns} rows={engineers} rowKey={(e) => e.id} emptyText="No engineer matches." />
      </div>
    </div>
  );
};
