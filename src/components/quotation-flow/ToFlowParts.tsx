import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Hand, Paperclip, Search } from 'lucide-react';
import { TO_STATUS_LABEL, type FlowToStatus } from '../../domain/quotationFlow';
import {
  ACTION_LABEL,
  MARKET_REGIONS,
  flowErrorMessage,
  type FlowAction,
  type FlowListRow,
  type FlowPage,
  type MarketRegion,
  type QuotationPriority,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { Pager, PriorityBadge, StatusDot, StatusText, TechnicalOfficeCounter, toStatusTone } from './FlowBits';
import { EMPTY_FILTER, donutArcs, filterIsSet, shortDate, workingDays, type DonutSegment, type FlowFilterValue } from './ToFlowModel';
import { costingSourceLabel, departmentDaysHere } from './DeptBoxModel';

/** Loads one server page of a quotation list; reloads when `deps` change and goes back to page 1. */
export function useFlowPage(load: (page: number) => Promise<FlowPage>, deps: unknown[]) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<FlowPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ticket = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  const fetchPage = useCallback(async (p: number) => {
    const mine = ++ticket.current;
    setLoading(true);
    setError(null);
    try {
      const next = await loadRef.current(p);
      if (mine === ticket.current) setData(next);
    } catch (e) {
      if (mine === ticket.current) setError(flowErrorMessage(e, 'The list could not be loaded.'));
    } finally {
      if (mine === ticket.current) setLoading(false);
    }
  }, []);

  // A filter change starts again at page 1.
  useEffect(() => {
    setPage(1);
    void fetchPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  const goTo = useCallback(
    (p: number) => {
      setPage(p);
      void fetchPage(p);
    },
    [fetchPage]
  );
  const reload = useCallback(() => fetchPage(page), [fetchPage, page]);

  return { page, data, loading, error, goTo, reload };
}

/**
 * Runs `tick` every `ms` while the browser tab is visible. A hidden tab skips the ticks; when it
 * shows again after a missed tick, `tick` runs at once so the screen is never older than `ms`.
 */
export function useVisibleInterval(tick: () => void, ms: number, enabled = true) {
  const tickRef = useRef(tick);
  tickRef.current = tick;
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let last = Date.now();
    const visible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
    const run = () => {
      last = Date.now();
      tickRef.current();
    };
    const timer = window.setInterval(() => {
      if (visible()) run();
    }, ms);
    const onVisibility = () => {
      if (visible() && Date.now() - last >= ms) run();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [ms, enabled]);
}

/** Region, priority and search for a quotation list. Search runs on Enter or the Search button. */
export const ToFlowFilters: React.FC<{
  value: FlowFilterValue;
  onChange: (next: FlowFilterValue) => void;
  showPriority?: boolean;
  trailing?: React.ReactNode;
  /** The Technical Office box filters: status, people, dates, attachments and late only. */
  extended?: { statuses: string[]; options: TechnicalOfficeFilterOptions | null };
}> = ({ value, onChange, showPriority = true, trailing, extended }) => {
  const [text, setText] = useState({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' });
  useEffect(() => setText({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' }), [value.search, value.customer, value.refNo]);
  const select = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px] text-slate-800';
  const input = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px] text-slate-800';
  const label = 'text-[12px] text-[#3373b5]';
  const set = (patch: Partial<FlowFilterValue>) => onChange({ ...value, ...patch });
  const statusValue = value.status && extended?.statuses.includes(value.status) ? value.status : '';
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        set({ search: text.search.trim(), customer: text.customer.trim(), refNo: text.refNo.trim() });
      }}
    >
      <label className={label}>
        <span className="mb-0.5 block">Region</span>
        <select className={select} value={value.region} onChange={(e) => set({ region: e.target.value as MarketRegion | '' })}>
          <option value="">All regions</option>
          {MARKET_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </label>
      {showPriority && (
        <label className={label}>
          <span className="mb-0.5 block">Priority</span>
          <select className={select} value={value.priority} onChange={(e) => set({ priority: e.target.value as QuotationPriority | '' })}>
            <option value="">All</option>
            <option value="URGENT">Urgent</option>
            <option value="NORMAL">Normal</option>
          </select>
        </label>
      )}
      {extended && extended.statuses.length > 0 && (
        <label className={label}>
          <span className="mb-0.5 block">Status</span>
          <select className={select} value={statusValue} onChange={(e) => set({ status: e.target.value })}>
            <option value="">All</option>
            {extended.statuses.map((st) => (
              <option key={st} value={st}>{TO_STATUS_LABEL[st as FlowToStatus] ?? st}</option>
            ))}
          </select>
        </label>
      )}
      {extended && (
        <>
          <label className={label}>
            <span className="mb-0.5 block">Sales agent</span>
            <select className={`${select} max-w-[11rem]`} value={value.salesUserId || ''} onChange={(e) => set({ salesUserId: e.target.value })}>
              <option value="">All</option>
              {(extended.options?.salesAgents || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            <span className="mb-0.5 block">Engineer</span>
            <select className={`${select} max-w-[11rem]`} value={value.engineerId || ''} onChange={(e) => set({ engineerId: e.target.value })}>
              <option value="">All</option>
              <option value="none">Nobody (in the box)</option>
              {(extended.options?.engineers || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            <span className="mb-0.5 block">Customer</span>
            <input className={`${input} w-40`} value={text.customer} onChange={(e) => setText({ ...text, customer: e.target.value })} />
          </label>
          <label className={label}>
            <span className="mb-0.5 block">Ref No</span>
            <input className={`${input} w-32`} value={text.refNo} onChange={(e) => setText({ ...text, refNo: e.target.value })} />
          </label>
          <label className={label}>
            <span className="mb-0.5 block">From</span>
            <input type="date" className={input} value={value.dateFrom || ''} max={value.dateTo || undefined} onChange={(e) => set({ dateFrom: e.target.value })} />
          </label>
          <label className={label}>
            <span className="mb-0.5 block">To</span>
            <input type="date" className={input} value={value.dateTo || ''} min={value.dateFrom || undefined} onChange={(e) => set({ dateTo: e.target.value })} />
          </label>
        </>
      )}
      <label className={label}>
        <span className="mb-0.5 block">Search</span>
        <input
          type="search"
          className={`${input} w-56`}
          placeholder="Number, customer, project, reference"
          value={text.search}
          onChange={(e) => setText({ ...text, search: e.target.value })}
        />
      </label>
      {extended && (
        <div className="flex flex-col gap-1 pb-0.5 text-[13px] text-slate-800">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={Boolean(value.hasAttachments)} onChange={(e) => set({ hasAttachments: e.target.checked })} /> Has attachments
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={Boolean(value.lateOnly)} onChange={(e) => set({ lateOnly: e.target.checked })} /> Late only
          </label>
        </div>
      )}
      <button type="submit" className="eq-btn2">
        <Search className="h-3.5 w-3.5" aria-hidden /> Search
      </button>
      {filterIsSet(value) && (
        <button
          type="button"
          className="eq-btn2"
          onClick={() => {
            setText({ search: '', customer: '', refNo: '' });
            onChange(EMPTY_FILTER);
          }}
        >
          Clear
        </button>
      )}
      {trailing ? <div className="ml-auto flex items-end gap-2">{trailing}</div> : null}
    </form>
  );
};

export type ToFlowColumn =
  | 'quotation'
  | 'customer'
  | 'region'
  | 'priority'
  | 'where'
  | 'holder'
  | 'sales'
  | 'counter'
  | 'arrived'
  | 'released'
  | 'lastAction'
  | 'lastComment'
  | 'from'
  | 'deptDays'
  | 'take'
  | 'trxDate'
  | 'engineer'
  | 'status'
  | 'days'
  | 'statusDate'
  | 'files';

const COLUMN_HEAD: Record<ToFlowColumn, string> = {
  quotation: 'Quotation',
  customer: 'Customer / project',
  region: 'Region',
  priority: 'Priority',
  where: 'Where now',
  holder: 'Engineer',
  sales: 'Sales',
  counter: 'Technical Office days',
  arrived: 'Arrived',
  released: 'Released',
  lastAction: 'Last step',
  lastComment: 'Last comment',
  from: 'From',
  deptDays: 'Days here',
  take: 'Take',
  trxDate: 'Trx date',
  engineer: 'Engineer',
  status: 'Status',
  days: 'TO days / total',
  statusDate: 'Status updated',
  files: 'Files',
};

export interface ToTakeColumn {
  canTake: (row: FlowListRow) => boolean;
  onTake: (row: FlowListRow) => void;
  takingId: string | null;
}

function takeCell(row: FlowListRow, take: ToTakeColumn | undefined): React.ReactNode {
  if (!take) return null;
  const allowed = take.canTake(row);
  const held = row.holderUserId ? `Held by ${row.holderName || 'someone'}` : null;
  const busy = take.takingId === row.inquiryId;
  return (
    <span data-row-click="ignore">
      <button
        type="button"
        className="eq-btn2 whitespace-nowrap"
        disabled={!allowed || take.takingId !== null}
        title={allowed ? `Take ${row.inquiryNumber} V${row.versionNo}` : held ?? 'Only a quotation waiting in the box can be taken'}
        aria-label={`Take ${row.inquiryNumber} V${row.versionNo}`}
        onClick={() => take.onTake(row)}
      >
        <Hand className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Taking…' : 'Take'}
      </button>
    </span>
  );
}

function cell(row: FlowListRow, column: ToFlowColumn): React.ReactNode {
  switch (column) {
    case 'quotation':
      return (
        <span className="whitespace-nowrap">
          <span className="font-semibold text-[#002f60]">{row.inquiryNumber}</span>
          <span className="ml-1 text-slate-500">V{row.versionNo}</span>
          {row.isUpdate && <span className="ml-1 border border-[#ccdcec] px-1 text-[10px] uppercase text-[#3373b5]">Update</span>}
          <span className="block text-[11px] text-slate-500">{row.lineCount} {row.lineCount === 1 ? 'line' : 'lines'}</span>
        </span>
      );
    case 'customer':
      return (
        <span>
          <span className="block">{row.customerName || '—'}</span>
          {(row.projectName || row.customerReference) && (
            <span className="block text-[11px] text-slate-500">{[row.projectName, row.customerReference].filter(Boolean).join(' · ')}</span>
          )}
        </span>
      );
    case 'region':
      return row.marketRegionLabel || '—';
    case 'priority':
      return <PriorityBadge priority={row.priority} />;
    case 'where':
      return <StatusText label={row.whereNow} tone={toStatusTone(row.toStatus)} />;
    case 'holder':
      return row.holderName || '—';
    case 'sales':
      return row.salesUserName || '—';
    case 'counter':
      return <TechnicalOfficeCounter counters={row.counters} compact />;
    case 'arrived':
      return <span className="whitespace-nowrap">{shortDate(row.stageEnteredAt)}</span>;
    case 'released':
      return <span className="whitespace-nowrap">{shortDate(row.releasedAt)}</span>;
    case 'lastAction':
      return <span className="whitespace-nowrap">{shortDate(row.lastActionAt)}</span>;
    case 'lastComment':
      return row.lastComment ? <span className="line-clamp-2 max-w-[22rem] text-[12px] text-slate-700">{row.lastComment}</span> : '—';
    case 'from':
      return <span className="whitespace-nowrap">{costingSourceLabel(row.stage)}</span>;
    case 'deptDays': {
      const d = departmentDaysHere(row.stageEnteredAt);
      return (
        <span className="whitespace-nowrap tabular-nums" title="Working days since it reached this department">
          {d === null ? '—' : `${Number.isInteger(d) ? d : d.toFixed(1)} d`}
        </span>
      );
    }
    case 'take':
      return null;
    case 'trxDate':
      return <span className="whitespace-nowrap">{shortDate(row.trxDate ?? null)}</span>;
    case 'engineer':
      return row.engineerName ? (
        <span className="whitespace-nowrap">{row.engineerName}</span>
      ) : (
        <span className="whitespace-nowrap text-slate-500">{row.toStatus === 'IN_BOX' ? 'In the box' : '—'}</span>
      );
    case 'status':
      return <StatusDot toStatus={row.toStatus} label={row.toStatusLabel} />;
    case 'days':
      return (
        <span className="inline-flex flex-col items-start gap-0.5">
          <TechnicalOfficeCounter counters={row.counters} compact />
          <span className="text-[11px] tabular-nums text-slate-600" title="Working days since the first version was made">
            Total {workingDays(row.counters.totalWorkingDays)}
          </span>
        </span>
      );
    case 'statusDate':
      return <span className="whitespace-nowrap">{shortDate(row.lastActionAt)}</span>;
    case 'files': {
      const n = row.attachmentCount ?? 0;
      return n > 0 ? (
        <span className="inline-flex items-center gap-1 whitespace-nowrap text-slate-800" title={`${n} ${n === 1 ? 'file' : 'files'} attached`}>
          <Paperclip className="h-3.5 w-3.5 text-[#3373b5]" aria-hidden />
          <span className="tabular-nums">{n}</span>
          <span className="sr-only">{n === 1 ? 'file' : 'files'}</span>
        </span>
      ) : (
        <span className="text-slate-400" aria-label="No files">—</span>
      );
    }
  }
}

/** Open, then the dialog steps this user may take on the row (Assign, Delegate, Return to box). */
export const ToRowActions: React.FC<{
  row: FlowListRow;
  actions: FlowAction[];
  onOpen: (row: FlowListRow) => void;
  onAction: (row: FlowListRow, action: FlowAction) => void;
}> = ({ row, actions, onOpen, onAction }) => (
  <div className="flex flex-wrap justify-end gap-1.5">
    <button type="button" className="eq-btn2" onClick={() => onOpen(row)} aria-label={`Open ${row.inquiryNumber} V${row.versionNo}`}>
      <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open
    </button>
    {actions.map((a) => (
      <button key={a} type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onAction(row, a)} aria-label={`${ACTION_LABEL[a]} ${row.inquiryNumber} V${row.versionNo}`}>
        {ACTION_LABEL[a]}
      </button>
    ))}
  </div>
);

/**
 * A server-paged list of quotations. A click on a row (or Enter on it) opens it; buttons in the
 * actions column do not open the row.
 */
export const ToFlowTable: React.FC<{
  caption: string;
  columns: ToFlowColumn[];
  rows: FlowListRow[];
  loading?: boolean;
  emptyText: string;
  onOpen: (row: FlowListRow) => void;
  selectedId?: string | null;
  renderActions?: (row: FlowListRow) => React.ReactNode;
  page?: { page: number; pageSize: number; total: number; onPage: (p: number) => void };
  testId?: string;
  /** Needed when the columns include 'take'. */
  take?: ToTakeColumn;
}> = ({ caption, columns, rows, loading, emptyText, onOpen, selectedId, renderActions, page, testId, take }) => (
  <div data-testid={testId}>
    <div className="overflow-x-auto">
      <table className="eq-table w-full">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} className="text-left">{COLUMN_HEAD[c]}</th>
            ))}
            {renderActions && <th className="text-right">Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + (renderActions ? 1 : 0)} className="py-6 text-center text-slate-500">
                {loading ? 'Loading…' : emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.inquiryId}
                tabIndex={0}
                aria-selected={selectedId === row.inquiryId || undefined}
                className={`cursor-pointer hover:bg-[#f4f8fc] ${selectedId === row.inquiryId ? 'bg-[#eef4fa]' : ''} ${row.priority === 'URGENT' ? 'border-l-4 border-l-[#f05335]' : ''}`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('[data-row-click="ignore"]')) return;
                  onOpen(row);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(row);
                }}
              >
                {columns.map((c) => (
                  <td key={c} className="align-top" data-row-click={c === 'take' ? 'ignore' : undefined}>
                    {c === 'take' ? takeCell(row, take) : cell(row, c)}
                  </td>
                ))}
                {renderActions && (
                  <td className="text-right align-top" data-row-click="ignore">
                    {renderActions(row)}
                  </td>
                )}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
    {page && <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={page.onPage} />}
  </div>
);

