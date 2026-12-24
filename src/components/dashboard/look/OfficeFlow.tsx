/** What came to the Technical Office, what is there and what left it, and each engineer's day (R13-15). Counts are the server's. */
import React, { useCallback } from 'react';
import type { DashboardState, OfficeListKey, StatePeriod } from '../../../domain/dashboardStates';
import { STATE_PERIOD_WORDS } from '../../../domain/dashboardStates';
import type { OfficeManagerFigures } from '../../../services/dashboardStatesApiService';
import { ChartFrame, dayLabel } from '../DashboardCharts';
import { LookPanel } from './LookParts';

/** Left the Technical Office: at Procurement now, and released or returned in the period. Each opens its list. */
export const LeftOfficeLine: React.FC<{ left: OfficeManagerFigures['left']; period: StatePeriod; onList: (list: OfficeListKey) => void }> = ({ left, period, onList }) => {
  const items: Array<{ key: OfficeListKey; text: string; count: number }> = [
    { key: 'at_procurement', text: 'at Procurement now', count: left.atProcurement },
    { key: 'released', text: `released to Costing ${STATE_PERIOD_WORDS[period]}`, count: left.released },
    { key: 'returned', text: `returned to Sales ${STATE_PERIOD_WORDS[period]}`, count: left.returned },
  ];
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px]" data-testid="left-the-office">
      <span className="font-semibold">Left the Technical Office:</span>
      {items.map((i) => (
        <button key={i.key} type="button" className="dl-link" onClick={() => onList(i.key)} data-testid={`left-${i.key}`}>
          <span className="tabular-nums">{i.count}</span> {i.text}
        </button>
      ))}
    </p>
  );
};

const OUT_WORDS: Array<{ key: keyof OfficeManagerFigures['moves']['out']; label: string }> = [
  { key: 'costing', label: 'to Costing' },
  { key: 'procurement', label: 'to Procurement' },
  { key: 'sales', label: 'back to Sales' },
  { key: 'rejected', label: 'rejected' },
  { key: 'replaced', label: 'replaced by a new version' },
];

const Bar: React.FC<{ value: number; top: number; tone: 'dl-in' | 'dl-out'; hint: string }> = ({ value, top, tone, hint }) => (
  <span className="flex h-full w-1/2 flex-col items-center justify-end" title={hint} tabIndex={0} aria-label={hint}>
    <span className="text-[10px] tabular-nums">{value > 0 ? value : ''}</span>
    <span className={`block w-full max-w-[14px] rounded-t-[3px] ${tone}`} style={{ height: value > 0 ? `${Math.max(4, (value / top) * 80)}%` : '1px' }} />
  </span>
);

/** Three parts: came in, there now, went out, with a pair of bars per working day. */
export const ThreeParts: React.FC<{ figures: OfficeManagerFigures; onList: (list: DashboardState) => void }> = ({ figures, onList }) => {
  const { moves, withTheOffice, states } = figures;
  const top = Math.max(1, ...moves.days.flatMap((d) => [d.cameIn, d.wentOut]));
  const newest = moves.days[moves.days.length - 1]?.day;
  // On a phone the days scroll inside their box, which opens at the newest day. Only the box moves, and only when it is first shown or a new
  // day arrives, so a refresh leaves the reader where they were. On a wide screen there is nothing to scroll.
  const openAtNewest = useCallback((box: HTMLDivElement | null) => {
    if (box) box.scrollLeft = box.scrollWidth;
  }, [newest]);
  return (
    <LookPanel title="In and out of the Technical Office" hint={moves.days.length ? `Since ${dayLabel(moves.days[0].day)}` : undefined} testId="three-parts">
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="dl-part" data-testid="part-in">
          <p className="text-[12px] font-semibold">Came in</p>
          <p className="dl-part-count">{moves.cameIn}</p>
          <p className="dl-quiet">from Sales, or back from Procurement</p>
        </div>
        <div className="dl-part" data-testid="part-now">
          <p className="text-[12px] font-semibold">There now</p>
          <p className="dl-part-count">{withTheOffice}</p>
          <p className="text-[12px]">
            <button type="button" className="dl-link" onClick={() => onList('pending')}>{states.pending} pending</button> ·{' '}
            <button type="button" className="dl-link" onClick={() => onList('late')}>{states.late} late</button>
          </p>
        </div>
        <div className="dl-part" data-testid="part-out">
          <p className="text-[12px] font-semibold">Went out</p>
          <p className="dl-part-count">{moves.wentOut}</p>
          <p className="dl-quiet">{OUT_WORDS.filter((o) => moves.out[o.key] > 0).map((o) => `${moves.out[o.key]} ${o.label}`).join(' · ') || 'Nothing left'}</p>
        </div>
      </div>
      <ChartFrame
        className="mt-3"
        title="Came in and went out per working day"
        rows={moves.days.map((d) => ({ label: dayLabel(d.day), value: `${d.cameIn} in, ${d.wentOut} out` }))}
        valueHead="In, out"
        testId="moves-per-day"
      >
        <p className="mb-2 flex gap-4 text-[12px]">
          <span className="inline-flex items-center gap-1"><span className="dl-in inline-block h-2.5 w-2.5" aria-hidden /> Came in</span>
          <span className="inline-flex items-center gap-1"><span className="dl-out inline-block h-2.5 w-2.5" aria-hidden /> Went out</span>
        </p>
        <div ref={openAtNewest} className="dl-days flex gap-2" data-testid="moves-days">
          {moves.days.map((d) => (
            <div key={d.day} className="min-w-0 flex-1 text-center">
              <div className="flex h-24 items-end justify-center gap-[2px]">
                <Bar value={d.cameIn} top={top} tone="dl-in" hint={`${dayLabel(d.day)}: ${d.cameIn} came in`} />
                <Bar value={d.wentOut} top={top} tone="dl-out" hint={`${dayLabel(d.day)}: ${d.wentOut} went out`} />
              </div>
              <p className="dl-quiet mt-1 text-[10px] leading-tight">{dayLabel(d.day)}</p>
            </div>
          ))}
        </div>
      </ChartFrame>
    </LookPanel>
  );
};

/** Each engineer's day: what came today, how much of it is finished, and what was finished that came earlier. The rows add up to the office. */
export const EngineersToday: React.FC<{ figures: OfficeManagerFigures; onEngineer: (userId: string) => void }> = ({ figures, onEngineer }) => {
  const { engineers, office, nobodyYet } = figures;
  const cell = (n: number) => <td className="dl-num">{n}</td>;
  return (
    <LookPanel title="Engineers today" hint="A quotation counts for the engineer who finished it, or has it now" testId="engineers-today">
      <div className="overflow-x-auto">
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
                  {e.teamName && <span className="dl-quiet"> · {e.teamName}</span>}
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
