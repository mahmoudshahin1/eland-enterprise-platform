import React from 'react';
import { Badge } from '../ui/Badge';
import type { CounterTone, FlowCounters, QuotationPriority } from '../../services/quotationFlowApiService';
import { formatWorkingDays } from '../../utils/plainCounts';

/** Urgent stands out in the brand orange; Normal stays quiet. */
export const PriorityBadge: React.FC<{ priority: QuotationPriority }> = ({ priority }) =>
  priority === 'URGENT' ? (
    <span className="inline-flex items-center border border-[#f05335] bg-[#f05335] px-2 py-0.5 text-[11px] font-bold uppercase text-white">Urgent</span>
  ) : (
    <span className="inline-flex items-center border border-[#ccdcec] px-2 py-0.5 text-[11px] text-slate-600">Normal</span>
  );

const TONE_CLASS: Record<CounterTone, string> = {
  ON_TIME: 'border-[#0050a2] text-[#0050a2] bg-white',
  LATE: 'border-red-600 bg-red-600 text-white',
  DONE: 'border-green-600 bg-green-600 text-white',
  DONE_LATE: 'border-red-600 bg-white text-red-700',
  PAUSED: 'border-slate-400 bg-slate-100 text-slate-700',
  NOT_STARTED: 'border-[#ccdcec] bg-white text-slate-500',
};

const TONE_LABEL: Record<CounterTone, string> = {
  ON_TIME: 'On time',
  LATE: 'Late',
  DONE: 'Done on time',
  DONE_LATE: 'Done late',
  PAUSED: 'Paused',
  NOT_STARTED: 'Not started',
};

const days = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`;

/** The Technical Office round counter: 3 working days, red when late, green when done. */
export const TechnicalOfficeCounter: React.FC<{ counters: FlowCounters; compact?: boolean }> = ({ counters, compact }) => (
  <span
    className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[12px] font-semibold tabular-nums ${TONE_CLASS[counters.technicalOfficeTone]}`}
    title={`Technical Office: ${formatWorkingDays(counters.technicalOfficeWorkingDays)} of ${counters.technicalOfficeDueDays} working days (${TONE_LABEL[counters.technicalOfficeTone]}). Hold and time with Sales are not counted.`}
  >
    {days(counters.technicalOfficeWorkingDays)} / {counters.technicalOfficeDueDays}
    {!compact && <span className="font-normal">· {TONE_LABEL[counters.technicalOfficeTone]}</span>}
  </span>
);

/** The big counter (since the first version) and one small counter per department. */
export const FlowCountersPanel: React.FC<{ counters: FlowCounters }> = ({ counters }) => (
  <div className="flex flex-wrap items-stretch gap-2" data-testid="flow-counters">
    <div className="border border-[#0050a2] bg-[#0050a2] px-3 py-2 text-white">
      <div className="text-[11px] uppercase opacity-80">Since created</div>
      <div className="text-xl font-bold tabular-nums">{days(counters.totalWorkingDays)}</div>
    </div>
    <div className="border border-[#ccdcec] bg-white px-3 py-2">
      <div className="text-[11px] uppercase text-slate-500">Technical Office round</div>
      <TechnicalOfficeCounter counters={counters} />
    </div>
    {(['SALES', 'TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING'] as const).map((d) => (
      <div key={d} className="border border-[#ccdcec] bg-white px-3 py-2">
        <div className="text-[11px] uppercase text-slate-500">{d === 'TECHNICAL_OFFICE' ? 'Technical Office' : d.charAt(0) + d.slice(1).toLowerCase()}</div>
        <div className="font-semibold tabular-nums text-[#002f60]">{days(counters.departmentWorkingDays[d])}</div>
      </div>
    ))}
    {counters.holdWorkingDays > 0 && (
      <div className="border border-[#ccdcec] bg-slate-50 px-3 py-2">
        <div className="text-[11px] uppercase text-slate-500">On hold</div>
        <div className="font-semibold tabular-nums text-slate-700">{days(counters.holdWorkingDays)}</div>
      </div>
    )}
  </div>
);

export const StatusText: React.FC<{ label: string; tone?: 'neutral' | 'info' | 'warning' | 'success' | 'error' | 'brand' | 'copper' }> = ({ label, tone = 'brand' }) => (
  <Badge tone={tone}>{label}</Badge>
);

/** Grey in the box, blue in progress, yellow on hold, orange returned to Sales, green released, red rejected. */
export const toStatusTone = (toStatus: string): 'neutral' | 'info' | 'warning' | 'success' | 'error' | 'brand' | 'copper' => {
  if (toStatus === 'RELEASED') return 'success';
  if (toStatus === 'REJECTED') return 'error';
  if (toStatus === 'RETURNED_TO_SALES') return 'copper';
  if (toStatus === 'ON_HOLD') return 'warning';
  if (toStatus === 'IN_PROGRESS') return 'info';
  if (toStatus === 'IN_BOX' || toStatus === 'NOT_SENT') return 'neutral';
  return 'brand';
};

/** Dot colour per Technical Office status (the label beside it carries the meaning, not the colour alone). */
export const STATUS_DOT_COLOR: Record<string, string> = {
  NOT_SENT: '#cbd5e1',
  IN_BOX: '#94a3b8',
  IN_PROGRESS: '#0050a2',
  ON_HOLD: '#eab308',
  AT_PROCUREMENT: '#7c3aed',
  RETURNED_TO_SALES: '#f97316',
  RELEASED: '#16a34a',
  REJECTED: '#dc2626',
};

export const StatusDot: React.FC<{ toStatus: string; label: string }> = ({ toStatus, label }) => (
  <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12px] text-slate-800" data-status={toStatus}>
    <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_DOT_COLOR[toStatus] ?? '#94a3b8' }} aria-hidden />
    {label}
  </span>
);

/** Simple pager for the server-side paged lists. */
/**
 * Previous / Next under a list. `maxPage` is the deepest page the server serves (the Assign screen
 * stops at a fixed depth): the pager stops there and asks to narrow the filter for the rest.
 */
export const Pager: React.FC<{ page: number; pageSize: number; total: number; onPage: (p: number) => void; maxPage?: number }> = ({ page, pageSize, total, onPage, maxPage }) => {
  const all = Math.max(1, Math.ceil(total / pageSize));
  const pages = maxPage ? Math.min(all, maxPage) : all;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-[#ccdcec] px-3 py-2 text-[13px] text-slate-600">
      <span className="tabular-nums">
        {total === 0 ? 'No quotations' : `${(page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total}`}
        {pages < all && <span className="ml-2 text-[12px] text-[#8a5a00]" data-testid="pager-narrow">Showing the first {pages} pages: narrow the filter to see the rest.</span>}
      </span>
      <div className="flex gap-2">
        <button type="button" className="eq-btn2" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span className="self-center tabular-nums">Page {page} of {pages}</span>
        <button type="button" className="eq-btn2" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
};
