import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, List, TriangleAlert } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type CrmActivityRow } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Select, StatCard, Table, Tabs, TBody, Td, Th, THead, Tr } from '../../ui';
import { TABLE_IN_CARD, dayTime, dueTone, words } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';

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

  const done = async (id: string) => {
    await crmApi.completeActivity(jwtToken, id).catch(() => undefined);
    load();
  };

  return (
    <CrmPage
      nav={nav}
      section="activities"
      title="Activities"
      description="Schedule activities from an opportunity (Log or schedule). Outlook calendar sync comes when Microsoft 365 is connected."
      actions={
        <label className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          Owner
          <span className="block w-32">
            <Select value={owner} onChange={(e) => setOwner(e.target.value as 'me' | 'all')}>
              <option value="me">Mine</option>
              <option value="all">Everyone</option>
            </Select>
          </span>
        </label>
      }
    >
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        <StatCard icon={CalendarClock} tone="near" label="Due today" value={counts.dueToday} />
        <StatCard icon={TriangleAlert} tone={counts.overdue ? 'late' : 'info'} label="Overdue" value={counts.overdue} />
        <StatCard icon={List} label="In this view" value={rows.length} />
        <StatCard icon={CheckCircle2} tone="done" label="Done in the last 7 days" value={counts.done7} />
      </div>
      <Tabs label="View" items={[{ id: 'week', label: 'Week' }, { id: 'list', label: 'Open list' }]} activeId={view} onChange={(id) => setView(id as 'week' | 'list')} />
      {error ? <ErrorState title={error} /> : null}
      {view === 'week' ? <Week week={week} onWeek={setWeek} rows={rows} nav={nav} onDone={(id) => void done(id)} /> : <OpenList rows={rows} nav={nav} onDone={(id) => void done(id)} />}
    </CrmPage>
  );
}

const short = (d: Date, withYear = false) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', ...(withYear ? { year: 'numeric' as const } : {}) });

function Week({ week, onWeek, rows, nav, onDone }: { week: Date; onWeek: (w: Date) => void; rows: CrmActivityRow[]; nav: CrmNav; onDone: (id: string) => void }) {
  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => new Date(week.getTime() + i * DAY)), [week]);
  const today = new Date().toDateString();
  return (
    <Card
      flushBody
      title={`${short(days[0])} – ${short(days[6], true)}`}
      action={
        <div className="flex items-center gap-1.5">
          <Button size="sm" variant="tertiary" className="!px-2" aria-label="Previous week" onClick={() => onWeek(new Date(week.getTime() - 7 * DAY))}><ChevronLeft className="h-4 w-4" aria-hidden /></Button>
          <Button size="sm" variant="tertiary" className="!px-2" aria-label="Next week" onClick={() => onWeek(new Date(week.getTime() + 7 * DAY))}><ChevronRight className="h-4 w-4" aria-hidden /></Button>
          <Button size="sm" variant="secondary" onClick={() => onWeek(startOfWeek(new Date()))}>This week</Button>
        </div>
      }
    >
      <div className="mt-3 overflow-x-auto">
        <div className="grid min-w-[900px] grid-cols-7 divide-x divide-line border-t border-line">
          {days.map((d) => {
            const list = rows.filter((a) => a.dueAt && new Date(a.dueAt).toDateString() === d.toDateString());
            const isToday = d.toDateString() === today;
            const weekend = d.getDay() === 5 || d.getDay() === 6;
            return (
              <section key={d.toISOString()} aria-label={d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} className={`min-h-[260px] ${weekend ? 'bg-brand-surface' : ''}`}>
                <h4 className={`px-3 py-2.5 text-[13px] font-semibold ${isToday ? 'bg-tint text-brand-500' : 'bg-brand-50 text-muted'}`}>
                  {d.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' })}{isToday ? ' · today' : ''}
                </h4>
                <ul className="divide-y divide-line">{list.map((a) => <WeekItem key={a.id} activity={a} nav={nav} onDone={onDone} />)}</ul>
              </section>
            );
          })}
        </div>
      </div>
    </Card>
  );
}

function WeekItem({ activity: a, nav, onDone }: { activity: CrmActivityRow; nav: CrmNav; onDone: (id: string) => void }) {
  return (
    <li className="space-y-1 px-3 py-2.5 text-[13px]">
      <p className={a.completedAt ? 'text-muted' : 'text-ink'}><strong className="font-semibold">{words(a.type)}</strong> {a.subject}</p>
      <p className="text-[12px] text-muted">
        {a.dueAt ? new Date(a.dueAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''} · {a.opportunity ? <button type="button" className="eq-link" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number}</button> : a.customer?.name}
      </p>
      {a.completedAt ? <Badge tone="success">Done</Badge> : <button type="button" className="eq-link" onClick={() => onDone(a.id)}>Mark done</button>}
    </li>
  );
}

function OpenList({ rows, nav, onDone }: { rows: CrmActivityRow[]; nav: CrmNav; onDone: (id: string) => void }) {
  if (rows.length === 0) return <EmptyState title="No open activities." />;
  return (
    <Card title="Open activities" flushBody>
      <Table className={TABLE_IN_CARD} minWidth={760}>
        <THead><Tr><Th><span className="sr-only">Done</span></Th><Th>Type</Th><Th>Activity</Th><Th>Related to</Th><Th>Owner</Th><Th>Due</Th></Tr></THead>
        <TBody>
          {rows.map((a) => {
            const tone = dueTone(a.dueAt);
            return (
              <Tr key={a.id}>
                <Td><input type="checkbox" aria-label={`Mark ${a.subject} done`} onChange={() => onDone(a.id)} /></Td>
                <Td><Badge tone="info">{words(a.type)}</Badge></Td>
                <Td className="font-medium">{a.subject}</Td>
                <Td>{a.opportunity ? <button type="button" className="eq-link" onClick={() => nav.openOpportunity(a.opportunity!.id)}>{a.opportunity.number} · {a.opportunity.name}</button> : a.customer?.name}</Td>
                <Td>{a.ownerName || '—'}</Td>
                <Td className="whitespace-nowrap">{!a.dueAt ? 'No date' : tone ? <Badge tone={tone}>{dayTime(a.dueAt)}</Badge> : dayTime(a.dueAt)}</Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
    </Card>
  );
}
