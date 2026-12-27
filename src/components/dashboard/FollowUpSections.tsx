/**
 * The sections of a team follow-up page (item 32), in the look of the approved design: now, output, time, quality, SLA, reuse, load
 * balance and the team comparison. Numbers come from the server; nothing is worked out here but their wording.
 */
import React from 'react';
import { AlertTriangle, Clock, type LucideIcon } from 'lucide-react';
import { TECHNICAL_OFFICE_DUE_WORKING_DAYS } from '../../domain/quotationFlow';
import type { FollowUpLoadRow, FollowUpPage } from '../../services/technicalOfficeDashboardApiService';
import { NavIcon } from '../layout/navIcons';
import { BarList, ChartFrame } from './DashboardCharts';
import { LookPanel } from './look/LookParts';
import { FigureCard } from './look/StateCards';

const pct = (v: number | null) => (v == null ? '—' : `${v}%`);
const num = (v: number | null, unit: string) => (v == null ? '—' : `${v} ${unit}`);
const one = (v: number | null) => (v == null ? '—' : v.toFixed(1));

export type NowCard = 'open' | 'inProgress' | 'onHold' | 'atProcurement' | 'inBox' | 'late' | 'nearLimit' | 'vipOpen';

const Glyph: React.FC<{ icon: LucideIcon }> = ({ icon: Icon }) => <Icon aria-hidden />;

/** The six figures of now; each opens the list it counts. `alerts`: the cards also carry the ids of the attention strip they replace. */
export const NowCards: React.FC<{ page: FollowUpPage; onPick: (card: NowCard) => void; alerts: boolean }> = ({ page, onPick, alerts }) => {
  const n = page.now;
  const card = (key: NowCard, label: string, value: number, note: string, tone: string, icon: React.ReactNode) => (
    <FigureCard
      key={key}
      tile={<span className="eq-stat-icon" aria-hidden>{icon}</span>}
      tone={tone}
      label={label}
      value={value}
      note={note}
      onOpen={() => onPick(key)}
      ariaLabel={`${label}: ${value}. Show the list`}
      testId={alerts && (key === 'late' || key === 'nearLimit' || key === 'inBox') ? `attention-${key}` : `follow-now-${key}`}
    />
  );
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" data-testid="follow-now">
      {card('open', 'Open now', n.open, `${n.inProgress} in progress`, 'info', <NavIcon name="inbox" />)}
      {card('onHold', 'On hold', n.onHold, '', 'done', <Glyph icon={Clock} />)}
      {card('atProcurement', 'At Procurement', n.atProcurement, '', 'honey', <NavIcon name="cart" />)}
      {page.scope !== 'engineer'
        ? card('inBox', 'In the box', n.inBox, 'Nobody took it yet', 'copper', <NavIcon name="inbox" />)
        : !page.ownRegions && card('vipOpen', 'VIP requests', n.vipOpen, 'One per inquiry', 'copper', <NavIcon name="cable" />)}
      {card('late', 'Late', n.late, 'Over 3 working days', 'late', <Glyph icon={AlertTriangle} />)}
      {card('nearLimit', 'Close to the limit', n.nearLimit, 'Within a working day', 'near', <Glyph icon={Clock} />)}
    </div>
  );
};

/** The oldest open quotations: a raised row each, coloured by how long it has waited. */
export const OldestOpen: React.FC<{ page: FollowUpPage; onOpenQuotation: (inquiryId: string) => void }> = ({ page, onOpenQuotation }) => (
  <LookPanel title={page.scope === 'engineer' ? 'Oldest open' : 'Now: oldest open'} testId="follow-oldest">
    {page.now.oldest.length === 0 ? (
      <p className="text-[15px] text-muted">Nothing is open.</p>
    ) : (
      <ul className="eq-rows grid-cols-1">
        {page.now.oldest.map((o) => {
          const tone = o.late ? 'late' : TECHNICAL_OFFICE_DUE_WORKING_DAYS - o.days <= 1 ? 'near' : 'ok';
          return (
            <li key={o.inquiryId} className="eq-row eq-mine dl-row-stack" data-tone={tone === 'near' ? 'warn' : tone}>
              <span className="eq-icotile" aria-hidden><NavIcon name="doc" /></span>
              <div className="min-w-0 flex-1">
                <button type="button" className="dl-link eq-row-no" onClick={() => onOpenQuotation(o.inquiryId)}>{o.number}</button>
                <p className="truncate text-[15px] text-muted">
                  {o.customerName} · {o.statusLabel}
                  {o.holderName && page.scope !== 'engineer' ? ` · ${o.holderName}` : ''}
                </p>
              </div>
              <span className="eq-chip tabular-nums" data-tone={tone} title={`${o.days} of ${TECHNICAL_OFFICE_DUE_WORKING_DAYS} working days`}>
                {o.late ? 'Late · ' : tone === 'near' ? '● ' : ''}{o.days.toFixed(1)} d
              </span>
            </li>
          );
        })}
      </ul>
    )}
  </LookPanel>
);

