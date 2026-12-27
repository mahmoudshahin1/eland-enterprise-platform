/** What came to the Technical Office, what is there and what left it, and each engineer's day (R13-15). Counts are the server's. */
import React from 'react';
import type { DashboardState, OfficeListKey, StatePeriod } from '../../../domain/dashboardStates';
import { STATE_PERIOD_WORDS } from '../../../domain/dashboardStates';
import type { OfficeManagerFigures } from '../../../services/dashboardStatesApiService';
import type { OfficeTimeSplit } from '../../../services/technicalOfficeDashboardApiService';
import { CAME_IN, DayTable } from '../DashboardCharts';
import { LookPanel } from './LookParts';

/** Left the Technical Office: at Procurement now, and released or returned in the period. Each opens its list. */
export const LeftOfficeLine: React.FC<{ left: OfficeManagerFigures['left']; period: StatePeriod; onList: (list: OfficeListKey) => void; labelLast?: boolean }> = ({ left, period, onList, labelLast }) => {
  const items: Array<{ key: OfficeListKey; text: string; count: number }> = [
    { key: 'at_procurement', text: 'at Procurement now', count: left.atProcurement },
    { key: 'released', text: `released to Costing ${STATE_PERIOD_WORDS[period]}`, count: left.released },
    { key: 'returned', text: `returned to Sales ${STATE_PERIOD_WORDS[period]}`, count: left.returned },
  ];
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]" data-testid="left-the-office">
      {!labelLast && <span className="font-semibold">Left the Technical Office:</span>}
      {items.map((i) => (
        <button key={i.key} type="button" className="dl-link" onClick={() => onList(i.key)} data-testid={`left-${i.key}`}>
          <span className="tabular-nums">{i.count}</span> {i.text}
        </button>
      ))}
      {labelLast && <span>Left the Technical Office:</span>}
    </p>
  );
};

const WENT_OUT_LIGHT = '#9cb8d9';
/** "Sun 20", as the design writes a day in its table. */
const shortDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
const longDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).replace(',', '');

const OUT_WORDS: Array<{ key: keyof OfficeManagerFigures['moves']['out']; label: string }> = [
  { key: 'costing', label: 'To Costing' },
  { key: 'procurement', label: 'To Procurement' },
  { key: 'sales', label: 'Back to Sales' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'replaced', label: 'Replaced by a new version' },
];

