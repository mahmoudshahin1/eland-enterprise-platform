import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { canChangeSalesOwner } from '../../domain/quotationSalesOwner';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type FlowListRow,
  type SalesFlowListRow,
  type SalesFlowPage,
  type FlowStage,
  type MarketRegion,
} from '../../services/quotationFlowApiService';
import { Pager, PriorityBadge, StatusText, TechnicalOfficeCounter, toStatusTone } from './FlowBits';
import { parseSalesWhereNow, salesWhereNowText } from '../../domain/salesDashboard';
import type { SalesLinkFilters } from '../dashboard/dashboardLinks';

export { canEditRouting } from './SalesRoutingPanel';

/**
 * The Sales quotations list (the Sales side of the Technical Office path): every quotation, where it is now and the
 * counters. Each row opens the quotation's own page (SalesQuotationPage), where every step is taken.
 */

export const SALES_PATH_PAGE_SIZE = 25;

export const SALES_STAGE_FILTERS: Array<{ value: FlowStage | ''; label: string }> = [
  { value: '', label: 'Every stage' },
  { value: 'SALES', label: 'With Sales' },
  { value: 'TECHNICAL_OFFICE', label: 'At Technical Office' },
  { value: 'PROCUREMENT', label: 'At Procurement' },
  { value: 'COSTING', label: 'At Costing' },
  { value: 'COSTING_QUESTION', label: 'Costing question' },
  { value: 'CLOSED', label: 'Closed' },
];

export type SalesPathScope = 'mine' | 'all';

export interface SalesPathFilters {
  scope: SalesPathScope;
  status: FlowStage | '';
  /** A region, NONE for quotations without one, or '' for every region. */
  region: MarketRegion | 'NONE' | '';
  search: string;
  /** Filters only a dashboard link sets (shown as one removable line over the list). */
  whereNow?: string;
  customer?: string;
  dateFrom?: string;
  sentFrom?: string;
}

/** The query sent to the server for one page of the Sales list. */
export function salesListQuery(filters: SalesPathFilters, page: number) {
  return {
    page,
    pageSize: SALES_PATH_PAGE_SIZE,
    scope: filters.scope === 'mine' ? 'mine' : undefined,
    status: filters.status || undefined,
    region: filters.region || undefined,
    search: filters.search.trim() || undefined,
    whereNow: filters.whereNow || undefined,
    customer: filters.customer || undefined,
    dateFrom: filters.dateFrom || undefined,
    sentFrom: filters.sentFrom || undefined,
  };
}

/** The dashboard-link filters in plain words, for the line over the list; empty when there are none. */
export function salesLinkFilterText(filters: Pick<SalesPathFilters, 'whereNow' | 'customer' | 'dateFrom' | 'sentFrom'>): string {
  const parts: string[] = [];
  const groups = parseSalesWhereNow(filters.whereNow);
  if (groups) parts.push(salesWhereNowText(groups));
  if (filters.customer) parts.push(`customer ${filters.customer}`);
  if (filters.dateFrom) parts.push(`made since ${filters.dateFrom}`);
  if (filters.sentFrom) parts.push(`sent to the Technical Office since ${filters.sentFrom}`);
  return parts.join(' · ');
}