/** A figure of a card: its words on the left; its number, and how it is counted, on the right. */
const Figures: React.FC<{ rows: Array<[string, React.ReactNode, string?]> }> = ({ rows }) => (
  <dl>
    {rows.map(([label, value, note]) => (
      <div key={label} className="flex justify-between gap-4 py-1.5 text-[15px]">
        <dt className="text-muted">{label}</dt>
        <dd className="text-right tabular-nums">
          <span className="block font-semibold text-ink">{value}</span>
          {note && <span className="block text-[12px] font-semibold text-ink">{note}</span>}
        </dd>
      </div>
    ))}
  </dl>
);

export const VipNow: React.FC<{ page: FollowUpPage; onPick: (card: NowCard) => void }> = ({ page, onPick }) => (
  <LookPanel title="Now">
    <Figures rows={[['VIP requests', <button type="button" className="hover:underline" data-testid="follow-now-vipOpen" onClick={() => onPick('vipOpen')}>{page.now.vipOpen}</button>, 'One per inquiry']]} />
  </LookPanel>
);

/**
 * Output: today's row opens the list finished today (Done today). The week, month and daily average
 * are counts of rounds with no list of their own, so they are figures only.
 */
export const OutputSection: React.FC<{ page: FollowUpPage; onOpenToday?: () => void }> = ({ page, onOpenToday }) => {
  const o = page.output;
  const average = o.trend.length ? Math.round((o.trend.reduce((n, d) => n + d.total, 0) / o.trend.length) * 10) / 10 : '—';
  const row = (label: string, c: FollowUpPage['output']['today'], show?: () => void) => (
    <tr>
      <td className="font-semibold">{label}</td>
      <td className="dl-num" data-label="Finished">{c.total}</td>
      <td className="dl-num" data-label="released">{c.released}</td>
      <td className="dl-num" data-label="returned">{c.returned}</td>
      <td className="dl-num" data-label="rejected">{c.rejected}</td>
      <td className="dl-num">{show && <button type="button" className="eq-btn2" onClick={show}>Show</button>}</td>
    </tr>
  );
  return (
    <LookPanel title="Output" sub="Finished rounds: released, returned to Sales or rejected. Only today has a list." testId="follow-output">
      <div className="eq-edge-table overflow-x-auto">
        <table className="dl-table eq-stack-phone eq-stack-plain">
          <thead>
            <tr>
              <th>Period</th>
              <th className="dl-num">Finished</th>
              <th className="dl-num">released</th>
              <th className="dl-num">returned</th>
              <th className="dl-num">rejected</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {row('Today', o.today, onOpenToday)}
            {row('This week (from Sunday)', o.week)}
            {row('This month', o.month)}
            <tr>
              <td className="font-semibold">Average a working day</td>
              <td className="dl-num" data-label="Finished a day">{average}</td>
              <td colSpan={4} />
            </tr>
          </tbody>
        </table>
      </div>
    </LookPanel>
  );
};

const shortDay = (ymd: string, withMonth: boolean) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', ...(withMonth ? { month: 'short' } : {}), timeZone: 'UTC' });

