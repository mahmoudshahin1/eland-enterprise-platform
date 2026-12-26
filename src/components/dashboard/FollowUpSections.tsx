/**
 * The sections of a team follow-up page (item 32): now, output, time, quality, SLA, reuse, load
 * balance and the team comparison. Numbers come from the server; nothing is worked out here.
 */
import React from 'react';
import type { FollowUpLoadRow, FollowUpPage } from '../../services/technicalOfficeDashboardApiService';
import { DashboardStatCard } from '../common/DashboardStatCard';
import { BarList, ChartFrame, ColumnTrend, DoneMeter } from './DashboardCharts';
import { formatWorkingDays } from '../../utils/plainCounts';

const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
const num = (v: number | null, unit: string) => (v == null ? '—' : `${v} ${unit}`);

export const FollowSection: React.FC<{ title: string; note?: string; children: React.ReactNode; testId?: string }> = ({ title, note, children, testId }) => (
  <section className="space-y-2" aria-label={title} data-testid={testId}>
    <h3 className="text-[15px] font-semibold text-[#002f60]">
      {title}
      {note && <span className="ml-2 text-[12px] font-normal text-slate-600">{note}</span>}
    </h3>
    {children}
  </section>
);

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{children}</div>;

export type NowCard = 'open' | 'inProgress' | 'onHold' | 'atProcurement' | 'inBox' | 'late' | 'nearLimit' | 'vipOpen';

