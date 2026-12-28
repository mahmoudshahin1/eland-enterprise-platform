import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Hand, Paperclip } from 'lucide-react';
import {
  ACTION_LABEL,
  flowErrorMessage,
  type FlowAction,
  type FlowListRow,
  type FlowPage,
} from '../../services/quotationFlowApiService';
import { Pager, PriorityBadge, StatusDot, StatusText, TechnicalOfficeCounter, toStatusTone } from './FlowBits';
import { donutArcs, shortDate, workingDays, type DonutSegment } from './ToFlowModel';
import { costingSourceLabel, departmentDaysHere } from './DeptBoxModel';
import { WorkflowButton } from './WorkflowButton';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { rowTone } from '../ui/rowTone';
import { LateBadge, lateRowClass } from './LateBadge';
import { SalesOrderRevisionMarks } from '../sales-order-revisions/SalesOrderRevisionMarks';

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

export { ToFlowFilters } from './ToFlowFilters';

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
  | 'files'
  | 'owner'
  | 'salesOrder';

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
  owner: 'Owning department',
  salesOrder: 'Sales Order',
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

function cell(row: FlowListRow, column: ToFlowColumn, lateBesideNumber = false): React.ReactNode {
  switch (column) {
    case 'quotation':
      return (
        <span className="whitespace-nowrap">
          <span className="font-semibold text-ink">{row.inquiryNumber}</span>
          <span className="ml-1 text-slate-500">V{row.versionNo}</span>
          {/* A list with no status column (the Costing and Procurement boxes) shows the Late word beside the number. */}
          {lateBesideNumber && <LateBadge late={row.late} lateDepartment={row.lateDepartment} />}
          {row.isUpdate && <span className="ml-1 border border-line px-1 text-[10px] text-muted">Update</span>}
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
      return (
        <span className="whitespace-nowrap">
          <StatusText label={row.whereNow} tone={toStatusTone(row.toStatus)} />
          <LateBadge late={row.late} lateDepartment={row.lateDepartment} />
        </span>
      );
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
      return <span className="2xl:whitespace-nowrap">{costingSourceLabel(row.stage)}</span>;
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
      return (
        <span className="whitespace-nowrap">
          <StatusDot toStatus={row.toStatus} label={row.toStatusLabel} />
          <LateBadge late={row.late} lateDepartment={row.lateDepartment} />
        </span>
      );
    case 'owner':
      return <span className="whitespace-nowrap">{row.owner?.label ?? '—'}</span>;
    case 'salesOrder':
      return row.salesOrder ? (
        <span className="whitespace-nowrap" data-testid="planning-sales-order">
          {row.salesOrder.salesOrderNumber}
          <SalesOrderRevisionMarks salesOrderNumber={row.salesOrder.salesOrderNumber} revisionNo={row.salesOrder.revisionNo} amendmentPending={row.salesOrder.amendmentPending} />
          <span className="block text-[11px] text-slate-500">{row.salesOrder.status.toLowerCase()}</span>
        </span>
      ) : (
        <span className="whitespace-nowrap text-slate-500">No order yet</span>
      );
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
          <Paperclip className="h-3.5 w-3.5 text-muted" aria-hidden />
          <span className="tabular-nums">{n}</span>
          <span className="sr-only">{n === 1 ? 'file' : 'files'}</span>
        </span>
      ) : (
        <span className="text-slate-400" aria-label="No files">—</span>
      );
    }
  }
}