/** Finished per working day as a line over its area, a dot on each day. */
const AreaTrend: React.FC<{ data: Array<{ day: string; total: number }> }> = ({ data }) => {
  const top = Math.max(1, ...data.map((d) => d.total));
  const x = (i: number) => 30 + (data.length > 1 ? (i * 690) / (data.length - 1) : 345);
  const y = (v: number) => 100 - (v / top) * 86;
  const line = data.map((d, i) => `${x(i)},${y(d.total)}`).join(' ');
  return (
    <svg viewBox="0 0 730 122" className="w-full" role="img" aria-label={data.map((d) => `${shortDay(d.day, true)}: ${d.total}`).join(', ')} data-testid="follow-trend-chart">
      {[0, Math.round(top / 2), top].filter((v, i, all) => all.indexOf(v) === i).map((v) => (
        <g key={v}>
          <line x1="22" x2="724" y1={y(v)} y2={y(v)} stroke="var(--color-line)" />
          <text x="18" y={y(v) + 3} textAnchor="end" fontSize="9" fill="var(--color-muted)">{v}</text>
        </g>
      ))}
      {data.length > 0 && <polygon points={`${x(0)},100 ${line} ${x(data.length - 1)},100`} fill="var(--color-brand-500)" opacity="0.13" />}
      <polyline points={line} fill="none" stroke="var(--color-brand-500)" strokeWidth="1.8" />
      {data.map((d, i) => (
        <g key={d.day}>
          <circle cx={x(i)} cy={y(d.total)} r={i === data.length - 1 ? 3.2 : 1.8} fill="var(--color-brand-500)">
            <title>{`${shortDay(d.day, true)}: ${d.total} finished`}</title>
          </circle>
          <text x={x(i)} y="115" textAnchor="middle" fontSize="8.5" fill="var(--color-muted)">
            {shortDay(d.day, i === 0 || d.day.slice(5, 7) !== data[i - 1].day.slice(5, 7))}
          </text>
        </g>
      ))}
    </svg>
  );
};

export const TrendSection: React.FC<{ page: FollowUpPage }> = ({ page }) => (
  <ChartFrame
    pill
    title="Finished per working day (Sunday to Thursday)"
    sub={page.scope === 'engineer' ? undefined : `Last ${page.output.trend.length} working days`}
    rows={page.output.trend.map((d) => ({ label: d.day, value: d.total }))}
    testId="follow-trend"
  >
    <AreaTrend data={page.output.trend} />
  </ChartFrame>
);

