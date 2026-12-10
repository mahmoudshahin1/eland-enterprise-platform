import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type CrmActivityRow } from '../../../services/crmModuleApiService';
import { Btn, Card, Chip, Empty, ErrorLine, Kpi, dayTime, td, th } from './crmUi';
import type { CrmNav } from './CrmModule';

const DAY = 86_400_000;
function startOfWeek(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - x.getDay()); // week starts Sunday (Egypt / GCC working week)
  return x;
}

export function CrmActivitiesView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [view, setView] = useState<'week' | 'list'>('week');
  const [owner, setOwner] = useState<'me' | 'all'>('me');
  const [week, setWeek] = useState(() => startOfWeek(new Date()));
  const [rows, setRows] = useState<CrmActivityRow[]>([]);
  const [counts, setCounts] = useState({ dueToday: 0, overdue: 0, done7: 0 });
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    const q = view === 'week' ? { from: week.toISOString(), to: new Date(week.getTime() + 7 * DAY).toISOString(), owner } : { owner, open: '1' as const };
    crmApi
      .activities(jwtToken, q)
      .then((r) => {
        setRows(r.activities);
        setCounts(r.counts);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load activities.'));
  }, [jwtToken, view, week, owner]);
  useEffect(load, [load]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(week.getTime() + i * DAY)), [week]);
  const done = async (id: string) => {
    await crmApi.completeActivity(jwtToken, id).catch(() => undefined);
    load();
  };
  const now = Date.now();

  const item = (a: CrmActivityRow) => (
    <div key={a.id} className={`border-l-4 p-1.5 text-xs ${a.completedAt ? 'border-[#99b9da] bg-[#f4f7fb] text-slate-500' : 'border-[#0050a2] bg-[#eef4fa]'}`}>
      <strong>{a.type}</strong> {a.subject}
      <span className="block">{a.dueAt ? new Date(a.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''} · {a.opportunity ? <button type="button" className="text-[#0050a2] underline" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number}</button> : a.customer?.name}</span>
      {!a.completedAt ? <button type="button" className="mt-1 text-[#0050a2] underline" onClick={() => void done(a.id)}>Mark done</button> : null}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Due today" value={counts.dueToday} />
        <Kpi label="Overdue" value={counts.overdue} color="#b93a22" />
        <Kpi label="In this view" value={rows.length} color="#3373b5" />
        <Kpi label="Done in the last 7 days" value={counts.done7} color="#99b9da" />
      </div>
      <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white p-3">
        <div role="group" aria-label="View" className="flex">
          <Btn kind={view === 'week' ? 'primary' : 'secondary'} onClick={() => setView('week')}>Week</Btn>
          <Btn kind={view === 'list' ? 'primary' : 'secondary'} onClick={() => setView('list')}>Open list</Btn>
        </div>
        <div role="group" aria-label="Owner" className="flex">
          <Btn kind={owner === 'me' ? 'primary' : 'secondary'} onClick={() => setOwner('me')}>Mine</Btn>
          <Btn kind={owner === 'all' ? 'primary' : 'secondary'} onClick={() => setOwner('all')}>Everyone</Btn>
        </div>
        {view === 'week' ? (
          <span className="ms-auto flex items-center gap-2 text-sm">
            <Btn kind="secondary" aria-label="Previous week" onClick={() => setWeek(new Date(week.getTime() - 7 * DAY))}>◀</Btn>
            {days[0].toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} – {days[6].toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
            <Btn kind="secondary" aria-label="Next week" onClick={() => setWeek(new Date(week.getTime() + 7 * DAY))}>▶</Btn>
            <Btn kind="secondary" onClick={() => setWeek(startOfWeek(new Date()))}>This week</Btn>
          </span>
        ) : null}
      </div>
      <ErrorLine error={error} />
      <p className="text-xs text-slate-600">Schedule activities from an opportunity (Log or schedule). Outlook calendar sync comes when Microsoft 365 is connected.</p>

      {view === 'week' ? (
        <div className="overflow-x-auto">
          <div className="grid min-w-[900px] grid-cols-7 border border-[#ccdcec] bg-white">
            {days.map((d) => {
              const list = rows.filter((a) => a.dueAt && new Date(a.dueAt).toDateString() === d.toDateString());
              const today = d.toDateString() === new Date().toDateString();
              const weekend = d.getDay() === 5 || d.getDay() === 6;
              return (
                <div key={d.toISOString()} className={`min-h-[320px] border-l border-[#ccdcec] ${weekend ? 'bg-[#f8fbfe]' : ''}`}>
                  <div className={`p-2 text-xs font-bold ${today ? 'bg-[#0050a2] text-white' : 'bg-[#eef4fa] text-[#003d7c]'}`}>{d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}</div>
                  <div className="space-y-1 p-1">{list.map(item)}</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <Card>
          {rows.length === 0 ? <Empty>No open activities.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead><tr><th className={th} /><th className={th}>Type</th><th className={th}>Activity</th><th className={th}>Related to</th><th className={th}>Owner</th><th className={th}>Due</th></tr></thead>
                <tbody>
                  {rows.map((a) => {
                    const late = a.dueAt && new Date(a.dueAt).getTime() < now;
                    return (
                      <tr key={a.id}>
                        <td className={td}><input type="checkbox" aria-label={`Mark ${a.subject} done`} onChange={() => void done(a.id)} /></td>
                        <td className={td}><Chip>{a.type}</Chip></td>
                        <td className={td}>{a.subject}</td>
                        <td className={td}>{a.opportunity ? <Btn kind="link" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number} · {a.opportunity.name}</Btn> : a.customer?.name}</td>
                        <td className={td}>{a.ownerName || '—'}</td>
                        <td className={td} style={{ color: late ? '#b93a22' : undefined, fontWeight: late ? 700 : 400 }}>{a.dueAt ? dayTime(a.dueAt) : 'No date'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