/** Open and Workflow on the row; the dialog steps this user may take (Assign, Delegate, Return to box) in the "⋯" menu. */
export const ToRowActions: React.FC<{
  row: FlowListRow;
  actions: FlowAction[];
  onOpen: (row: FlowListRow) => void;
  onAction: (row: FlowListRow, action: FlowAction) => void;
}> = ({ row, actions, onOpen, onAction }) => (
  <div className="flex items-center justify-end gap-1.5">
    <button type="button" className="eq-btn2 whitespace-nowrap !bg-tint" onClick={() => onOpen(row)} aria-label={`Open ${row.inquiryNumber} V${row.versionNo}`}>
      <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open
    </button>
    <WorkflowButton inquiryId={row.inquiryId} compact />
    {actions.length > 0 && (
      <RowMenu label={`More for ${row.inquiryNumber} V${row.versionNo}`}>
        {actions.map((a) => (
          <button key={a} type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => onAction(row, a)} aria-label={`${ACTION_LABEL[a]} ${row.inquiryNumber} V${row.versionNo}`}>
            {ACTION_LABEL[a]}
          </button>
        ))}
      </RowMenu>
    )}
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
  /** The row actions stand at the start of their column, as some final designs draw them. */
  actionsStart?: boolean;
  page?: { page: number; pageSize: number; total: number; onPage: (p: number) => void };
  testId?: string;
  /** Needed when the columns include 'take'. */
  take?: ToTakeColumn;
  /** R13 step 6L: off for Planning's list (it is not in the flow and has no late rule), so no Late word or tint there. */
  showLate?: boolean;
  /** The engineer box's shape: files under the number, region under Sales, the date under the status, Take beside the actions. */
  merged?: boolean;
}> = ({ caption, columns: wanted, rows, loading, emptyText, onOpen, selectedId, renderActions, page, testId, take, showLate = true, merged = false, actionsStart = false }) => {
  const takeBeside = merged && wanted.includes('take');
  const columns = merged ? wanted.filter((c) => c !== 'take' && c !== 'files' && c !== 'statusDate' && c !== 'region') : wanted;
  const head = (c: ToFlowColumn) =>
    !merged ? COLUMN_HEAD[c] : c === 'quotation' ? 'Quotation · Files' : c === 'sales' ? 'Sales · Region' : c === 'status' ? 'Status · updated' : COLUMN_HEAD[c];
  const under = (row: FlowListRow, c: ToFlowColumn) => {
    if (!merged) return null;
    const text = c === 'sales' ? row.marketRegionLabel : c === 'status' ? shortDate(row.lastActionAt) : c === 'quotation' && (row.attachmentCount ?? 0) > 0 ? `${row.attachmentCount} ${row.attachmentCount === 1 ? 'file' : 'files'}` : '';
    return text ? <span className="block whitespace-nowrap text-[11px] text-slate-500">{text}</span> : null;
  };
  return (
  <div data-testid={testId}>
    {/* On a phone each row is a card. At desk width headings and "From" may wrap, so the row actions stay on screen. */}
    <div className="eq-stack-phone overflow-x-auto px-3 pb-2.5">
      <table className="eq-table eq-table-rows w-full [&_th]:!whitespace-normal sm:max-2xl:[&_:is(th,td)]:!px-2 max-sm:!block">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} className="text-left">{head(c)}</th>
            ))}
            {renderActions && <th className={actionsStart ? 'text-left' : 'text-right'}>{takeBeside ? 'Take · Actions' : 'Actions'}</th>}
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
            rows.map((listed) => {
              const row = showLate ? listed : { ...listed, late: undefined, lateDepartment: undefined };
              return (
              <tr
                key={row.inquiryId}
                tabIndex={0}
                aria-selected={selectedId === row.inquiryId || undefined}
                className={`eq-row cursor-pointer ${selectedId === row.inquiryId ? '' : lateRowClass(row)}`}
                data-tone={rowTone({ late: row.late, urgent: row.priority === 'URGENT', active: selectedId === row.inquiryId })}
                data-late={row.late ? 'true' : undefined}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('[data-row-click="ignore"]')) return;
                  onOpen(row);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(row);
                }}
              >
                {columns.map((c) => (
                  <td key={c} data-label={c === 'quotation' ? undefined : head(c)} data-row-click={c === 'take' ? 'ignore' : undefined}>
                    {c === 'take' ? takeCell(row, take) : cell(row, c, !columns.includes('where') && !columns.includes('status'))}
                    {under(row, c)}
                  </td>
                ))}
                {renderActions && (
                  <td className={`${actionsStart ? 'text-left' : 'text-right'} max-sm:!text-left max-sm:!h-auto`} data-row-click="ignore">
                    <span className="inline-flex items-center justify-end gap-1.5">
                    {takeBeside && takeCell(row, take)}
                    {renderActions(row)}
                    </span>
                  </td>
                )}
              </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
    {page && <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={page.onPage} />}
  </div>
  );
};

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
        <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" className="fill-brand-900" style={{ fontSize: size / 5, fontWeight: 700 }}>
          {center}
        </text>
      </svg>
      {sub ? <figcaption className="text-center text-[12px] text-slate-600">{sub}</figcaption> : null}
    </figure>
  );
};
