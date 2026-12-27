/** The Technical Office's open work on the new dashboards (R13-15): "Needs you now" for the manager, and the days calendars. */
import React, { useState } from 'react';
import type { DayColumn, OfficeListKey } from '../../../domain/dashboardStates';
import { formatElapsed, workingDaysOfLimit } from '../../../domain/elapsedFormat';
import type { DashboardWorkRow, OfficeManagerFigures, WorkColumn } from '../../../services/dashboardStatesApiService';
import { LateBadge } from '../../quotation-flow/LateBadge';
import { NavIcon } from '../../layout/navIcons';
import { Picture, type PictureName } from '../../ui/Picture';
import { DayPage } from '../DashboardCharts';
import { LookPanel } from './LookParts';

/** The colour and the picture of each group, the same as in the design. */
export const GROUP: Record<string, { tone: string; picture: PictureName }> = {
  late: { tone: 'late', picture: 'late' },
  in_box: { tone: 'info', picture: 'box' },
  return_requests: { tone: 'returned', picture: 'back' },
  close_to_limit: { tone: 'near', picture: 'near' },
  on_hold_long: { tone: 'warn', picture: 'wait' },
  urgent: { tone: 'hot', picture: 'warn' },
};

export const NeedsYouNow: React.FC<{
  groups: OfficeManagerFigures['needs'];
  onList: (list: OfficeListKey) => void;
  onOpen: (inquiryId: string) => void;
  /** Assign or Reassign, as on Incoming. */
  onAssign: (row: DashboardWorkRow) => void;
  children?: React.ReactNode;
}> = ({ groups, onList, onOpen, onAssign, children }) => {
  // A group whose quotations are all written above has no rows of its own and is not drawn.
  const some = groups.filter((g) => g.count > 0 && g.rows.length > 0);
  const none = groups.filter((g) => g.count === 0);
  return (
    <LookPanel title="Needs you now" sub="Each quotation is written once, in its first group" testId="needs-you-now">
      {some.length === 0 && <p className="text-[15px]">Nothing needs you right now.</p>}
      <div className="space-y-5">
        {some.map((g) => {
          const look = GROUP[g.key] ?? GROUP.in_box;
          return (
            <section key={g.key} aria-label={g.label} data-testid={`needs-${g.key}`} className="eq-need" data-tone={look.tone}>
              <div className="flex flex-wrap items-center gap-x-3">
                <Picture name={look.picture} size={34} />
                <button type="button" className="eq-need-title" onClick={() => onList(g.key)}>
                  {g.label} <span className="tabular-nums">({g.count})</span>
                </button>
                <span className="text-[13px] text-muted">{g.detail}</span>
              </div>
              <ul>
                {g.rows.map((row) => (
                  <li key={row.inquiryId} className="eq-row eq-need-row dl-row-stack" data-tone={look.tone} data-testid="work-row">
                    <div className="min-w-0">
                      <button type="button" className="eq-row-no hover:underline" onClick={() => onOpen(row.inquiryId)} title={`${row.number} V${row.versionNo}: ${row.statusLabel}`}>
                        {row.number}{row.versionNo > 1 ? ` V${row.versionNo}` : ''}
                      </button>
                      <p className="truncate text-[15px] text-muted" title={row.customerName}>
                        {row.customerName}
                        {row.urgent ? ' · Urgent' : ''}
                        {g.key !== 'late' && <LateBadge late={row.late} lateDepartment="TECHNICAL_OFFICE" />}
                      </p>
                    </div>
                    <span className="truncate text-[15px] text-muted">{row.holderName ?? 'Nobody yet'}</span>
                    <span className="dl-age eq-need-age" title={workingDaysOfLimit(row.workingDays, row.dueWorkingDays)}>
                      {formatElapsed(row.ageMs)}
                      <span className="sr-only"> {workingDaysOfLimit(row.workingDays, row.dueWorkingDays)}</span>
                    </span>
                    <button type="button" className={`dl-btn eq-need-btn ${row.holderUserId ? '' : 'eq-need-soft'}`} onClick={() => onAssign(row)} aria-label={`${row.holderUserId ? 'Reassign' : 'Assign'} ${row.number}`}>
                      <NavIcon name="user" className="h-[18px] w-[18px]" /> {row.holderUserId ? 'Reassign' : 'Assign'}
                    </button>
                  </li>
                ))}
              </ul>
              {g.count > g.rows.length && (
                <button type="button" className="dl-link mt-1 text-[13px]" onClick={() => onList(g.key)}>
                  Show all {g.count}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {none.length > 0 && <p className="sr-only" data-testid="needs-nothing">Nothing in: {none.map((g) => g.label).join(', ')}.</p>}
      {children}
    </LookPanel>
  );
};

const PAGE: Record<DayColumn, '1' | '2' | '3' | 'l' | 'h'> = { day1: '1', day2: '2', day3: '3', late: 'l', on_hold: 'h' };

/** Day 1, 2 and 3 with the office, Late, On hold: a calendar page each, and the quotations of the chosen one under them.
 *  `onList` is left out where a column has no list of its own (an engineer's own work). */
export const DaysGrid: React.FC<{ columns: WorkColumn[]; onOpen: (inquiryId: string) => void; onList?: (list: DayColumn) => void }> = ({ columns, onOpen, onList }) => {
  const [picked, setPicked] = useState<DayColumn | null>(null);
  const on = picked ?? columns.find((c) => c.key === 'late' && c.count > 0)?.key ?? columns.find((c) => c.count > 0)?.key ?? 'day1';
  return (
    <div data-testid="days-grid">
      <div className="eq-rings" role="tablist" aria-label="Quotations by working day">
        {columns.map((c) => (
          <button key={c.key} type="button" role="tab" aria-selected={c.key === on} aria-label={`${c.label}: ${c.count} quotations`} onClick={() => setPicked(c.key)}>
            <DayPage day={PAGE[c.key]} top={c.label} number={c.count} label={`${c.label}: ${c.count}`} />
          </button>
        ))}
      </div>
      {columns.map((c) => (
        <section key={c.key} hidden={c.key !== on} className="mt-3 border-t border-line pt-3" aria-label={`${c.label}: ${c.count}`} data-testid={`day-${c.key}`}>
          <p className="flex items-baseline gap-2">
            {onList ? (
              <button type="button" className="text-[15px] font-semibold text-ink hover:underline" onClick={() => onList(c.key)}>
                {c.label}
              </button>
            ) : (
              <span className="text-[15px] font-semibold text-ink">{c.label}</span>
            )}
            <span className="text-[13px] text-muted">{c.count} {c.count === 1 ? 'quotation' : 'quotations'}</span>
          </p>
          <ul className="mt-2 flex flex-wrap gap-x-[18px] gap-y-1.5">
            {c.rows.map((row) => (
              <li key={row.inquiryId} className="flex items-baseline gap-2 whitespace-nowrap">
                <button type="button" className="dl-link" onClick={() => onOpen(row.inquiryId)} title={`${row.number} V${row.versionNo}: ${row.customerName}, ${row.holderName ?? 'nobody yet'}`}>
                  {row.number}
                </button>
                <span className="text-[13px] tabular-nums text-muted">{formatElapsed(row.ageMs)}</span>
              </li>
            ))}
            {c.count > c.rows.length && (
              <li>
                {onList ? (
                  <button type="button" className="dl-link" onClick={() => onList(c.key)}>Show {c.count - c.rows.length} more</button>
                ) : (
                  <span className="text-[13px] text-muted">and {c.count - c.rows.length} more</span>
                )}
              </li>
            )}
          </ul>
        </section>
      ))}
    </div>
  );
};
