/**
 * Small chart pieces shared by the role dashboards (item 18). Plain HTML and CSS, no chart library:
 * thin bars anchored to the baseline with a rounded data end, a 2px surface gap between segments,
 * a tooltip on hover and keyboard focus, direct value labels, and a table view of every chart.
 * Bars grow once on mount (CSS only, off under reduced motion). A bar with `onPick` is a button that
 * opens the list it counts (item 31).
 */
import React, { useState } from 'react';
import { Picture, type PictureName } from '../ui/Picture';
import { Badge } from '../ui/Badge';

/** The colour of a department, the same on every chart: Sales, Technical Office, Procurement, Costing. */
export const DEPARTMENT_COLORS = { sales: '#0050a2', technicalOffice: '#3d94dd', procurement: '#a8581f', costing: '#8f6fd6' } as const;
/** Categorical slots, fixed order (checked for colour-blind readers on the white card). */
export const SERIES_COLORS = [DEPARTMENT_COLORS.sales, DEPARTMENT_COLORS.technicalOffice, DEPARTMENT_COLORS.procurement, DEPARTMENT_COLORS.costing] as const;
/** Meter: the done part in the brand blue on a light track. */
export const METER_DONE = '#0050a2';
export const METER_TRACK = '#e6edf5';
/** The late red of the tokens (--color-late). */
export const STATUS_CRITICAL = '#c22a22';
/** A fifth part or more folds into a neutral grey, never a new hue. */
export const OTHER_COLOR = '#8796a8';
/** What came in and what went out, on the day table. */
export const CAME_IN = '#0050a2';
export const WENT_OUT = '#0b7285';

export interface ChartDatum {
  key: string;
  label: string;
  value: number;
  /** Plain words for the tooltip, e.g. "4 quotations at Costing". */
  hint?: string;
  color?: string;
  onPick?: () => void;
  /** Written in place of the number. */
  shown?: string;
}