/** Came in, there now, went out; one line per working day with both bars; and where the ones that left went. */
export const ThreeParts: React.FC<{ figures: OfficeManagerFigures; onList: (list: DashboardState) => void }> = ({ figures, onList }) => {
  const { moves, withTheOffice, states } = figures;
  const gone = OUT_WORDS.filter((o) => moves.out[o.key] > 0);
  return (
    <LookPanel title="In and out of the Technical Office" sub={moves.days.length ? `Since ${longDay(moves.days[0].day)}` : undefined} testId="three-parts">
      <div className="eq-trio">
        <div data-testid="part-in">
          <p><i style={{ background: CAME_IN }} aria-hidden />Came in</p>
          <b>{moves.cameIn}</b>
          <span>from Sales, or back from Procurement</span>
        </div>
        <div data-testid="part-now">
          <p>There now</p>
          <b>{withTheOffice}</b>
          <span>
            <button type="button" className="hover:underline" onClick={() => onList('pending')}>{states.pending} pending</button> ·{' '}
            <button type="button" className="hover:underline" onClick={() => onList('late')}>{states.late} late</button>
          </span>
        </div>
        <div data-testid="part-out">
          <p><i style={{ background: WENT_OUT_LIGHT }} aria-hidden />Went out</p>
          <b>{moves.wentOut}</b>
        </div>
      </div>
      <div className="mt-4" data-testid="moves-per-day">
        <DayTable testId="moves-days" plain leftColour={WENT_OUT_LIGHT} days={moves.days.map((d) => ({ key: d.day, label: shortDay(d.day), came: d.cameIn, left: d.wentOut }))} />
      </div>
      {gone.length > 0 && (
        <div className="mt-3 border-t border-line pt-3" data-testid="moves-where">
          <p className="text-[15px] font-semibold text-ink">Where the {moves.wentOut} went</p>
          <dl className="mt-1 grid grid-cols-2 gap-x-7">
            {gone.map((o) => (
              <div key={o.key} className="flex justify-between gap-2 py-1 text-[15px]">
                <dt className="text-muted">{o.label}</dt>
                <dd className="font-semibold tabular-nums text-ink">{moves.out[o.key]}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </LookPanel>
  );
};

/** How long one quotation stays in the office: one number and one line up to the limit of 3 working days. */
export const TimeInOffice: React.FC<{ days: number | null; range: number; split?: OfficeTimeSplit | null }> = ({ days, range, split }) => (
  <LookPanel title="Time in the Technical Office" sub={`Average for one quotation, last ${range} days, in working days`} testId="time-in-office">
    {days === null ? (
      <p className="text-[15px] text-muted">Nothing measured yet.</p>
    ) : (
      <>
        <p className="text-[15px] text-muted"><b className="text-[24px] font-semibold tabular-nums text-ink">{days.toFixed(1)}</b> of 3 working days</p>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-brand-50" aria-hidden>
          {split ? (
            <span className="flex h-full" style={{ width: `${Math.min(100, (days / 3) * 100)}%` }}>
              <i className="block h-full" style={{ background: WENT_OUT_LIGHT, flexGrow: split.inBoxDays }} />
              <i className="block h-full bg-brand-500" style={{ flexGrow: split.engineerDays }} />
            </span>
          ) : (
            <i className="block h-full bg-brand-500" style={{ width: `${Math.min(100, (days / 3) * 100)}%` }} />
          )}
        </div>
        {split && (
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted" data-testid="time-split">
            <span><i className="mr-1.5 inline-block h-2 w-2 rounded-[2px]" style={{ background: WENT_OUT_LIGHT }} aria-hidden />In the box <b className="tabular-nums text-ink">{split.inBoxDays.toFixed(1)} d</b></span>
            <span><i className="mr-1.5 inline-block h-2 w-2 rounded-[2px] bg-brand-500" aria-hidden />With the engineer <b className="tabular-nums text-ink">{split.engineerDays.toFixed(1)} d</b></span>
            <span>On hold, not counted <b className="tabular-nums text-ink">{split.onHoldDays.toFixed(1)} d</b></span>
          </p>
        )}
      </>
    )}
  </LookPanel>
);

/** Each engineer's day: what came today, how much of it is finished, and what was finished that came earlier. The rows add up to the office. */
export const EngineersToday: React.FC<{ figures: OfficeManagerFigures; onEngineer: (userId: string) => void }> = ({ figures, onEngineer }) => {
  const { engineers, office, nobodyYet } = figures;
  const cell = (n: number) => <td className="dl-num">{n}</td>;
  return (
    <LookPanel title="Engineers today" sub="A quotation counts for the engineer who finished it, or has it now" testId="engineers-today">
      <div className="eq-edge-table overflow-x-auto">
        <table className="dl-table">
          <thead>
            <tr>
              <th>Engineer</th>
              <th className="dl-num">Came today</th>
              <th className="dl-num">Finished of those</th>
              <th className="dl-num">Finished, came earlier</th>
              <th className="dl-num">Assigned today</th>
            </tr>
          </thead>
          <tbody>
            {engineers.map((e) => (
              <tr key={e.id} data-testid="engineer-today-row">
                <td>
                  <button type="button" className="dl-link" onClick={() => onEngineer(e.id)} title={`Follow-up of ${e.name}`}>{e.name}</button>
                  {e.teamName && <span className="dl-quiet block">{e.teamName.replace(/^Technical Office:\s*/, '')}</span>}
                </td>
                {cell(e.came)}
                {cell(e.finishedOfCame)}
                {cell(e.finishedEarlier)}
                {cell(e.assigned)}
              </tr>
            ))}
            {nobodyYet > 0 && (
              <tr data-testid="engineer-today-nobody">
                <td className="dl-quiet">Nobody has it yet</td>
                {cell(nobodyYet)}
                {cell(0)}
                {cell(0)}
                {cell(0)}
              </tr>
            )}
            <tr className="dl-total" data-testid="engineer-today-office">
              <td>The office</td>
              {cell(office.came)}
              {cell(office.finishedOfCame)}
              {cell(office.finishedEarlier)}
              {cell(office.assigned)}
            </tr>
          </tbody>
        </table>
      </div>
    </LookPanel>
  );
};