/** An SVG donut ring. With no data it draws an empty grey ring. */
export const ToDonut: React.FC<{
  segments: DonutSegment[];
  center: React.ReactNode;
  sub?: React.ReactNode;
  size?: number;
  label: string;
}> = ({ segments, center, sub, size = 132, label }) => {
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const arcs = donutArcs(segments, c);
  // A 2px surface gap between segments, so two parts never read as one.
  const gap = arcs.length > 1 ? 2 : 0;
  return (
    <figure className="flex flex-col items-center gap-1" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
        <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e6edf5" strokeWidth={stroke} />
          {arcs.map((a) => (
            <circle
              key={a.label}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={a.color}
              strokeWidth={stroke}
              strokeDasharray={`${Math.max(0, a.length - gap)} ${c - Math.max(0, a.length - gap)}`}
              strokeDashoffset={a.offset}
            >
              <title>{`${a.label}: ${a.value}`}</title>
            </circle>
          ))}
        </g>
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" className="fill-[#002f60]" style={{ fontSize: size / 5, fontWeight: 700 }}>
          {center}
        </text>
      </svg>
      {sub ? <figcaption className="text-center text-[12px] text-slate-600">{sub}</figcaption> : null}
    </figure>
  );
};

export const ToLegendDot: React.FC<{ color: string; label: React.ReactNode }> = ({ color, label }) => (
  <span className="inline-flex items-center gap-1 text-[12px] text-slate-700">
    <span className="inline-block h-2.5 w-2.5" style={{ background: color }} aria-hidden />
    {label}
  </span>
);
