import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type DashboardDto } from '../../../services/crmModuleApiService';
import { Bar, Btn, Card, Empty, ErrorLine, Kpi, STAGE_COLOR, day, dayTime, moneyK, td, th } from './crmUi';
import type { CrmNav } from './CrmModule';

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

  if (!d) return <><ErrorLine error={error} />{!error ? <Empty>Loading…</Empty> : null}</>;
  const k = d.kpis;
  const maxStage = Math.max(1, ...d.stages.map((s) => s.value));
  const maxMonth = Math.max(1, ...d.months.map((m) => m.won + m.open));
  const maxBoard = Math.max(1, ...d.leaderboard.map((b) => b.won));
  const now = Date.now();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Scope" className="flex">
          {(['me', 'all'] as const).map((s) => (
            <Btn key={s} kind={scope === s ? 'primary' : 'secondary'} aria-pressed={scope === s} onClick={() => setScope(s)}>
              {s === 'me' ? 'My pipeline' : 'All teams'}
            </Btn>
          ))}
        </div>
        <span className="text-sm text-slate-700">Quarter {d.period}</span>
        <Btn kind="secondary" className="ms-auto" onClick={() => void sync()}>Update from inquiries & quotations</Btn>
        <Btn onClick={() => nav.go('leads', { new: '1' })}>+ New lead</Btn>
      </div>
      {syncMsg ? <p className="border border-[#ccdcec] bg-[#eef4fa] p-2 text-sm">{syncMsg}</p> : null}
      <ErrorLine error={error} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi label="Open pipeline" value={moneyK(k.openValue)} hint={`${k.openCount} opportunities`} onClick={() => nav.go('pipeline')} />
        <Kpi label="Weighted pipeline" value={moneyK(k.weighted)} hint="value × stage probability" color="#3373b5" />
        <Kpi label={`Forecast ${d.period}`} value={moneyK(k.forecastPeriod)} hint={k.quotaPeriod ? `${Math.round((100 * k.forecastPeriod) / k.quotaPeriod)}% of quota` : 'no quota set'} color="#003d7c" onClick={() => nav.go('reports')} />
        <Kpi label={`Won ${d.period}`} value={moneyK(k.wonPeriod)} color="#f05335" />
        <Kpi label="Win rate (12 months)" value={k.winRate12m == null ? '—' : `${k.winRate12m}%`} hint={k.winRateByValue12m == null ? undefined : `by value ${k.winRateByValue12m}%`} color="#99b9da" />
        <Kpi label="New leads (30 days)" value={k.leads30} hint={`${k.overdueActivities} overdue activities`} color="#b93a22" onClick={() => nav.go('leads')} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card title="Won and weighted pipeline by month" className="xl:col-span-3">
          <div className="p-4">
            <div className="grid h-48 grid-cols-6 items-end gap-3 border-b border-[#99b9da]" role="img" aria-label="Won and weighted pipeline per month">
              {d.months.map((m) => (
                <div key={m.month} className="flex h-full items-end justify-center gap-1">
                  <span title={`Won ${moneyK(m.won)}`} className="w-6 bg-[#0050a2]" style={{ height: `${(100 * m.won) / maxMonth}%` }} />
                  <span title={`Weighted ${moneyK(m.open)}`} className="w-6 bg-[#99b9da]" style={{ height: `${(100 * m.open) / maxMonth}%` }} />
                </div>
              ))}
            </div>
            <div className="mt-1 grid grid-cols-6 gap-3 text-center text-xs">
              {d.months.map((m) => (
                <span key={m.month}>{new Date(`${m.month}-01`).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</span>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-600"><span className="inline-block h-2.5 w-2.5 bg-[#0050a2]" /> Won · <span className="inline-block h-2.5 w-2.5 bg-[#99b9da]" /> Weighted open (by expected close month). {d.currencyNote}</p>
          </div>
        </Card>
        <Card title="Pipeline by stage" className="xl:col-span-2">
          <div className="space-y-2 p-4">
            {d.stages.map((s) => (
              <button key={s.stage} type="button" onClick={() => nav.go('pipeline')} className="grid w-full grid-cols-[120px_1fr_90px] items-center gap-2 text-left text-sm">
                <span>{s.label} <span className="text-xs text-slate-500">({s.count})</span></span>
                <Bar pct={(100 * s.value) / maxStage} color={STAGE_COLOR[s.stage]} />
                <span className="text-right">{moneyK(s.value)}</span>
              </button>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card title="Open activities" actions={<Btn kind="link" onClick={() => nav.go('activities')}>Open calendar</Btn>} className="xl:col-span-3">
          {d.activities.length === 0 ? (
            <Empty>No open activities.</Empty>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-sm">
                <thead><tr><th className={th} /><th className={th}>Activity</th><th className={th}>Related to</th><th className={th}>Due</th></tr></thead>
                <tbody>
                  {d.activities.map((a) => {
                    const late = a.dueAt && new Date(a.dueAt).getTime() < now;
                    return (
                      <tr key={a.id}>
                        <td className={td}><input type="checkbox" aria-label={`Mark ${a.subject} done`} onChange={() => void complete(a.id)} /></td>
                        <td className={td}><span className="me-1 bg-[#eef4fa] px-1.5 text-[11px] font-semibold text-[#003d7c]">{a.type}</span>{a.subject}</td>
                        <td className={td}>
                          {a.opportunity ? <Btn kind="link" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number} · {a.opportunity.name}</Btn> : a.customer?.name}
                        </td>
                        <td className={td} style={{ color: late ? '#b93a22' : undefined, fontWeight: late ? 700 : 400 }}>{a.dueAt ? dayTime(a.dueAt) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card title="Needs attention" className="xl:col-span-2">
          <div className="space-y-2 p-4 text-sm">
            {d.attention.idle.map((o) => (
              <button key={o.id} type="button" onClick={() => nav.openOpportunity(o.id)} className="block w-full border-l-4 border-[#b93a22] bg-white px-3 py-2 text-left hover:bg-[#eef4fa]">
                <strong>{o.number} · {o.name}</strong>
                <span className="block text-xs text-slate-600">No activity for {o.idleDays} days</span>
              </button>
            ))}
            {d.attention.unassignedLeads ? (
              <button type="button" onClick={() => nav.go('leads', { owner: 'unassigned' })} className="block w-full border-l-4 border-[#3373b5] px-3 py-2 text-left hover:bg-[#eef4fa]">
                <strong>{d.attention.unassignedLeads} unassigned leads</strong>
              </button>
            ) : null}
            {d.attention.deadlines.map((p) => (
              <button key={p.id} type="button" onClick={() => nav.go('projects')} className="block w-full border-l-4 border-[#f05335] px-3 py-2 text-left hover:bg-[#eef4fa]">
                <strong>{p.name}</strong>
                <span className="block text-xs text-slate-600">{p.nextDeadlineLabel || 'Deadline'} · {day(p.nextDeadline)}</span>
              </button>
            ))}
            {!d.attention.idle.length && !d.attention.unassignedLeads && !d.attention.deadlines.length ? <p className="text-slate-600">Nothing needs attention.</p> : null}
            <h3 className="pt-2 text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">WON THIS QUARTER</h3>
            {d.leaderboard.length === 0 ? <p className="text-slate-600">No deals won yet this quarter.</p> : null}
            {d.leaderboard.map((b) => (
              <div key={b.owner} className="grid grid-cols-[1fr_90px_90px] items-center gap-2">
                <span>{b.owner}</span>
                <Bar pct={(100 * b.won) / maxBoard} />
                <span className="text-right">{moneyK(b.won)}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
