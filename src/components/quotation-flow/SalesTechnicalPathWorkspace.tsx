import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { ACTION_LABEL as ACTION_DONE_LABEL, flowActorRoles } from '../../domain/quotationFlow';
import { canChangeSalesOwner } from '../../domain/quotationSalesOwner';
import {
  ACTION_LABEL,
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type FlowAction,
  type FlowListRow,
  type SalesFlowListRow,
  type SalesFlowPage,
  type FlowStage,
  type MarketRegion,
  type QuotationFile,
  type QuotationFlowDetail,
  type QuotationPriority,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { Pager, PriorityBadge, StatusText, TechnicalOfficeCounter, toStatusTone } from './FlowBits';
import { FlowTracker } from './FlowTracker';
import { SALES_REGISTER_TITLE } from '../../domain/salesQuotationNumber';
import { OlderVersionBanner } from './OlderVersionBanner';
import { WorkflowButton } from './WorkflowButton';
import { SalesOwnerPanel } from './SalesOwnerPanel';
import { parseSalesWhereNow, salesWhereNowText } from '../../domain/salesDashboard';
import type { SalesLinkFilters } from '../dashboard/dashboardLinks';

/**
 * Sales side of the Technical Office path: every quotation Sales has sent, where it is now, the counters,
 * and the steps Sales may take. Sales sets the region and priority before sending; after that the version
 * is read-only and any change is a new version made in Quotations & Inquiries.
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

/** Region and priority can be set by Sales only on the current version before it is sent. */
export function canEditRouting(
  detail: Pick<QuotationFlowDetail, 'isCurrent' | 'toStatus' | 'stage' | 'availableActions' | 'sendToTechnicalOfficeBlockedReason'>,
  isSales: boolean
) {
  // Only the quotation's Sales owner sends it, so only they set its region and priority (item 0).
  if (detail.sendToTechnicalOfficeBlockedReason) return false;
  return detail.isCurrent && detail.stage === 'SALES' && detail.toStatus === 'NOT_SENT' && (isSales || detail.availableActions.includes('send_to_technical_office'));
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
  /** Opens this inquiry on load, e.g. from a notification link ?tab=technical_path&inquiry=<id>. */
  initialInquiryId?: string;
  /** Switches the page to Quotations & Inquiries on this quotation, to edit lines or copy it to a new version. */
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

export const SalesTechnicalPathWorkspace: React.FC<SalesTechnicalPathWorkspaceProps> = ({ initialInquiryId, onOpenQuotation, initialFilters }) => {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken ?? '';
  const isSales = currentUser ? flowActorRoles(currentUser).sales : false;
  const defaultScope: SalesPathScope = canChangeSalesOwner(currentUser) ? 'all' : 'mine';

  // List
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

  // Detail
  const [selectedId, setSelectedId] = useState<string | null>(initialInquiryId ?? null);
  const [detail, setDetail] = useState<QuotationFlowDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailSeq = useRef(0);
  const [files, setFiles] = useState<QuotationFile[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  // Open by number
  const [openNumber, setOpenNumber] = useState('');
  const [openRequest, setOpenRequest] = useState(0);

  // Actions and routing
  const [action, setAction] = useState<FlowAction | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [routingRegion, setRoutingRegion] = useState<MarketRegion | ''>('');
  const [routingPriority, setRoutingPriority] = useState<QuotationPriority>('NORMAL');
  const [routingBusy, setRoutingBusy] = useState(false);
  const [routingError, setRoutingError] = useState<string | null>(null);

  useEffect(() => {
    if (initialInquiryId) setSelectedId(initialInquiryId);
  }, [initialInquiryId]);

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

  const loadDetail = useCallback(
    async (inquiryId: string) => {
      if (!token) return;
      const seq = ++detailSeq.current;
      setDetailLoading(true);
      setDetailError(null);
      setFilesError(null);
      setDownloadError(null);
      try {
        const d = await quotationFlowApi.detail(token, inquiryId);
        if (seq !== detailSeq.current) return;
        setDetail(d);
        setRoutingRegion(d.marketRegion ?? '');
        setRoutingPriority(d.priority);
        setRoutingError(null);
        // The detail may have been opened by number; keep the selection on its id.
        if (d.inquiryId !== inquiryId) setSelectedId(d.inquiryId);
        quotationFlowApi
          .files(token, d.inquiryId)
          .then((f) => {
            if (seq === detailSeq.current) setFiles(f);
          })
          .catch((e) => {
            if (seq === detailSeq.current) {
              setFiles(null);
              setFilesError(flowErrorMessage(e, 'The files could not be loaded.'));
            }
          });
      } catch (e) {
        if (seq !== detailSeq.current) return;
        setDetail(null);
        setFiles(null);
        setDetailError(flowErrorMessage(e, 'This quotation could not be opened.'));
      } finally {
        if (seq === detailSeq.current) setDetailLoading(false);
      }
    },
    [token]
  );

  // Load when the selection changes (or an Open by number asks again). A detail already on screen for
  // the selected id is not fetched twice; after an action the detail is reloaded directly.
  const shownId = detail?.inquiryId;
  useEffect(() => {
    if (selectedId && selectedId !== shownId) void loadDetail(selectedId);
  }, [selectedId, openRequest, loadDetail]); // shownId deliberately left out: it changes when a load finishes.

  // Live refresh (item 8): the list and the open quotation follow changes by others; held while an action
  // dialog is open or the routing choice has unsaved changes.
  const routingDirty = Boolean(detail) && (routingRegion !== (detail?.marketRegion ?? '') || routingPriority !== detail?.priority);
  useLiveRefresh(
    [liveTopics.quotations],
    () => {
      void loadList();
      if (selectedId) void loadDetail(selectedId);
    },
    { enabled: Boolean(token), paused: Boolean(action) || routingBusy || routingDirty }
  );

  const select = (inquiryId: string) => {
    setNotice(null);
    setSelectedId(inquiryId);
  };

  // Copy to new version from an older version: the copy becomes the newest and opens here.
  const copied = (newInquiryId: string) => {
    setNotice('Copied to a new version. It is now the newest version.');
    setSelectedId(newInquiryId);
    void loadList();
  };

  const openByNumber = (e: React.FormEvent) => {
    e.preventDefault();
    const value = openNumber.trim();
    if (!value) return;
    setNotice(null);
    setFiles(null);
    setDetail(null);
    setSelectedId(value);
    setOpenRequest((n) => n + 1);
  };

  const updateFilter = (patch: Partial<SalesPathFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const saveRouting = async () => {
    if (!detail || !routingRegion) return;
    setRoutingBusy(true);
    setRoutingError(null);
    try {
      await quotationFlowApi.setRouting(token, detail.inquiryId, { marketRegion: routingRegion, priority: routingPriority });
      setNotice('Region and priority saved.');
      await loadDetail(detail.inquiryId);
    } catch (e) {
      setRoutingError(flowErrorMessage(e, 'The region and priority were not saved.'));
    } finally {
      setRoutingBusy(false);
    }
  };

  const onActionDone = (done: FlowAction) => {
    setAction(null);
    setNotice(`${ACTION_DONE_LABEL[done]}.`);
    if (detail) void loadDetail(detail.inquiryId);
    void loadList();
  };

  const download = async (file: QuotationFile) => {
    if (!detail) return;
    setDownloadError(null);
    try {
      await quotationFlowApi.downloadFile(token, detail.inquiryId, file);
    } catch (e) {
      setDownloadError(flowErrorMessage(e, `${file.fileName} could not be downloaded.`));
    }
  };

  const routingEditable = detail ? canEditRouting(detail, isSales) : false;
  const routingChanged = detail ? routingRegion !== (detail.marketRegion ?? '') || routingPriority !== detail.priority : false;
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
          <form onSubmit={openByNumber} className="flex items-end gap-2 border-l border-[#ccdcec] pl-3">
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
            <button type="submit" className="eq-btn2" disabled={!openNumber.trim()}>Open</button>
          </form>
        </div>

        {linkFilterText && (
          <p className="flex flex-wrap items-center gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" data-testid="sales-link-filter">
            <span>Showing: {linkFilterText}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={() => updateFilter({ whereNow: undefined, customer: undefined, dateFrom: undefined, sentFrom: undefined })}>
              Clear
            </button>
          </p>
        )}
        {listError && <p className="m-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{listError}</p>}
        {!listError && list && rows.length === 0 && (
          <p className="p-4 text-[13px] text-slate-600">
            No quotations match.
          </p>
        )}
        {rows.length > 0 && <SalesPathTable rows={rows} selectedId={selectedId} onSelect={select} />}
        {!list && listLoading && <p className="p-4 text-[13px] text-slate-500">Loading…</p>}
        {list && <Pager page={list.page} pageSize={list.pageSize} total={list.total} onPage={setPage} />}
      </section>

      {selectedId && (
        <section className="space-y-3" data-testid="sales-path-detail">
          {detailLoading && !detail && <p className="text-[13px] text-slate-500">Loading quotation…</p>}
          {detailError && (
            <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{detailError}</p>
          )}
          {notice && <p className="border border-green-200 bg-green-50 px-3 py-2 text-[13px] text-green-800" role="status">{notice}</p>}

          {detail && (
            <>
              <div className="eq-card flex flex-wrap items-center gap-2 p-3">
                <span className="mr-auto text-[13px] text-slate-600">
                  {detail.customerName ?? 'No customer'}
                  {detail.projectName ? ` · ${detail.projectName}` : ''}
                  {detail.salesUserName ? ` · Sales: ${detail.salesUserName}` : ''}
                </span>
                {detail.availableActions.map((a) => (
                  <button key={a} type="button" className={a === 'send_to_technical_office' ? 'eq-btn' : 'eq-btn2'} onClick={() => setAction(a)}>
                    {ACTION_LABEL[a]}
                  </button>
                ))}
                <WorkflowButton inquiryId={detail.inquiryId} />
                <button type="button" className="eq-btn2" onClick={() => onOpenQuotation(detail.inquiryId)}>
                  Open in {SALES_REGISTER_TITLE}
                </button>
              </div>

              <SalesOwnerPanel token={token} detail={detail} onChanged={() => void loadDetail(detail.inquiryId)} />
              {detail.sendToTechnicalOfficeBlockedReason && (
                <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" role="note" data-testid="sales-path-send-owner-only">
                  {detail.sendToTechnicalOfficeBlockedReason}
                </p>
              )}
              {detail.onTechnicalOfficePath === false && (
                <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" role="note" data-testid="sales-path-vip-note">
                  This is a VIP (Eland) inquiry. It keeps its own flow and does not go to the Technical Office.
                </p>
              )}
              <OlderVersionBanner detail={detail} onOpenVersion={select} onCopied={copied} />
              {detail.isCurrent && detail.toStatus === 'RETURNED_TO_SALES' && (
                <div className="border-l-4 border-[#f05335] bg-[#fdf0ed] px-3 py-2 text-[13px]" role="note">
                  <span className="font-bold text-[#f05335]">Returned by the Technical Office. </span>
                  {detail.lastComment ?? 'No comment was given.'}
                  <span className="mt-1 block text-slate-600">To change lines, open it in {SALES_REGISTER_TITLE} and copy it to a new version, then send that version.</span>
                </div>
              )}
              {detail.isCurrent && detail.toStatus !== 'NOT_SENT' && detail.stage !== 'SALES' && (
                <p className="text-[12px] text-slate-600">
                  Sent and read-only. To change it, copy it to a new version in {SALES_REGISTER_TITLE}.
                </p>
              )}

              {routingEditable && (
                <div className="eq-card flex flex-wrap items-end gap-3 p-3" data-testid="sales-path-routing">
                  <label className="text-[12px] text-slate-600">
                    <span className="mb-1 block font-semibold text-[#002f60]">Region (needed to send)</span>
                    <select className={fieldCls} value={routingRegion} onChange={(e) => setRoutingRegion(e.target.value as MarketRegion | '')}>
                      <option value="">Choose…</option>
                      {MARKET_REGIONS.map((r) => (
                        <option key={r.value} value={r.value}>{r.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[12px] text-slate-600">
                    <span className="mb-1 block font-semibold text-[#002f60]">Priority</span>
                    <select className={fieldCls} value={routingPriority} onChange={(e) => setRoutingPriority(e.target.value === 'URGENT' ? 'URGENT' : 'NORMAL')}>
                      <option value="NORMAL">Normal</option>
                      <option value="URGENT">Urgent</option>
                    </select>
                  </label>
                  <button type="button" className="eq-btn2" disabled={!routingRegion || !routingChanged || routingBusy} onClick={() => void saveRouting()}>
                    {routingBusy ? 'Saving…' : 'Save region and priority'}
                  </button>
                  {routingError && <p className="w-full text-[13px] text-red-700" role="alert">{routingError}</p>}
                </div>
              )}

              <FlowTracker flow={detail} onOpenVersion={select} />

              <div className="eq-card p-4">
                <h3 className="mb-2 font-bold text-[#002f60]">Sales files</h3>
                {filesError && <p className="text-[13px] text-red-700" role="alert">{filesError}</p>}
                {downloadError && <p className="text-[13px] text-red-700" role="alert">{downloadError}</p>}
                {files && files.length === 0 && <p className="text-[13px] text-slate-500">No files are saved on this quotation.</p>}
                {files && files.length > 0 && (
                  <ul className="divide-y divide-[#ccdcec] text-[13px]">
                    {files.map((f) => (
                      <li key={f.id} className="flex items-center gap-3 py-1.5">
                        <span className="flex-1 break-all">{f.fileName}</span>
                        {f.createdAt && <span className="text-[12px] text-slate-500">{when(f.createdAt)}</span>}
                        <button type="button" className="eq-btn2" onClick={() => void download(f)}>Download</button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <FlowActionDialog
                token={token}
                inquiryId={detail.inquiryId}
                action={action}
                marketRegion={detail.marketRegion}
                priority={detail.priority}
                routingFixed={Boolean(detail.sentToTechnicalOfficeAt)}
                onClose={() => setAction(null)}
                onDone={onActionDone}
              />
            </>
          )}
        </section>
      )}
      {!selectedId && rows.length > 0 && (
        <p className="text-[13px] text-slate-500">Pick a quotation.</p>
      )}
    </div>
  );
};
