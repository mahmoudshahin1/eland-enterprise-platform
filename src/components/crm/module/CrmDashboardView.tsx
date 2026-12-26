import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type DashboardDto } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState, Picture, Select, StatCard, Table, TBody, Td, Th, THead, Tr, type PictureName } from '../../ui';
import { Bar, MoneyBars, TABLE_IN_CARD, day, dayTime, dueTone, moneyK, words } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';

export function CrmDashboardView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [scope, setScope] = useState<'me' | 'all'>('all');
  const [d, setD] = useState<DashboardDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  const load = useCallback(() => {
    crmApi.dashboard(jwtToken, scope).then(setD).catch((e) => setError(e instanceof Error ? e.message : 'Could not load the dashboard.'));
  }, [jwtToken, scope]);
  useEffect(load, [load]);

  const sync = async () => {
    try {
      const r = await crmApi.sync(jwtToken);
      setSyncMsg(r.changes.length ? `${r.changes.length} update(s): ${r.changes.slice(0, 3).join('; ')}${r.changes.length > 3 ? '…' : ''}` : 'Everything is already up to date.');
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Sync failed.');
    }
  };

  const complete = async (id: string) => {
    await crmApi.completeActivity(jwtToken, id).catch(() => undefined);
    load();
  };

  return (
    <CrmPage
      nav={nav}
      section="dashboard"
      title="CRM"
      description={
        <>
          Leads, opportunities, accounts, activities, projects and campaigns, connected to inquiries, quotations and orders.
          {d ? <span className="mt-1.5 block"><Badge tone="info">Quarter {d.period}</Badge></span> : null}
        </>
      }
      actions={
        <>
          <Button onClick={() => nav.go('leads', { new: '1' })}>+ New lead</Button>
          <label className="flex items-center gap-2 text-[13px] font-semibold text-ink">
            Scope
            <span className="block w-36">
              <Select value={scope} onChange={(e) => setScope(e.target.value as 'me' | 'all')}>
                <option value="me">My pipeline</option>
                <option value="all">All teams</option>
              </Select>
            </span>
          </label>
          <Button variant="secondary" leadingIcon={RefreshCw} onClick={() => void sync()}>Update from inquiries & quotations</Button>
        </>
      }
    >
      {syncMsg ? <p role="status" className="rounded-field border border-line bg-tint px-4 py-2.5 text-[14px] text-ink">{syncMsg}</p> : null}
      {error ? <ErrorState title={error} /> : null}
      {d ? <DashboardBody d={d} nav={nav} onComplete={(id) => void complete(id)} /> : error ? null : <LoadingState text="Loading…" />}
    </CrmPage>
  );
}