export const TimeQualitySection: React.FC<{ page: FollowUpPage }> = ({ page }) => {
  const { cables, matched, reusePct } = page.reuse;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <LookPanel title="Time" sub="Averages, figures only: working time, Sunday to Thursday, hold left out" testId="follow-time">
        <Figures
          rows={[
            ['Time to take', num(page.time.avgHoursToTake, 'h'), 'From the box to an engineer'],
            ['Per quotation', page.time.avgWorkingDaysPerQuotation == null ? '—' : `${page.time.avgWorkingDaysPerQuotation.toFixed(1)} days`, 'Average this month'],
            ['Per cable', num(page.time.avgWorkingHoursPerCable, 'h'), 'Average this month'],
            ['On hold this week', `${page.time.holdHoursThisWeek} h`, 'Working hours held'],
          ]}
        />
      </LookPanel>
      <LookPanel title="Quality and SLA" sub="This month, figures only" testId="follow-quality">
        <Figures
          rows={[
            ['Right first time', pct(page.quality.rightFirstTimePct), `${page.quality.cameBack} of ${page.quality.releasedMonth} releases came back`],
            ['On time', pct(page.sla.onTimePct), `Late: ${pct(page.sla.latePct)} of ${page.sla.finishedMonth}`],
            ['Returned to Sales', page.quality.returnedToSales, `${page.quality.rejected} rejected`],
            ['Versions per quotation', page.quality.versionsPerQuotation ?? '—', 'Of the quotations finished'],
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-3 py-1.5 text-[15px]" data-testid="follow-reuse">
          <span className="text-muted">Reuse: cables matched to the Cable Master ({pct(reusePct)})</span>
          <span className="flex items-center gap-2.5">
            <span className="h-2 w-20 overflow-hidden rounded-full bg-brand-50" aria-hidden>
              <i className="block h-full bg-success-500" style={{ width: `${cables ? (matched / cables) * 100 : 0}%` }} />
            </span>
            <b className="font-semibold tabular-nums text-ink">{matched} of {cables}</b>
          </span>
        </div>
      </LookPanel>
    </div>
  );
};

const STATE_LABEL: Record<FollowUpLoadRow['state'], { text: string; tone?: string }> = {
  overloaded: { text: 'Overloaded', tone: 'late' },
  room: { text: 'Has room', tone: 'ok' },
  balanced: { text: 'Balanced' },
};

export const LoadSection: React.FC<{ page: FollowUpPage; onOpenEngineer: (id: string) => void }> = ({ page, onOpenEngineer }) => (
  <LookPanel
    title="Load balance"
    sub={`Average open: ${page.load.averageOpen}.${page.load.next ? ` Next assignment: ${page.load.next.name} has the least open work (${page.load.next.open}).` : ''}`}
    testId="follow-load"
  >
    <div className="eq-edge-table overflow-x-auto">
      <table className="dl-table eq-stack-phone eq-stack-plain">
        <thead>
          <tr>
            <th>Engineer</th>
            <th className="dl-num">Open</th>
            <th className="dl-num">Late</th>
            <th className="dl-num">Near limit</th>
            <th className="dl-num">Done this week</th>
            <th className="dl-num">Done this month</th>
            <th className="dl-num">Days per quotation</th>
            <th className="dl-num">On time · Right first time</th>
            <th>Load</th>
          </tr>
        </thead>
        <tbody>
          {page.load.rows.map((r) => (
            <tr key={r.id} data-testid="follow-engineer-row">
              <td>
                <button type="button" className="dl-link" onClick={() => onOpenEngineer(r.id)}>{r.name}</button>
                {r.teamName && <span className="dl-quiet block">{r.teamName.replace(/^Technical Office:\s*/, '')}</span>}
              </td>
              <td className="dl-num" data-label="Open">{r.open}</td>
              <td className="dl-num" data-label="Late">{r.late}</td>
              <td className="dl-num" data-label="Near limit">{r.nearLimit}</td>
              <td className="dl-num" data-label="Done this week">{r.finishedWeek}</td>
              <td className="dl-num" data-label="Done this month">{r.finishedMonth}</td>
              <td className="dl-num" data-label="Days per quotation">{one(r.avgWorkingDays)}</td>
              <td className="dl-num" data-label="On time · Right first time">
                {pct(r.onTimePct)}
                {r.rightFirstTimePct != null && <span className="dl-quiet block">{r.rightFirstTimePct}% right first time</span>}
              </td>
              <td data-label="Load"><span className="eq-chip" data-tone={STATE_LABEL[r.state].tone}>{STATE_LABEL[r.state].text}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </LookPanel>
);

export const TeamsSection: React.FC<{ page: FollowUpPage; onOpenTeam: (region: string) => void }> = ({ page, onOpenTeam }) =>
  page.teams.length === 0 ? null : (
    <section className="space-y-4" aria-label="Team against team" data-testid="follow-teams">
      <div>
        <h3 className="dl-title">Team against team</h3>
        <p className="text-[15px] text-muted">This month</p>
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <ChartFrame pill title="Finished this month per team" rows={page.teams.map((t) => ({ label: t.label, value: t.finishedMonth }))}>
          <BarList data={page.teams.map((t) => ({ key: t.region, label: t.label, value: t.finishedMonth, hint: `${t.label}: ${t.finishedMonth} finished this month`, onPick: () => onOpenTeam(t.region) }))} />
        </ChartFrame>
        <ChartFrame pill title="Open now per team" rows={page.teams.map((t) => ({ label: t.label, value: `${t.open} (${t.late} late)` }))}>
          <BarList data={page.teams.map((t) => ({ key: t.region, label: t.label, value: t.open, shown: `${t.open} (${t.late} late)`, hint: `${t.label}: ${t.open} open, ${t.late} late`, onPick: () => onOpenTeam(t.region) }))} />
        </ChartFrame>
      </div>
      <LookPanel title="Teams">
        <div className="eq-edge-table overflow-x-auto">
          <table className="dl-table eq-stack-phone eq-stack-plain">
            <thead>
              <tr>
                <th>Team</th>
                <th className="dl-num">Engineers</th>
                <th className="dl-num">On time</th>
                <th className="dl-num">Days per quotation</th>
                <th className="dl-num">Right first time</th>
              </tr>
            </thead>
            <tbody>
              {page.teams.map((t) => (
                <tr key={t.region}>
                  <td><button type="button" className="dl-link" onClick={() => onOpenTeam(t.region)}>{t.label}</button></td>
                  <td className="dl-num" data-label="Engineers">{t.engineers}</td>
                  <td className="dl-num" data-label="On time">{pct(t.onTimePct)}</td>
                  <td className="dl-num" data-label="Days per quotation">{one(t.avgWorkingDays)}</td>
                  <td className="dl-num" data-label="Right first time">{pct(t.rightFirstTimePct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </LookPanel>
    </section>
  );