export const NowSection: React.FC<{ page: FollowUpPage; onPick: (card: NowCard) => void; onOpenQuotation: (inquiryId: string) => void }> = ({ page, onPick, onOpenQuotation }) => {
  const n = page.now;
  const card = (key: NowCard, label: string, value: number, subtitle?: string) => (
    <DashboardStatCard key={key} size="compact" label={label} value={value} subtitle={subtitle} onViewAll={() => onPick(key)} viewAllLabel="Show" />
  );
  return (
    <FollowSection title="Now" testId="follow-now">
      <Grid>
        {card('open', 'Open now', n.open, `${n.inProgress} in progress`)}
        {card('onHold', 'On hold', n.onHold)}
        {card('atProcurement', 'At Procurement', n.atProcurement)}
        {page.scope !== 'engineer' ? card('inBox', 'In the box', n.inBox, 'Nobody took it yet') : !page.ownRegions && card('vipOpen', 'VIP requests', n.vipOpen, 'One per inquiry')}
        {card('late', 'Late', n.late, 'Over 3 working days')}
        {card('nearLimit', 'Close to the limit', n.nearLimit, 'Within a working day')}
        {page.scope !== 'engineer' && !page.ownRegions && card('vipOpen', 'VIP requests', n.vipOpen, 'One per inquiry')}
      </Grid>
      {n.oldest.length > 0 && (
        <div className="eq-panel p-3">
          <h4 className="mb-1 text-[13px] font-semibold text-[#002f60]">Oldest open</h4>
          <ul className="divide-y divide-[#ccdcec] text-[13px]">
            {n.oldest.map((o) => (
              <li key={o.inquiryId} className="flex flex-wrap items-center gap-2 py-1">
                <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => onOpenQuotation(o.inquiryId)}>
                  {o.number}
                </button>
                <span className="text-slate-700">{o.customerName}</span>
                <span className="text-slate-500">{o.statusLabel}</span>
                {o.holderName && page.scope !== 'engineer' && <span className="text-slate-500">· {o.holderName}</span>}
                <span className={`ml-auto tabular-nums ${o.late ? 'font-semibold text-red-700' : 'text-slate-800'}`}>{formatWorkingDays(o.days)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </FollowSection>
  );
};

/**
 * Output: today's number opens the list finished today (Done today). The week, month and daily average
 * are counts of rounds with no list of their own, so they are figures only.
 */
export const OutputSection: React.FC<{ page: FollowUpPage; onOpenToday?: () => void }> = ({ page, onOpenToday }) => {
  const o = page.output;
  const line = (c: FollowUpPage['output']['today']) => `${c.released} released · ${c.returned} returned · ${c.rejected} rejected`;
  return (
    <FollowSection title="Output" note="Finished rounds: released, returned to Sales or rejected. Only today has a list." testId="follow-output">
      <Grid>
        <DashboardStatCard size="compact" label="Today" value={o.today.total} subtitle={line(o.today)} {...(onOpenToday ? { onViewAll: onOpenToday, viewAllLabel: 'Show' } : {})} />
        <DashboardStatCard size="compact" label="This week (from Sunday)" value={o.week.total} subtitle={line(o.week)} />
        <DashboardStatCard size="compact" label="This month" value={o.month.total} subtitle={line(o.month)} />
        <DashboardStatCard size="compact" label="Average a working day" value={o.trend.length ? Math.round((o.trend.reduce((n, d) => n + d.total, 0) / o.trend.length) * 10) / 10 : '—'} subtitle="Last 20 working days" />
      </Grid>
      <ChartFrame title="Finished per working day (Sunday to Thursday)" rows={o.trend.map((d) => ({ label: d.day, value: d.total }))} testId="follow-trend">
        <ColumnTrend data={o.trend} unit="finished" />
      </ChartFrame>
    </FollowSection>
  );
};

export const TimeQualitySection: React.FC<{ page: FollowUpPage }> = ({ page }) => (
  <div className="grid gap-4 lg:grid-cols-2">
    <FollowSection title="Time" note="Averages, figures only: working time, Sunday to Thursday, hold left out" testId="follow-time">
      <div className="grid grid-cols-2 gap-3">
        <DashboardStatCard size="compact" label="Time to take" value={num(page.time.avgHoursToTake, 'h')} subtitle="From the box to an engineer" />
        <DashboardStatCard size="compact" label="Per quotation" value={num(page.time.avgWorkingDaysPerQuotation, 'days')} subtitle="Average this month" />
        <DashboardStatCard size="compact" label="Per cable" value={num(page.time.avgWorkingHoursPerCable, 'h')} subtitle="Average this month" />
        <DashboardStatCard size="compact" label="On hold this week" value={`${page.time.holdHoursThisWeek} h`} subtitle="Working hours held" />
      </div>
    </FollowSection>
    <FollowSection title="Quality and SLA" note="This month, figures only" testId="follow-quality">
      <div className="grid grid-cols-2 gap-3">
        <DashboardStatCard size="compact" label="Right first time" value={pct(page.quality.rightFirstTimePct)} subtitle={`${page.quality.cameBack} of ${page.quality.releasedMonth} releases came back`} />
        <DashboardStatCard size="compact" label="On time" value={pct(page.sla.onTimePct)} subtitle={`Late: ${pct(page.sla.latePct)} of ${page.sla.finishedMonth}`} />
        <DashboardStatCard size="compact" label="Returned to Sales" value={page.quality.returnedToSales} subtitle={`${page.quality.rejected} rejected`} />
        <DashboardStatCard size="compact" label="Versions per quotation" value={page.quality.versionsPerQuotation ?? '—'} subtitle="Of the quotations finished" />
      </div>
      <div className="eq-panel p-3">
        <DoneMeter done={page.reuse.matched} total={page.reuse.cables} label={`Reuse: cables matched to the Cable Master (${pct(page.reuse.reusePct)})`} testId="follow-reuse" />
      </div>
    </FollowSection>
  </div>
);

const STATE_LABEL: Record<FollowUpLoadRow['state'], { text: string; cls: string }> = {
  overloaded: { text: 'Overloaded', cls: 'border-red-600 text-red-700' },
  room: { text: 'Has room', cls: 'border-green-600 text-green-700' },
  balanced: { text: 'Balanced', cls: 'border-[#ccdcec] text-slate-700' },
};

export const LoadSection: React.FC<{ page: FollowUpPage; onOpenEngineer: (id: string) => void }> = ({ page, onOpenEngineer }) => (
  <FollowSection title="Load balance" note={`Average open: ${page.load.averageOpen}`} testId="follow-load">
    {page.load.next && (
      <p className="border border-[#00b894] bg-[#eefaf6] px-3 py-2 text-[13px] text-slate-800">
        Next assignment: <strong>{page.load.next.name}</strong> has the least open work ({page.load.next.open}).
      </p>
    )}
    <div className="eq-panel overflow-x-auto p-0">
      <table className="eq-table w-full text-[12px]">
        <thead>
          <tr>
            <th className="text-left">Engineer</th>
            <th className="text-right">Open</th>
            <th className="text-right">Late</th>
            <th className="text-right">Near limit</th>
            <th className="text-right">Done this week</th>
            <th className="text-right">Done this month</th>
            <th className="text-right">Days per quotation</th>
            <th className="text-right">On time</th>
            <th className="text-right">Right first time</th>
            <th className="text-left">Load</th>
          </tr>
        </thead>
        <tbody>
          {page.load.rows.map((r) => (
            <tr key={r.id} data-testid="follow-engineer-row">
              <td>
                <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => onOpenEngineer(r.id)}>
                  {r.name}
                </button>
                {r.teamName && <span className="ml-1 text-slate-500">{r.teamName}</span>}
              </td>
              <td className="text-right tabular-nums">{r.open}</td>
              <td className={`text-right tabular-nums ${r.late > 0 ? 'font-semibold text-red-700' : ''}`}>{r.late}</td>
              <td className="text-right tabular-nums">{r.nearLimit}</td>
              <td className="text-right tabular-nums">{r.finishedWeek}</td>
              <td className="text-right tabular-nums">{r.finishedMonth}</td>
              <td className="text-right tabular-nums">{r.avgWorkingDays ?? '—'}</td>
              <td className="text-right tabular-nums">{pct(r.onTimePct)}</td>
              <td className="text-right tabular-nums">{pct(r.rightFirstTimePct)}</td>
              <td>
                <span className={`border px-1.5 text-[11px] ${STATE_LABEL[r.state].cls}`}>{STATE_LABEL[r.state].text}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </FollowSection>
);

export const TeamsSection: React.FC<{ page: FollowUpPage; onOpenTeam: (region: string) => void }> = ({ page, onOpenTeam }) =>
  page.teams.length === 0 ? null : (
    <FollowSection title="Team against team" note="This month" testId="follow-teams">
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartFrame title="Finished this month per team" rows={page.teams.map((t) => ({ label: t.label, value: t.finishedMonth }))}>
          <BarList data={page.teams.map((t) => ({ key: t.region, label: t.label, value: t.finishedMonth, hint: `${t.label}: ${t.finishedMonth} finished this month`, onPick: () => onOpenTeam(t.region) }))} />
        </ChartFrame>
        <ChartFrame title="Open now per team" rows={page.teams.map((t) => ({ label: t.label, value: `${t.open} (${t.late} late)` }))}>
          <BarList data={page.teams.map((t) => ({ key: t.region, label: t.label, value: t.open, hint: `${t.label}: ${t.open} open, ${t.late} late`, onPick: () => onOpenTeam(t.region) }))} />
        </ChartFrame>
      </div>
      <div className="eq-panel overflow-x-auto p-0">
        <table className="eq-table w-full text-[12px]">
          <thead>
            <tr>
              <th className="text-left">Team</th>
              <th className="text-right">Engineers</th>
              <th className="text-right">On time</th>
              <th className="text-right">Days per quotation</th>
              <th className="text-right">Right first time</th>
            </tr>
          </thead>
          <tbody>
            {page.teams.map((t) => (
              <tr key={t.region}>
                <td>
                  <button type="button" className="font-semibold text-[#0050a2] hover:underline" onClick={() => onOpenTeam(t.region)}>
                    {t.label}
                  </button>
                </td>
                <td className="text-right tabular-nums">{t.engineers}</td>
                <td className="text-right tabular-nums">{pct(t.onTimePct)}</td>
                <td className="text-right tabular-nums">{t.avgWorkingDays ?? '—'}</td>
                <td className="text-right tabular-nums">{pct(t.rightFirstTimePct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </FollowSection>
  );
