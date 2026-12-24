/**
 * Small chart pieces shared by the role dashboards (item 18). Plain HTML and CSS, no chart library:
 * thin bars anchored to the baseline with a rounded data end, a 2px surface gap between segments,
 * a tooltip on hover and keyboard focus, direct value labels, and a table view of every chart.
 * Bars grow once on mount (CSS only, off under reduced motion). A bar with `onPick` is a button that
 * opens the list it counts (item 31).
 */
import React, { useState } from 'react';

/** Categorical slots, fixed order (validated: brand blue, orange, green, amber on the light surface). */
export const SERIES_COLORS = ['#0050a2', '#f47230', '#00b894', '#f2a600'] as const;
/** Meter: the done part in the brand blue on a light track. */
export const METER_DONE = '#0050a2';
export const METER_TRACK = '#e6edf5';
export const STATUS_CRITICAL = '#dc3c3d';
/** A fifth part or more folds into a neutral grey, never a new hue. */
export const OTHER_COLOR = '#8796a8';

export interface ChartDatum {
  key: string;
  label: string;
  value: number;
  /** Plain words for the tooltip, e.g. "4 quotations at Costing". */
  hint?: string;
  color?: string;
  onPick?: () => void;
}

/** A chart with a title and a "Show table" switch; the table lists the same numbers. */
export const ChartFrame: React.FC<{
  title: string;
  rows: Array<{ label: string; value: React.ReactNode }>;
  valueHead?: string;
  children: React.ReactNode;
  className?: string;
  testId?: string;
}> = ({ title, rows, valueHead = 'Count', children, className = '', testId }) => {
  const [table, setTable] = useState(false);
  return (
    <section className={`eq-panel p-4 ${className}`} aria-label={title} data-testid={testId}>
      <header className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-[#002f60]">{title}</h3>
        <button type="button" className="text-[12px] text-[#0050a2] hover:underline" aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </header>
      {table ? (
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-left text-slate-600">
              <th className="py-1 font-normal">Item</th>
              <th className="py-1 text-right font-normal">{valueHead}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-[#ccdcec]">
                <td className="py-1">{r.label}</td>
                <td className="py-1 text-right tabular-nums">{r.value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        children
      )}
    </section>
  );
};

/** A hover / focus tooltip for one mark. */
const Tip: React.FC<{ text: string }> = ({ text }) => (
  <span
    role="tooltip"
    className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap border border-[#ccdcec] bg-white px-2 py-1 text-[11px] text-slate-800 shadow group-hover:block group-focus-visible:block"
  >
    {text}
  </span>
);

function Mark({ datum, className, style, children }: { datum: ChartDatum; className: string; style: React.CSSProperties; children?: React.ReactNode }) {
  const text = datum.hint ?? `${datum.label}: ${datum.value}`;
  if (datum.onPick) {
    return (
      <button type="button" className={`group relative ${className}`} style={style} onClick={datum.onPick} aria-label={`${text}. Show the list`}>
        {children}
        <Tip text={text} />
      </button>
    );
  }
  return (
    <span className={`group relative ${className}`} style={style} tabIndex={0} aria-label={text}>
      {children}
      <Tip text={text} />
    </span>
  );
}

/** Horizontal bars, one per item, value written at the bar's end. */
export const BarList: React.FC<{ data: ChartDatum[]; max?: number; testId?: string }> = ({ data, max, testId }) => {
  const top = Math.max(1, max ?? Math.max(0, ...data.map((d) => d.value)));
  return (
    <ul className="space-y-2" data-testid={testId}>
      {data.map((d, i) => (
        <li key={d.key} className="grid grid-cols-[minmax(7rem,11rem)_1fr_auto] items-center gap-2 text-[12px]">
          <span className="truncate text-slate-700" title={d.label}>
            {d.label}
          </span>
          <span className="h-3 w-full bg-[#f4f8fc]">
            {d.value > 0 && (
              <Mark
                datum={d}
                className="eq-bar-x block h-3 rounded-r-[4px]"
                style={{ width: `${(d.value / top) * 100}%`, background: d.color ?? SERIES_COLORS[0], animationDelay: `${i * 40}ms` }}
              />
            )}
          </span>
          <span className="min-w-[2ch] text-right font-semibold tabular-nums text-slate-900">{d.value}</span>
        </li>
      ))}
    </ul>
  );
};

/** Vertical columns over days (the trend), the highest and the last day labelled. */
export const ColumnTrend: React.FC<{ data: Array<{ day: string; total: number }>; unit: string; testId?: string }> = ({ data, unit, testId }) => {
  const top = Math.max(1, ...data.map((d) => d.total));
  const peak = data.reduce((best, d, i) => (d.total > (data[best]?.total ?? -1) ? i : best), 0);
  return (
    <div data-testid={testId}>
      <div className="flex h-28 items-end gap-[2px] border-b border-[#ccdcec]">
        {data.map((d, i) => (
          <div key={d.day} className="relative flex h-full flex-1 flex-col justify-end">
            {(i === peak || i === data.length - 1) && d.total > 0 && (
              <span className="mb-0.5 text-center text-[10px] tabular-nums text-slate-700">{d.total}</span>
            )}
            <Mark
              datum={{ key: d.day, label: d.day, value: d.total, hint: `${dayLabel(d.day)}: ${d.total} ${unit}` }}
              className="eq-bar-y block rounded-t-[4px]"
              style={{ height: `${Math.max(d.total > 0 ? 4 : 1, (d.total / top) * 100)}%`, background: d.total > 0 ? SERIES_COLORS[0] : METER_TRACK, animationDelay: `${i * 20}ms` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>{data[0] ? dayLabel(data[0].day) : ''}</span>
        <span>{data.length ? dayLabel(data[data.length - 1].day) : ''}</span>
      </div>
    </div>
  );
};

export function dayLabel(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', weekday: 'short', timeZone: 'UTC' });
}

/** Done against not done, as a meter: the done part in the brand blue on a light track. */
export const DoneMeter: React.FC<{ done: number; total: number; label: string; onPickDone?: () => void; onPickOpen?: () => void; testId?: string }> = ({
  done,
  total,
  label,
  onPickDone,
  onPickOpen,
  testId,
}) => {
  const open = Math.max(0, total - done);
  const pct = total > 0 ? Math.round((done / total) * 100) : null;
  return (
    <div className="space-y-1" data-testid={testId}>
      <div className="flex items-baseline justify-between text-[12px]">
        <span className="text-slate-700">{label}</span>
        <span className="tabular-nums text-slate-900">{pct == null ? 'Nothing yet' : `${pct}% done`}</span>
      </div>
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[4px] bg-[#e6edf5]" role="img" aria-label={`${label}: ${done} done, ${open} not done`}>
        {done > 0 && <span className="eq-bar-x block h-full" style={{ width: `${(done / Math.max(1, total)) * 100}%`, background: METER_DONE }} />}
      </div>
      <div className="flex gap-3 text-[12px]">
        <MeterCount count={done} text="done" onPick={onPickDone} strong />
        <MeterCount count={open} text="not done" onPick={onPickOpen} />
      </div>
    </div>
  );
};

const MeterCount: React.FC<{ count: number; text: string; onPick?: () => void; strong?: boolean }> = ({ count, text, onPick, strong }) => {
  const body = (
    <>
      <span className={`inline-block h-2 w-2 ${strong ? '' : 'border border-[#99b9da]'}`} style={{ background: strong ? METER_DONE : METER_TRACK }} aria-hidden />
      <span className="font-semibold tabular-nums">{count}</span> {text}
    </>
  );
  return onPick ? (
    <button type="button" className="inline-flex items-center gap-1 text-slate-800 hover:text-[#0050a2] hover:underline" onClick={onPick}>
      {body}
    </button>
  ) : (
    <span className="inline-flex items-center gap-1 text-slate-800">{body}</span>
  );
};

/** One bar split into parts with a 2px gap, a legend under it; each part opens its list. */
export const StackedBar: React.FC<{ parts: ChartDatum[]; testId?: string }> = ({ parts, testId }) => {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div className="space-y-2" data-testid={testId}>
      {/* The 2px gaps show the surface; an empty bar keeps its track. */}
      <div className={`flex h-3 w-full gap-[2px] ${total > 0 ? '' : 'bg-[#e6edf5]'}`}>
        {total > 0 &&
          parts.map((p, i) =>
            p.value > 0 ? (
              <Mark key={p.key} datum={p} className="eq-bar-x block h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(p.value / total) * 100}%`, background: p.color ?? SERIES_COLORS[i] ?? OTHER_COLOR }} />
            ) : null
          )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {parts.map((p, i) => (
          <span key={p.key} className="inline-flex items-center gap-1 text-[12px] text-slate-700">
            <span className="inline-block h-2.5 w-2.5" style={{ background: p.color ?? SERIES_COLORS[i] ?? OTHER_COLOR }} aria-hidden />
            <span className="font-semibold tabular-nums text-slate-900">{p.value}</span> {p.label}
          </span>
        ))}
      </div>
    </div>
  );
};
