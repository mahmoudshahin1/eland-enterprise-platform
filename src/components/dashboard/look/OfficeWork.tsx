/** The Technical Office's open work on the new dashboards (R13-15): "Needs you now" for the manager, and the days grid. */
import React from 'react';
import { UserPlus } from 'lucide-react';
import type { DayColumn, OfficeListKey } from '../../../domain/dashboardStates';
import { formatElapsed } from '../../../domain/elapsedFormat';
import type { DashboardWorkRow, OfficeManagerFigures, WorkColumn } from '../../../services/dashboardStatesApiService';
import { LookPanel, WorkRowLine } from './LookParts';

export const NeedsYouNow: React.FC<{
  groups: OfficeManagerFigures['needs'];
  onList: (list: OfficeListKey) => void;
  onOpen: (inquiryId: string) => void;
  /** Assign or Reassign, as on Incoming. */
  onAssign: (row: DashboardWorkRow) => void;
}> = ({ groups, onList, onOpen, onAssign }) => {
  const some = groups.filter((g) => g.count > 0);
  const none = groups.filter((g) => g.count === 0);
  return (
    <LookPanel title="Needs you now" hint="Each quotation is written once, in its first group" testId="needs-you-now">
      {some.length === 0 && <p className="text-[13px]">Nothing needs you right now.</p>}
      <div className="space-y-4">
        {some.map((g) => (
          <section key={g.key} aria-label={g.label} data-testid={`needs-${g.key}`}>
            <div className="flex flex-wrap items-baseline gap-2">
              <button type="button" className="dl-link text-[14px]" onClick={() => onList(g.key)}>
                {g.label} <span className="tabular-nums">({g.count})</span>
              </button>
              <span className="dl-quiet">{g.detail}</span>
            </div>
            <ul className="mt-1">
              {g.rows.map((row) => (
                <WorkRowLine key={row.inquiryId} row={row} onOpen={onOpen}>
                  <button type="button" className="dl-btn" onClick={() => onAssign(row)} aria-label={`${row.holderUserId ? 'Reassign' : 'Assign'} ${row.number}`}>
                    <UserPlus className="h-3.5 w-3.5" aria-hidden /> {row.holderUserId ? 'Reassign' : 'Assign'}
                  </button>
                </WorkRowLine>
              ))}
            </ul>
            {g.count > g.rows.length && (
              <button type="button" className="dl-link mt-1 text-[12px]" onClick={() => onList(g.key)}>
                Show all {g.count}
              </button>
            )}
          </section>
        ))}
      </div>
      {none.length > 0 && <p className="dl-quiet mt-3" data-testid="needs-nothing">Nothing in: {none.map((g) => g.label).join(', ')}.</p>}
    </LookPanel>
  );
};

/** Day 1, 2 and 3 with the office, Late, On hold. `onList` is left out where a column has no list of its own (an engineer's own work). */
export const DaysGrid: React.FC<{ columns: WorkColumn[]; onOpen: (inquiryId: string) => void; onList?: (list: DayColumn) => void }> = ({ columns, onOpen, onList }) => (
  <div className="grid grid-cols-2 gap-2 md:grid-cols-5" data-testid="days-grid">
    {columns.map((c) => (
      <section key={c.key} className={`dl-day ${c.key === 'late' ? 'dl-late' : ''}`} aria-label={`${c.label}: ${c.count}`} data-testid={`day-${c.key}`}>
        {onList ? (
          <button type="button" className="dl-link text-[13px]" onClick={() => onList(c.key)}>
            {c.label} <span className="tabular-nums">({c.count})</span>
          </button>
        ) : (
          <p className="text-[13px] font-semibold">
            {c.label} <span className="tabular-nums">({c.count})</span>
          </p>
        )}
        <ul className="mt-1 space-y-1 text-[12px]">
          {c.rows.map((row) => (
            <li key={row.inquiryId}>
              <button type="button" className="dl-link block whitespace-nowrap" onClick={() => onOpen(row.inquiryId)} title={`${row.number} V${row.versionNo}: ${row.customerName}, ${row.holderName ?? 'nobody yet'}`}>
                {row.number}
              </button>
              <span className="dl-quiet block tabular-nums">{formatElapsed(row.ageMs)}</span>
            </li>
          ))}
          {c.count > c.rows.length && <li className="dl-quiet">and {c.count - c.rows.length} more</li>}
        </ul>
      </section>
    ))}
  </div>
);