/** A chart with a title and a "Show table" switch; the table lists the same numbers. */
export const ChartFrame: React.FC<{
  title: string;
  rows: Array<{ label: string; value: React.ReactNode }>;
  valueHead?: string;
  children: React.ReactNode;
  className?: string;
  testId?: string;
  sub?: string;
  /** The switch as a small button, as the follow-up pages draw it. */
  pill?: boolean;
}> = ({ title, rows, valueHead = 'Count', children, className = '', testId, sub: line, pill }) => {
  const [table, setTable] = useState(false);
  return (
    <section className={`eq-panel eq-panel-pad ${className}`} aria-label={title} data-testid={testId}>
      <header className="mb-3 flex items-baseline justify-between gap-2">
        <div>
          <h3 className="eq-h2">{title}</h3>
          {line && <p className="text-[15px] text-muted">{line}</p>}
        </div>
        <button type="button" className={pill ? 'eq-btn2' : 'eq-link text-[13px]'} aria-pressed={table} onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </header>
      {table ? (
        <table className="w-full text-[15px]">
          <thead>
            <tr className="text-left text-[13px] text-muted">
              <th className="py-1.5 font-medium">Item</th>
              <th className="py-1.5 text-right font-medium">{valueHead}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-t border-line">
                <td className="py-1.5">{r.label}</td>
                <td className="py-1.5 text-right tabular-nums">{r.value}</td>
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
    className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-field bg-brand-900 px-2.5 py-1.5 text-[12px] font-medium text-white shadow-overlay group-hover:block group-focus-visible:block"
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

/** Horizontal bars, one per item: the name and its number on one line, the bar under them. */
export const BarList: React.FC<{
  data: ChartDatum[];
  max?: number;
  testId?: string;
  /** A ranked list: the place and the name's initials before it, and what the number counts after it. */
  ranked?: string;
}> = ({ data, max, testId, ranked }) => {
  const top = Math.max(1, max ?? Math.max(0, ...data.map((d) => d.value)));
  return (
    <ul className="space-y-3" data-testid={testId}>
      {data.map((d, i) => (
        <li key={d.key} className="text-[15px]">
          <span className="flex items-baseline justify-between gap-3">
            {ranked && (
              <span className="flex shrink-0 items-center gap-2 self-center" aria-hidden>
                <span className="w-4 text-center text-muted">{i + 1}</span>
                <span className="grid h-7 w-7 place-items-center rounded-full bg-tint text-[11px] font-semibold text-brand-500">
                  {d.label.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                </span>
              </span>
            )}
            <span className="min-w-0 flex-1 break-words font-medium text-ink">{d.label}</span>
            <span className="shrink-0 font-semibold tabular-nums text-ink">
              {d.shown ?? d.value}
              {ranked && <span className="ml-1 text-[12px] font-normal text-muted">{ranked}</span>}
            </span>
          </span>
          <span className="mt-1.5 block h-2.5 w-full rounded-[5px]" style={{ background: METER_TRACK }}>
            {d.value > 0 && (
              <Mark
                datum={d}
                className="eq-bar-x block h-2.5 rounded-[5px]"
                style={{ width: `${(d.value / top) * 100}%`, background: d.color ?? SERIES_COLORS[0], animationDelay: `${i * 40}ms` }}
              />
            )}
          </span>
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
      <div className="flex h-28 items-end gap-[2px] border-b border-line">
        {data.map((d, i) => (
          <div key={d.day} className="relative flex h-full flex-1 flex-col justify-end">
            {(i === peak || i === data.length - 1) && d.total > 0 && (
              <span className="mb-0.5 text-center text-[12px] font-semibold tabular-nums text-ink">{d.total}</span>
            )}
            <Mark
              datum={{ key: d.day, label: d.day, value: d.total, hint: `${dayLabel(d.day)}: ${d.total} ${unit}` }}
              className="eq-bar-y block rounded-t-[4px]"
              style={{ height: `${Math.max(d.total > 0 ? 4 : 1, (d.total / top) * 100)}%`, background: d.total > 0 ? SERIES_COLORS[0] : METER_TRACK, animationDelay: `${i * 20}ms` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[12px] text-muted">
        <span>{data[0] ? dayLabel(data[0].day) : ''}</span>
        <span>{data.length ? dayLabel(data[data.length - 1].day) : ''}</span>
      </div>
    </div>
  );
};

/** The last ten working days (Sunday to Thursday; a Friday or Saturday only when something was sent), each bar with its number and day. */
export const WorkingDayTrend: React.FC<{ data: Array<{ day: string; total: number }>; unit: string }> = ({ data, unit }) => {
  const days = data.filter((d) => d.total > 0 || new Date(`${d.day}T00:00:00Z`).getUTCDay() < 5).slice(-10);
  const top = Math.max(1, ...days.map((d) => d.total));
  return (
    <div>
      <p className="mb-2 text-[15px] text-muted">{days.reduce((sum, d) => sum + d.total, 0)} {unit} in {days.length} working days</p>
      <div className="flex h-44 items-stretch gap-2.5">
        {days.map((d, i) => {
          const last = i === days.length - 1;
          return (
            <div key={d.day} className="flex min-w-0 flex-1 flex-col justify-end text-center">
              <span className="mb-1 text-[13px] font-semibold tabular-nums text-ink">{d.total}</span>
              <span className="flex min-h-0 flex-1 flex-col justify-end">
                <Mark
                  datum={{ key: d.day, label: d.day, value: d.total, hint: `${dayLabel(d.day)}: ${d.total} ${unit}` }}
                  className="eq-bar-y block rounded-t-[4px]"
                  style={{ height: `${Math.max(d.total > 0 ? 4 : 1, (d.total / top) * 100)}%`, background: last ? SERIES_COLORS[0] : '#b8cce2', animationDelay: `${i * 20}ms` }}
                />
              </span>
              <span className={`mt-1.5 whitespace-nowrap text-[12px] ${last ? 'font-semibold text-brand-500' : 'text-muted'}`}>{Number(d.day.slice(8))}</span>
            </div>
          );
        })}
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
      <div className="flex items-baseline justify-between text-[15px]">
        <span className="font-medium text-ink">{label}</span>
        <span className="font-semibold tabular-nums text-ink">{pct == null ? 'Nothing yet' : `${pct}% done`}</span>
      </div>
      <div className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[5px] bg-line" role="img" aria-label={`${label}: ${done} done, ${open} not done`}>
        {done > 0 && <span className="eq-bar-x block h-full" style={{ width: `${(done / Math.max(1, total)) * 100}%`, background: METER_DONE }} />}
      </div>
      <div className="flex gap-3 text-[13px]">
        <MeterCount count={done} text="done" onPick={onPickDone} strong />
        <MeterCount count={open} text="not done" onPick={onPickOpen} />
      </div>
    </div>
  );
};

const MeterCount: React.FC<{ count: number; text: string; onPick?: () => void; strong?: boolean }> = ({ count, text, onPick, strong }) => {
  const body = (
    <>
      <span className={`inline-block h-2.5 w-2.5 rounded-[3px] ${strong ? '' : 'border border-line-strong'}`} style={{ background: strong ? METER_DONE : METER_TRACK }} aria-hidden />
      <span className="font-semibold tabular-nums">{count}</span> {text}
    </>
  );
  return onPick ? (
    <button type="button" className="inline-flex items-center gap-1 text-ink hover:text-brand-500 hover:underline" onClick={onPick}>
      {body}
    </button>
  ) : (
    <span className="inline-flex items-center gap-1 text-ink">{body}</span>
  );
};

/** One bar split into parts with a 2px gap, a legend under it; each part opens its list. */
/** `of`: the largest total among the bars beside this one, so their lengths compare; an empty bar then draws nothing. */
export const StackedBar: React.FC<{ parts: ChartDatum[]; testId?: string; of?: number }> = ({ parts, testId, of }) => {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div className="space-y-2" data-testid={testId}>
      {/* The 2px gaps show the surface; an empty bar keeps its track. */}
      <div className={`flex h-3 gap-[2px] ${total > 0 || of != null ? '' : 'bg-line'}`} style={{ width: of ? `${(total / of) * 100}%` : '100%' }}>
        {total > 0 &&
          parts.map((p, i) =>
            p.value > 0 ? (
              <Mark key={p.key} datum={p} className="eq-bar-x block h-full first:rounded-l-[4px] last:rounded-r-[4px]" style={{ width: `${(p.value / total) * 100}%`, background: p.color ?? SERIES_COLORS[i] ?? OTHER_COLOR }} />
            ) : null
          )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {parts.map((p, i) => (
          <span key={p.key} className="inline-flex items-center gap-1.5 text-[13px] text-muted">
            <span className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: p.color ?? SERIES_COLORS[i] ?? OTHER_COLOR }} aria-hidden />
            {p.label} <span className="font-semibold tabular-nums text-ink">{p.value}</span>
          </span>
        ))}
      </div>
    </div>
  );
};

/** The whole in one ring (open against late, who holds what): the total in the middle, each part with its number beside it. */
export const Ring: React.FC<{ parts: ChartDatum[]; total: React.ReactNode; caption: string; testId?: string }> = ({ parts, total, caption, testId }) => {
  const sum = parts.reduce((n, p) => n + p.value, 0);
  const round = 2 * Math.PI * 80;
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? 3 : 0;
  let start = 0;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-4" data-testid={testId}>
      <div className="eq-ring">
        <svg viewBox="0 0 184 184" role="img" aria-label={`${caption}: ${shown.map((p) => `${p.label} ${p.value}`).join(', ') || 'nothing yet'}`}>
          <circle cx="92" cy="92" r="80" stroke={METER_TRACK} />
          {shown.map((p) => {
            const length = (p.value / sum) * round;
            const from = start;
            start += length;
            return (
              <circle
                key={p.key}
                cx="92"
                cy="92"
                r="80"
                stroke={p.color ?? SERIES_COLORS[parts.indexOf(p)] ?? OTHER_COLOR}
                strokeDasharray={`${Math.max(1, length - gap)} ${round}`}
                strokeDashoffset={-from}
              >
                <title>{p.hint ?? `${p.label}: ${p.value}`}</title>
              </circle>
            );
          })}
        </svg>
        <p>
          <b className="tabular-nums">{total}</b> <small>{caption}</small>
        </p>
      </div>
      <ul className="min-w-[180px] flex-1 text-[15px]">
        {parts.map((p, i) => (
          <li key={p.key} className="flex min-h-10 items-center gap-2 border-t border-line first:border-t-0">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: p.color ?? SERIES_COLORS[i] ?? OTHER_COLOR }} aria-hidden />
            {p.onPick ? (
              <button type="button" className="eq-link min-w-0 flex-1 text-start" onClick={p.onPick}>
                {p.label}
              </button>
            ) : (
              <span className="min-w-0 flex-1 text-ink">{p.label}</span>
            )}{' '}
            <b className="font-semibold tabular-nums text-ink">{p.value}</b>
          </li>
        ))}
      </ul>
    </div>
  );
};

/** Where the work waits, one tile per stage, joined by the order they stand in. A tile opens its list. */
export const StageTiles: React.FC<{ stages: Array<ChartDatum & { late?: number; returned?: number; picture?: PictureName; share?: string; noChip?: boolean }>; testId?: string }> = ({ stages, testId }) => (
  <ol className="grid grid-cols-[repeat(auto-fit,minmax(138px,1fr))] gap-3" data-testid={testId}>
    {stages.map((s, i) => {
      const style = { '--tile-colour': s.color ?? SERIES_COLORS[i] ?? OTHER_COLOR } as React.CSSProperties;
      const body = s.picture ? (
        // With a picture, as the design draws the company's tiles: picture, the part's colour and name, its number,
        // its share of the open work, and what needs someone there.
        <>
          <Picture name={s.picture} size={38} />
          <span className="flex items-center gap-1.5 text-[15px] font-semibold text-ink">
            <span className="h-2 w-2" style={{ background: 'var(--tile-colour)' }} aria-hidden />
            {s.label}
          </span>{' '}
          <b className="text-[28px] font-bold leading-tight tabular-nums text-ink">{s.value}</b>{' '}
          <span className="text-[13px] text-muted">{s.share}</span>{' '}
          {s.noChip ? null : s.returned ? <Badge tone="returned">{s.returned} returned</Badge> : s.late ? <Badge tone="late">{s.late} late</Badge> : <Badge tone="success">{s.hint ?? 'None late'}</Badge>}
        </>
      ) : (
        <>
          <span className="text-[15px] font-medium text-muted">{s.label}</span>{' '}
          <b className="text-[28px] font-bold leading-tight tabular-nums text-ink">{s.value}</b>{' '}
          {s.late ? <Badge tone="late">{s.late} late</Badge> : <span className="text-[13px] text-muted">{s.hint ?? 'None late'}</span>}
        </>
      );
      return (
        <li key={s.key}>
          {s.onPick ? (
            <button type="button" className="eq-tile" style={style} onClick={s.onPick} aria-label={`${s.label}: ${s.value}${s.late ? `, ${s.late} late` : ''}. Show the list`}>
              {body}
            </button>
          ) : (
            <div className="eq-tile" style={style}>
              {body}
            </div>
          )}
        </li>
      );
    })}
  </ol>
);

/** The picture of a day page: how long the oldest item has waited, against the days allowed. */
export function dayPage(days: number, allowed: number): '1' | '2' | '3' | 'l' {
  if (days > allowed) return 'l';
  if (days >= allowed) return '3';
  return days <= 1 ? '1' : '2';
}

/** A calendar page with a number on it: "2 days", late in red. The words are always read out, the colour is not alone. */
export const DayPage: React.FC<{ day: '1' | '2' | '3' | 'h' | 'l'; top: string; number: React.ReactNode; label: string }> = ({ day, top, number, label }) => (
  <span className="eq-day" data-day={day} role="img" aria-label={label}>
    <img src={`/brand/pictures/day-${day}.webp`} alt="" width={98} height={98} />
    <i aria-hidden>{top}</i>
    <b aria-hidden>{number}</b>
  </span>
);

/** Day by day: what came in, what went out, and the difference (it never draws two bars that look alike). */
export const DayTable: React.FC<{ days: Array<{ key: string; label: string; came: number; left: number }>; came?: string; left?: string; testId?: string; plain?: boolean; leftColour?: string }> = ({
  days,
  came = 'Came in',
  left = 'Went out',
  testId,
  plain,
  leftColour = WENT_OUT,
}) => {
  const top = Math.max(1, ...days.flatMap((d) => [d.came, d.left]));
  const bar = (value: number, colour: string) => (
    <span className="eq-daybar" style={{ '--share': value / top } as React.CSSProperties}>
      {value > 0 && <i style={{ background: colour }} aria-hidden />}
      <span className="tabular-nums">{value}</span>
    </span>
  );
  return (
    <table className="eq-daytable" data-testid={testId}>
      <thead>
        <tr>
          <th scope="col">Day</th>
          <th scope="col">{came}</th>
          <th scope="col">{left}</th>
          <th scope="col" className="eq-day-diff">
            Difference
          </th>
        </tr>
      </thead>
      <tbody>
        {days.map((d) => {
          const more = d.came - d.left;
          return (
            <tr key={d.key}>
              <th scope="row">{d.label}</th>
              <td>{bar(d.came, CAME_IN)}</td>
              <td>{bar(d.left, leftColour)}</td>
              <td className="eq-day-diff tabular-nums">{plain ? (more > 0 ? `+${more}` : more < 0 ? `−${-more}` : '0') : more === 0 ? 'Even' : more > 0 ? `+${more} waiting` : `${more} waiting`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
};
