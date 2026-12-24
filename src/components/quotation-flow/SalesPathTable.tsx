import React, { useState } from 'react';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import type { FlowListRow, SalesFlowListRow } from '../../services/quotationFlowApiService';
import { PriorityBadge, StatusText, TechnicalOfficeCounter, toStatusTone } from './FlowBits';
import { TakeOwnershipButton } from './TakeOwnershipButton';
import { salesCreatedDay } from './salesPathFilters';
import { LateBadge, lateRowClass } from './LateBadge';
import { cairoDateTime } from '../../domain/cairoDateTime';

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

const COLUMNS = 12;

/** Take on a row (B1): the reader's session and what happens after a take. */
export interface SalesPathTake {
  token: string;
  onTaken: (label: string) => void;
  onFailed: (message: string) => void;
}

/**
 * The paged list table: one row per quotation (its current version). The arrow opens the earlier
 * versions under it, newest first. Urgent rows carry an orange edge and tint.
 */
export const SalesPathTable: React.FC<{
  rows: SalesFlowListRow[];
  selectedId: string | null;
  onSelect: (inquiryId: string) => void;
  /** Rows whose versions start open (by inquiry id). */
  defaultExpanded?: string[];
  /** Take on unowned rows the server marked as takeable for the reader. */
  take?: SalesPathTake;
}> = ({ rows, selectedId, onSelect, defaultExpanded, take }) => {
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
    <div className="overflow-x-auto">
      <table className="eq-table w-full text-[13px]" data-testid="sales-path-table">
        <thead>
          <tr>
            <th className="text-left">Quotation</th>
            <th className="text-left">Customer</th>
            <th className="text-left">Project</th>
            <th className="text-left">Created</th>
            <th className="text-left">Owner</th>
            <th className="text-left">Region</th>
            <th className="text-left">Priority</th>
            <th className="text-left">Where now</th>
            <th className="text-left">Department now</th>
            <th className="text-left">Technical Office</th>
            <th className="text-right">Total</th>
            <th className="text-left">Last action</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const urgent = r.priority === 'URGENT';
            const selected = r.inquiryId === selectedId;
            const older = (r.versions ?? []).filter((v) => v.id !== r.inquiryId);
            const open = expanded.has(r.inquiryId);
            const action = lastActionLabel(r.lastAction);
            return (
              <React.Fragment key={r.inquiryId}>
                <tr
                  data-urgent={urgent ? 'true' : undefined}
                  aria-selected={selected}
                  tabIndex={0}
                  onClick={() => onSelect(r.inquiryId)}
                  onKeyDown={rowKeys(r.inquiryId)}
                  className={`cursor-pointer ${selected ? 'bg-[#e6eef7]' : urgent ? 'bg-[#fdf0ed] hover:bg-[#fbe3dd]' : `${lateRowClass(r)} hover:bg-[#f2f6fb]`}`}
                  data-late={r.late ? 'true' : undefined}
                  style={urgent ? { boxShadow: 'inset 4px 0 0 #f05335' } : undefined}
                >
                  <td className="whitespace-nowrap font-semibold text-[#002f60]">
                    {older.length > 0 ? (
                      <button
                        type="button"
                        className="mr-1 inline-flex h-5 w-5 items-center justify-center border border-[#ccdcec] bg-white text-[11px] text-[#0050a2] hover:border-[#0050a2]"
                        aria-expanded={open}
                        aria-label={`${open ? 'Hide' : 'Show'} versions of ${r.inquiryNumber}`}
                        title={`${older.length + 1} versions`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(r.inquiryId);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {open ? '▾' : '▸'}
                      </button>
                    ) : (
                      <span className="mr-1 inline-block w-5" aria-hidden />
                    )}
                    {r.inquiryNumber} <span className="font-normal text-slate-500">V{r.versionNo}</span>
                    {r.isUpdate && <span className="ml-1 text-[11px] font-normal text-[#0050a2]">update</span>}
                  </td>
                  <td>{r.customerName ?? '—'}</td>
                  <td>{r.projectName ?? '—'}</td>
                  <td className="whitespace-nowrap tabular-nums" data-testid="sales-path-created">{salesCreatedDay(r.versionCreatedAt)}</td>
                  <td className="whitespace-nowrap" data-testid="sales-path-owner">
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
                  </td>
                  <td className="whitespace-nowrap">{r.marketRegionLabel ?? <span className="text-[#f05335]">Not set</span>}</td>
                  <td><PriorityBadge priority={r.priority} /></td>
                  <td><StatusText label={salesWhereNow(r)} tone={toStatusTone(r.toStatus)} /><LateBadge late={r.late} lateDepartment={r.lateDepartment} /></td>
                  <td className="whitespace-nowrap tabular-nums">
                    {r.departmentNow?.label ? (
                      <>
                        <span className="text-slate-600">{r.departmentNow.label}</span>{' '}
                        <span className="font-semibold text-[#002f60]">{fmtDays(r.departmentNow.workingDays)}</span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td><TechnicalOfficeCounter counters={r.counters} compact /></td>
                  <td className="text-right tabular-nums">{fmtDays(r.counters.totalWorkingDays)}</td>
                  <td className="whitespace-nowrap text-slate-600">
                    <span className="block text-[12px] text-slate-700">{action ?? 'Created'}</span>
                    <span className="text-[12px]">{when(r.lastActionAt ?? r.versionCreatedAt ?? null)}</span>
                  </td>
                </tr>
                {open &&
                  older.map((v) => (
                    <tr
                      key={v.id}
                      data-testid="sales-path-version-row"
                      aria-selected={v.id === selectedId}
                      tabIndex={0}
                      onClick={() => onSelect(v.id)}
                      onKeyDown={rowKeys(v.id)}
                      className={`cursor-pointer text-slate-600 ${v.id === selectedId ? 'bg-[#e6eef7]' : 'bg-[#f7f9fc] hover:bg-[#f2f6fb]'}`}
                    >
                      <td className="whitespace-nowrap pl-8">
                        <span className="border-l-2 border-[#ccdcec] pl-2">V{v.versionNo}</span>
                      </td>
                      <td colSpan={6} className="text-[12px]">Created {when(v.createdAt)}</td>
                      <td colSpan={COLUMNS - 7} className="text-[12px]">{v.whereNow}</td>
                    </tr>
                  ))}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

