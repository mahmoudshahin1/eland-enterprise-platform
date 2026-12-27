import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import type { FlowCounters, FlowListRow, SalesFlowListRow } from '../../services/quotationFlowApiService';
import { PriorityBadge, StatusText, toStatusTone } from './FlowBits';
import { TakeOwnershipButton } from './TakeOwnershipButton';
import { salesCreatedDay } from './salesPathFilters';
import { LateBadge } from './LateBadge';
import { cairoDateTime } from '../../domain/cairoDateTime';
import { RowNumber } from '../ui/Row';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { rowTone, type RowTone } from '../ui/rowTone';

/**
 * The Sales quotations list table: one row per quotation (its current version), where it is now, the counters,
 * when this version was created, and Take for an unowned quotation the reader may take (B1).
 */

const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`;
/** Last action and Created times in Cairo time, as the Created day and its filter. */
const when = (iso: string | null) => cairoDateTime(iso, '—');

/** Plain label for the last step on a row (the server sends the step's code). */
export function lastActionLabel(action: string | null): string | null {
  if (!action) return null;
  if (action === 'new_version') return 'New version';
  return (ACTION_DONE_LABEL as Record<string, string>)[action] ?? action;
}

/** "Where now" for Sales: a version never sent says so. */
export function salesWhereNow(row: Pick<FlowListRow, 'whereNow' | 'toStatus' | 'stage'>): string {
  return row.stage === 'SALES' && row.toStatus === 'NOT_SENT' ? 'With Sales · Not sent' : row.whereNow;
}

const COLUMNS = 9;

/** The colour of a row: late is the server's own answer, returned is back with Sales to change. */
const toneOf = (r: SalesFlowListRow): RowTone =>
  rowTone({
    late: r.late,
    returned: r.stage === 'SALES' && r.toStatus === 'RETURNED_TO_SALES',
    stopped: r.toStatus === 'REJECTED',
    waiting: r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'ON_HOLD',
    urgent: r.priority === 'URGENT',
    done: r.stage === 'SALES' && r.toStatus === 'RELEASED',
    active: r.stage !== 'SALES' && r.stage !== 'CLOSED',
  });
/** Two facts of one row in one cell: the second one quieter, under the first. */
const Under: React.FC<{ children: React.ReactNode }> = ({ children }) => <span className="block text-[13px] font-normal text-muted">{children}</span>;

/** The owner's initials in the round mark beside the name. */
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

const TO_NOTE = { ON_TIME: 'On time', LATE: 'Late', DONE: 'Done on time', DONE_LATE: 'Done late', PAUSED: 'Paused', NOT_STARTED: 'Not started' } as const;

/** The Technical Office counter as in the list design: a bar of the days used, the days, and the state under them. */
const OfficeDays: React.FC<{ counters: FlowCounters }> = ({ counters }) => {
  const used = counters.technicalOfficeWorkingDays;
  const due = counters.technicalOfficeDueDays;
  const late = counters.technicalOfficeTone === 'LATE' || counters.technicalOfficeTone === 'DONE_LATE';
  return (
    <span title="Technical Office working days. Hold and time with Sales are not counted.">
      <span className="flex items-center gap-2.5 max-sm:justify-end">
        {used > 0 && due > 0 && (
          <span className="h-[7px] w-14 shrink-0 overflow-hidden rounded-full bg-brand-50" aria-hidden>
            <span className={`block h-full rounded-full ${late ? 'bg-late' : 'bg-brand-500'}`} style={{ width: `${Math.min(100, (used / due) * 100)}%` }} />
          </span>
        )}
        <span data-nowrap className={`whitespace-nowrap font-semibold tabular-nums ${late ? 'text-late' : ''}`}>
          {Number.isInteger(used) ? used : used.toFixed(1)} d / {due}
        </span>
      </span>
      <Under>{TO_NOTE[counters.technicalOfficeTone]}</Under>
    </span>
  );
};

/** Take on a row (B1): the reader's session and what happens after a take. */
export interface SalesPathTake {
  token: string;
  onTaken: (label: string) => void;
  onFailed: (message: string) => void;
}

/**
 * The paged list table: one row per quotation (its current version). The arrow opens the earlier
 * versions under it, newest first. The row's colour says where it stands (late, returned, urgent...).
 */
export const SalesPathTable: React.FC<{
  rows: SalesFlowListRow[];
  selectedId: string | null;
  onSelect: (inquiryId: string) => void;
  /** Rows whose versions start open (by inquiry id). */
  defaultExpanded?: string[];
  /** Take on unowned rows the server marked as takeable for the reader. */
  take?: SalesPathTake;
  /** The pager, inside the table's card under the rows. */
  footer?: React.ReactNode;
}> = ({ rows, selectedId, onSelect, defaultExpanded, take, footer }) => {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(defaultExpanded ?? []));
  const toggle = (inquiryId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(inquiryId)) next.delete(inquiryId);
      else next.add(inquiryId);
      return next;
    });
  const rowKeys = (id: string) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
    }
  };
  return (
    <div className={footer ? 'eq-panel' : undefined} data-testid="sales-path-table">
      <Table raised minWidth={960} className="eq-stack-phone !border-0 !shadow-none max-sm:!px-2 max-sm:[&_table]:!block max-sm:[&_table]:!min-w-0 max-sm:[&_td]:!px-1 max-[1599px]:[&_td]:!px-2 max-[1599px]:[&_th]:!px-2 max-[1599px]:[&_td]:text-[13px] max-[1599px]:[&_td]:!whitespace-normal max-[1599px]:[&_td_*:not([data-nowrap])]:!whitespace-normal">
        <THead>
          <tr>
            <Th>Quotation · Created</Th>
            <Th>Customer · Project</Th>
            <Th>Owner · Region</Th>
            <Th>Priority</Th>
            <Th>Where now</Th>
            <Th>Department now</Th>
            <Th>Technical Office</Th>
            <Th numeric>Total</Th>
            <Th>Last action</Th>
          </tr>
        </THead>
        <TBody>
          {rows.map((r) => {
            const selected = r.inquiryId === selectedId;
            const older = (r.versions ?? []).filter((v) => v.id !== r.inquiryId);
            const open = expanded.has(r.inquiryId);
            const action = lastActionLabel(r.lastAction);
            return (
              <React.Fragment key={r.inquiryId}>
                <Tr
                  tone={toneOf(r)}
                  data-urgent={r.priority === 'URGENT' ? 'true' : undefined}
                  aria-selected={selected}
                  tabIndex={0}
                  onClick={() => onSelect(r.inquiryId)}
                  onKeyDown={rowKeys(r.inquiryId)}
                  className={`cursor-pointer ${selected ? '[&>td]:!bg-tint' : ''}`}
                  data-late={r.late ? 'true' : undefined}
                >
                  <Td data-label="Quotation">
                    <span className="flex items-start gap-2 max-sm:justify-end">
                      <span className="min-w-0">
                        <RowNumber className="!text-ink">
                          {r.inquiryNumber} V{r.versionNo}
                        </RowNumber>
                        {r.isUpdate && <span className="ml-1.5 text-[12px] text-brand-500">update</span>}
                        <Under>
                          Created <span className="tabular-nums" data-testid="sales-path-created">{salesCreatedDay(r.versionCreatedAt)}</span>
                        </Under>
                      </span>
                      {older.length > 0 && (
                        <button
                          type="button"
                          className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-btn border border-line-strong bg-white text-brand-500 hover:bg-tint"
                          aria-expanded={open}
                          aria-label={`${open ? 'Hide' : 'Show'} versions of ${r.inquiryNumber}`}
                          title={`${older.length + 1} versions`}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle(r.inquiryId);
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                        </button>
                      )}
                    </span>
                  </Td>
                  <Td data-label="Customer · Project" className="min-w-[170px] break-words">
                    <b className="font-semibold">{r.customerName ?? '—'}</b>
                    <Under>{r.projectName ?? '—'}</Under>
                  </Td>
                  <Td data-label="Owner · Region" className="whitespace-nowrap">
                    <span className="flex items-center gap-2.5 max-sm:justify-end">
                    {r.salesOwnerName && !(r.canTakeOwnership && take) && (
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>{initials(r.salesOwnerName)}</span>
                    )}
                    <span>
                    <span data-testid="sales-path-owner" data-nowrap className="whitespace-nowrap">
                      {r.canTakeOwnership && take ? (
                        <TakeOwnershipButton
                          compact
                          token={take.token}
                          inquiryId={r.inquiryId}
                          label={`${r.inquiryNumber} V${r.versionNo}`}
                          onTaken={() => take.onTaken(`${r.inquiryNumber} V${r.versionNo}`)}
                          onFailed={take.onFailed}
                        />
                      ) : (
                        r.salesOwnerName ?? '—'
                      )}
                    </span>
                    <Under>{r.marketRegionLabel ?? <span className="text-accent-700">Not set</span>}</Under>
                    </span>
                    </span>
                  </Td>
                  <Td data-label="Priority">{r.priority === 'URGENT' ? <PriorityBadge priority={r.priority} /> : 'Normal'}</Td>
                  <Td data-label="Where now"><StatusText label={salesWhereNow(r)} tone={toStatusTone(r.toStatus)} /><LateBadge late={r.late} lateDepartment={r.lateDepartment} /></Td>
                  <Td data-label="Department now" className="whitespace-nowrap tabular-nums">
                    {r.departmentNow?.label ? (
                      <>
                        <span>{r.departmentNow.label}</span>{' '}
                        <span data-nowrap className="whitespace-nowrap">{fmtDays(r.departmentNow.workingDays)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </Td>
                  <Td data-label="Technical Office" className="whitespace-nowrap"><OfficeDays counters={r.counters} /></Td>
                  <Td data-label="Total" numeric>{fmtDays(r.counters.totalWorkingDays)}</Td>
                  <Td data-label="Last action" className="whitespace-nowrap">
                    {action ?? 'Created'}
                    <Under>{when(r.lastActionAt ?? r.versionCreatedAt ?? null)}</Under>
                  </Td>
                </Tr>
                {open &&
                  older.map((v) => (
                    <Tr
                      key={v.id}
                      data-testid="sales-path-version-row"
                      aria-selected={v.id === selectedId}
                      tabIndex={0}
                      onClick={() => onSelect(v.id)}
                      onKeyDown={rowKeys(v.id)}
                      className={`cursor-pointer ${v.id === selectedId ? '[&>td]:!bg-tint' : 'hover:[&>td]:bg-tint'}`}
                    >
                      <Td className="whitespace-nowrap !pl-9">
                        <span className="font-semibold text-brand-500">V{v.versionNo}</span>
                      </Td>
                      <Td colSpan={3} className="text-[13px]">Created {when(v.createdAt)}</Td>
                      <Td colSpan={COLUMNS - 4} className="text-[13px]">{v.whereNow}</Td>
                    </Tr>
                  ))}
              </React.Fragment>
            );
          })}
        </TBody>
      </Table>
      {footer}
    </div>
  );
};