function DashboardBody({ d, nav, onComplete }: { d: DashboardDto; nav: CrmNav; onComplete: (activityId: string) => void }) {
  const k = d.kpis;
  const maxMonth = Math.max(1, ...d.months.flatMap((m) => [m.won, m.open]));
  return (
    <>
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 md:grid-cols-3 2xl:grid-cols-6">
        <StatCard size="compact" picture="chart" label="Open pipeline" value={moneyK(k.openValue)} subtitle={`${k.openCount} opportunities`} onViewAll={() => nav.go('pipeline')} viewAllLabel="Open pipeline" />
        <StatCard size="compact" picture="calc" label="Weighted pipeline" value={moneyK(k.weighted)} subtitle="value × stage probability" />
        <StatCard size="compact" picture="pie" label={`Forecast ${d.period}`} value={moneyK(k.forecastPeriod)} subtitle={k.quotaPeriod ? `${Math.round((100 * k.forecastPeriod) / k.quotaPeriod)}% of quota` : 'no quota set'} onViewAll={() => nav.go('reports')} viewAllLabel="Open reports" />
        <StatCard size="compact" picture="coin" label={`Won ${d.period}`} value={moneyK(k.wonPeriod)} />
        <StatCard size="compact" picture="done" label="Win rate (12 months)" value={k.winRate12m == null ? '—' : `${k.winRate12m}%`} subtitle={k.winRateByValue12m == null ? undefined : `by value ${k.winRateByValue12m}%`} />
        <StatCard size="compact" picture="folder" label="New leads (30 days)" value={k.leads30} subtitle={`${k.overdueActivities} overdue activities`} onViewAll={() => nav.go('leads')} viewAllLabel="Open leads" />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card title="Won and weighted pipeline by month" flushBody footer={<p className="eq-muted">Weighted open (by expected close month). {d.currencyNote}</p>}>
          <Table className={TABLE_IN_CARD} minWidth={420}>
            <THead><Tr><Th>Month</Th><Th>Won</Th><Th>Weighted</Th></Tr></THead>
            <TBody>
              {d.months.map((m) => (
                <Tr key={m.month}>
                  <Td className="whitespace-nowrap font-medium">{new Date(`${m.month}-01`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</Td>
                  <Td><MonthFigure value={m.won} max={maxMonth} colour="won" /></Td>
                  <Td><MonthFigure value={m.open} max={maxMonth} colour="brand" /></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
        <div className="space-y-4">
          <Card title="Pipeline by stage">
            <MoneyBars rows={d.stages.map((s) => ({ key: s.stage, label: `${s.label} (${s.count})`, value: s.value, onPick: () => nav.go('pipeline') }))} />
          </Card>
          <Card title="Won this quarter">
            {d.leaderboard.length === 0 ? <p className="eq-muted">No deals won yet this quarter.</p> : <MoneyBars rows={d.leaderboard.map((b) => ({ key: b.owner, label: b.owner, value: b.won }))} />}
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-5">
        <Card title="Open activities" action={<Button size="sm" variant="secondary" onClick={() => nav.go('activities')}>Open calendar</Button>} flushBody className="min-w-0 xl:col-span-3">
          {d.activities.length === 0 ? (
            <EmptyState title="No open activities." className="m-4" />
          ) : (
            <Table className={TABLE_IN_CARD} minWidth={600}>
              <THead><Tr><Th><span className="sr-only">Done</span></Th><Th>Activity</Th><Th>Related to</Th><Th>Due</Th></Tr></THead>
              <TBody>
                {d.activities.map((a) => {
                  const tone = dueTone(a.dueAt);
                  return (
                    <Tr key={a.id}>
                      <Td><input type="checkbox" aria-label={`Mark ${a.subject} done`} onChange={() => onComplete(a.id)} /></Td>
                      <Td><span className="font-semibold">{a.subject}</span><span className="block text-[12px] text-muted">{words(a.type)}</span></Td>
                      <Td>
                        {a.opportunity ? <button type="button" className="eq-link" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number} · {a.opportunity.name}</button> : a.customer?.name}
                      </Td>
                      <Td className="whitespace-nowrap">{tone ? <Badge tone={tone}>{dayTime(a.dueAt)}</Badge> : dayTime(a.dueAt)}</Td>
                    </Tr>
                  );
                })}
              </TBody>
            </Table>
          )}
        </Card>
        <Card title="Needs attention" className="xl:col-span-2">
          <ul className="divide-y divide-line">
            {d.attention.idle.map((o) => (
              <Attention key={o.id} picture="wait" title={`${o.number} · ${o.name}`} note={`No activity for ${o.idleDays} days`} onPick={() => nav.openOpportunity(o.id)} />
            ))}
            {d.attention.unassignedLeads ? <Attention picture="folder" title={`${d.attention.unassignedLeads} unassigned leads`} note="Leads without an owner" onPick={() => nav.go('leads', { owner: 'unassigned' })} /> : null}
            {d.attention.deadlines.map((p) => (
              <Attention key={p.id} picture="warn" title={p.name} note={`${p.nextDeadlineLabel || 'Deadline'} · ${day(p.nextDeadline)}`} onPick={() => nav.go('projects')} />
            ))}
          </ul>
          {!d.attention.idle.length && !d.attention.unassignedLeads && !d.attention.deadlines.length ? <p className="eq-muted">Nothing needs attention.</p> : null}
        </Card>
      </div>
    </>
  );
}

function MonthFigure({ value, max, colour }: { value: number; max: number; colour: 'brand' | 'won' }) {
  return (
    <span className="flex items-center gap-3">
      <span className="hidden w-full max-w-[120px] sm:block"><Bar pct={(100 * value) / max} colour={colour} /></span>
      <span className="whitespace-nowrap font-semibold tabular-nums">{moneyK(value)}</span>
    </span>
  );
}

function Attention({ picture, title, note, onPick }: { picture: PictureName; title: string; note: string; onPick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onPick} className="flex w-full items-center gap-3 rounded-field py-2.5 text-start hover:bg-tint">
        <Picture name={picture} size={30} />
        <span className="min-w-0">
          <span className="block text-[14px] font-semibold text-brand-500">{title}</span>
          <span className="block text-[13px] text-muted">{note}</span>
        </span>
      </button>
    </li>
  );
}