const fmtDays = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} d`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fieldCls = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px]';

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

const COLUMNS = 11;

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
}> = ({ rows, selectedId, onSelect, defaultExpanded }) => {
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
                  className={`cursor-pointer ${selected ? 'bg-[#e6eef7]' : urgent ? 'bg-[#fdf0ed] hover:bg-[#fbe3dd]' : 'hover:bg-[#f2f6fb]'}`}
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
                  <td className="whitespace-nowrap" data-testid="sales-path-owner">{r.salesOwnerName ?? '—'}</td>
                  <td className="whitespace-nowrap">{r.marketRegionLabel ?? <span className="text-[#f05335]">Not set</span>}</td>
                  <td><PriorityBadge priority={r.priority} /></td>
                  <td><StatusText label={salesWhereNow(r)} tone={toStatusTone(r.toStatus)} /></td>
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
                      <td colSpan={5} className="text-[12px]">Created {when(v.createdAt)}</td>
                      <td colSpan={COLUMNS - 6} className="text-[12px]">{v.whereNow}</td>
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

export interface SalesTechnicalPathWorkspaceProps {
  /** The row to mark in the list, for example the quotation just left with Back to quotations. */
  initialInquiryId?: string;
  /** Opens a quotation's page: a row, an older version under it, or Open by number. */
  onOpenQuotation: (inquiryId: string) => void;
  /**
   * Starting filters carried by the page address (a dashboard card or chart bar opens the list already
   * filtered, item 31). Applied again whenever the address brings new ones.
   */
  initialFilters?: SalesLinkFilters;
}

/**
 * The list's filters for a link's starting filters (anything not carried keeps its default). The list opens on
 * "Mine" for a Sales representative and on "All" for a Sales manager, who owns few quotations himself.
 */
export function salesPathFiltersFrom(start: SalesTechnicalPathWorkspaceProps['initialFilters'], defaultScope: SalesPathScope = 'mine'): SalesPathFilters {
  return {
    scope: start?.scope ?? defaultScope,
    status: (start?.status ?? '') as FlowStage | '',
    region: (start?.region ?? '') as MarketRegion | 'NONE' | '',
    search: '',
    whereNow: start?.whereNow,
    customer: start?.customer,
    dateFrom: start?.dateFrom,
    sentFrom: start?.sentFrom,
  };
}


/**
 * The Sales quotations list: filters (Mine/All, stage, region, search, a dashboard link's filters), the paged table
 * and Open by number. A row opens the quotation's own page; the list has no side panel, so each step is pressed
 * in one place only (the page's header).
 */
export const SalesTechnicalPathWorkspace: React.FC<SalesTechnicalPathWorkspaceProps> = ({ initialInquiryId, onOpenQuotation, initialFilters }) => {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken ?? '';
  const defaultScope: SalesPathScope = canChangeSalesOwner(currentUser) ? 'all' : 'mine';

  const [filters, setFilters] = useState<SalesPathFilters>(() => salesPathFiltersFrom(initialFilters, defaultScope));
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState(1);
  const startKey = JSON.stringify(initialFilters ?? {});
  const appliedStartKey = useRef(startKey);
  // A new link (another card clicked while the list is open) brings new starting filters.
  useEffect(() => {
    if (appliedStartKey.current === startKey) return;
    appliedStartKey.current = startKey;
    setFilters((f) => ({ ...salesPathFiltersFrom(initialFilters, defaultScope), search: f.search }));
    setPage(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startKey]);
  // The signed-in user can arrive after the first render: open on their default scope until they pick one.
  const scopePicked = useRef(false);
  useEffect(() => {
    if (scopePicked.current || initialFilters?.scope) return;
    setFilters((f) => (f.scope === defaultScope ? f : { ...f, scope: defaultScope }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultScope]);
  const [list, setList] = useState<SalesFlowPage | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const listSeq = useRef(0);

  const [openNumber, setOpenNumber] = useState('');
  const [openBusy, setOpenBusy] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);

  // Debounced search box.
  useEffect(() => {
    const t = setTimeout(() => {
      setFilters((f) => (f.search === searchText ? f : { ...f, search: searchText }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchText]);

  const loadList = useCallback(async () => {
    if (!token) return;
    const seq = ++listSeq.current;
    setListLoading(true);
    setListError(null);
    try {
      const result = await quotationFlowApi.salesList(token, salesListQuery(filters, page));
      if (seq === listSeq.current) setList(result);
    } catch (e) {
      if (seq === listSeq.current) setListError(flowErrorMessage(e, 'The list could not be loaded.'));
    } finally {
      if (seq === listSeq.current) setListLoading(false);
    }
  }, [token, filters, page]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  // Live refresh (item 8): the list follows changes by others.
  useLiveRefresh([liveTopics.quotations], () => void loadList(), { enabled: Boolean(token) });

  // Open by number: the server finds the quotation (any of its numbers), then its page opens.
  const openByNumber = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = openNumber.trim();
    if (!value || !token) return;
    setOpenBusy(true);
    setOpenError(null);
    try {
      const found = await quotationFlowApi.detail(token, value);
      onOpenQuotation(found.inquiryId);
    } catch (err) {
      setOpenError(flowErrorMessage(err, `No quotation ${value} was found.`));
    } finally {
      setOpenBusy(false);
    }
  };

  const updateFilter = (patch: Partial<SalesPathFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const rows = list?.rows ?? [];
  const linkFilterText = salesLinkFilterText(filters);

  return (
    <div className="space-y-4" data-testid="sales-technical-path">
      <section className="eq-card">
        <div className="flex flex-wrap items-end gap-3 border-b border-[#ccdcec] p-3">
          <div role="radiogroup" aria-label="Whose quotations" className="flex border border-[#ccdcec]">
            {(['mine', 'all'] as const).map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={filters.scope === s}
                className={`px-3 py-1.5 text-[13px] ${filters.scope === s ? 'bg-[#0050a2] font-semibold text-white' : 'bg-white text-[#002f60] hover:bg-[#f2f6fb]'}`}
                onClick={() => {
                  scopePicked.current = true;
                  updateFilter({ scope: s });
                }}
              >
                {s === 'mine' ? 'Mine' : 'All'}
              </button>
            ))}
          </div>
          <label className="text-[12px] text-slate-600">
            <span className="mb-1 block">Stage</span>
            <select className={fieldCls} value={filters.status} onChange={(e) => updateFilter({ status: e.target.value as FlowStage | '', whereNow: undefined })}>
              {SALES_STAGE_FILTERS.map((o) => (
                <option key={o.value || 'any'} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-slate-600">
            <span className="mb-1 block">Region</span>
            <select className={fieldCls} value={filters.region} onChange={(e) => updateFilter({ region: e.target.value as MarketRegion | 'NONE' | '' })}>
              <option value="">All regions</option>
              {MARKET_REGIONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
              <option value="NONE">No region</option>
            </select>
          </label>
          <label className="min-w-[200px] flex-1 text-[12px] text-slate-600">
            <span className="mb-1 block">Search</span>
            <input
              className={`${fieldCls} w-full`}
              placeholder="Number, customer or project"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </label>
          <form onSubmit={(e) => void openByNumber(e)} className="flex items-end gap-2 border-l border-[#ccdcec] pl-3">
            <label className="text-[12px] text-slate-600">
              <span className="mb-1 block">Open by number</span>
              <input
                className={`${fieldCls} w-44`}
                placeholder="Quotation number"
                value={openNumber}
                onChange={(e) => setOpenNumber(e.target.value)}
                aria-label="Quotation number to open"
              />
            </label>
            <button type="submit" className="eq-btn2" disabled={!openNumber.trim() || openBusy}>Open</button>
          </form>
        </div>
        {openError && <p className="m-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{openError}</p>}

        {linkFilterText && (
          <p className="flex flex-wrap items-center gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" data-testid="sales-link-filter">
            <span>Showing: {linkFilterText}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={() => updateFilter({ whereNow: undefined, customer: undefined, dateFrom: undefined, sentFrom: undefined })}>
              Clear
            </button>
          </p>
        )}
        {listError && <p className="m-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{listError}</p>}
        {!listError && list && rows.length === 0 && <p className="p-4 text-[13px] text-slate-600">No quotations match.</p>}
        {rows.length > 0 && <SalesPathTable rows={rows} selectedId={initialInquiryId ?? null} onSelect={onOpenQuotation} />}
        {!list && listLoading && <p className="p-4 text-[13px] text-slate-500">Loading…</p>}
        {list && <Pager page={list.page} pageSize={list.pageSize} total={list.total} onPage={setPage} />}
      </section>
    </div>
  );
};
