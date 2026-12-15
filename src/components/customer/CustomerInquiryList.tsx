import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { quotationRef } from '../../domain/documentNumbers';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { rememberCustomerList, shouldRestoreCustomerList, readCustomerList } from './customerListMemory';
import { InquiryVersionExpander, InquiryVersionRows } from '../inquiry-quotation/InquiryVersionRows';
import { inquiryHasEarlierVersions } from '../../domain/inquiryVersioning';
import { useAuth } from '../../context/AuthContext';
import {
  copyCommercialInquiry,
  fetchCommercialInquiries,
  fetchCommercialQuotations,
  type CommercialInquiryDto,
  type CommercialQuotationListDto,
} from '../../services/commercialInquiryApiService';
import {
  customerInquiryDetailPath,
  CUSTOMER_HOME_PATH,
} from '../../app/shellRoutes';
import { createCustomerInquiry } from '../../services/customerInquiryCreation';
import { displayInquiryNumber, portalCanceledSubtitle, portalInquiryEditable, portalVersionLabel } from '../../domain/inquiryPortalLifecycle';
import { Badge, Button, Card, Drawer, Input, Select } from '../ui';
import type { BadgeTone } from '../ui/Badge';
import { CustomerPageHero } from './CustomerPageHero';
import { CustomerListKpiStrip } from './CustomerListKpiStrip';
import { useCustomerListKpis } from './useCustomerListKpis';
import { INQUIRY_KPI_CARDS, QUOTATION_KPI_CARDS, inquiryKpiBucketLabel, inquiryKpiBucketOf } from '../../domain/customerListKpi';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Filter,
  Inbox,
  LayoutGrid,
  List,
  Loader2,
  MoreHorizontal,
  Plus,
  Search,
} from 'lucide-react';
import {
  buildCustomerInquiryListRow,
  CUSTOMER_CABLE_TYPE_FILTERS,
  CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER,
  CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS,
  CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER,
  CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS,
  customerStatusFilterFromLegacyCode,
  inquiryBucketTone,
  customerFacingInquiryStatusLabel,
  customerFacingInquiryStatusTone,
  customerFacingLineStatusLabel,
  customerInquiryDestination,
  customerInquiryTimelineState,
  exportInquiryListCsv,
  formatCustomerListDate,
  formatCustomerQuantityMeters,
  lineQuantityMeters,
  sanitizeCustomerQuotationListItem,
  type CustomerInquiryListRow,
  type CustomerInquiryRowAction,
  type CustomerInquiryWorkspaceTab,
  type CustomerQuotationListRow,
} from './customerInquiryListPresentation';
import { exportRowsToExcel } from '../../utils/exportRowsToExcel';

interface CustomerInquiryListProps {
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
  initialSearch?: string;
  onInitialSearchConsumed?: () => void;
}

export const CustomerInquiryList: React.FC<CustomerInquiryListProps> = ({
  initialStatus,
  onInitialStatusConsumed,
  initialSearch,
  onInitialSearchConsumed,
}) => {
  const { jwtToken, currentUser } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  // Item 3: coming Back from an inquiry restores the same filters and page.
  const [restored] = useState(() =>
    shouldRestoreCustomerList({ navigationType, state: location.state }) ? readCustomerList(location.pathname) : undefined
  );
  const isQuotationsRoute = location.pathname === '/customer/quotations';

  const [tab, setTab] = useState<CustomerInquiryWorkspaceTab>(
    isQuotationsRoute ? 'quotations' : 'inquiries'
  );
  const [rows, setRows] = useState<CommercialInquiryDto[]>([]);
  const [quotations, setQuotations] = useState<CommercialQuotationListDto[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(restored?.page ?? 1);
  const [pageSize, setPageSize] = useState(restored?.pageSize ?? 5);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState(
    restored?.statusFilter ??
      (initialStatus && initialStatus !== 'QUOTED' ? customerStatusFilterFromLegacyCode(initialStatus) : '')
  );
  const [searchInput, setSearchInput] = useState(restored?.search ?? (initialSearch || ''));
  const [search, setSearch] = useState(restored?.search ?? (initialSearch || ''));
  const [cableType, setCableType] = useState(restored?.cableType ?? '');
  const [dateFrom, setDateFrom] = useState(restored?.dateFrom ?? '');
  const [dateTo, setDateTo] = useState(restored?.dateTo ?? '');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  // Item 2: the register always opens on the table; cards are a choice that is not remembered.
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('table');
  const menuRef = useRef<HTMLDivElement | null>(null);

  // The route is the single source of truth for the active tab. Deriving the tab
  // from a pending "QUOTED" status raced the route change and made the switch
  // back to Inquiries take two clicks.
  useEffect(() => {
    setTab(isQuotationsRoute ? 'quotations' : 'inquiries');
  }, [isQuotationsRoute]);

  useEffect(() => {
    if (initialStatus === undefined) return;
    if (initialStatus && initialStatus !== 'QUOTED') {
      setStatusFilter(customerStatusFilterFromLegacyCode(initialStatus));
    } else if (initialStatus === 'QUOTED') {
      setStatusFilter('');
    }
    setPage(1);
    onInitialStatusConsumed?.();
  }, [initialStatus, onInitialStatusConsumed]);

  useEffect(() => {
    if (initialSearch === undefined) return;
    setSearchInput(initialSearch);
    setSearch(initialSearch);
    onInitialSearchConsumed?.();
  }, [initialSearch, onInitialSearchConsumed]);

  useEffect(() => {
    const handle = window.setTimeout(() => setSearch(searchInput.trim()), 280);
    return () => window.clearTimeout(handle);
  }, [searchInput]);

  useEffect(() => {
    const onPointer = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuId(null);
    };
    window.addEventListener('mousedown', onPointer);
    return () => window.removeEventListener('mousedown', onPointer);
  }, []);

  const kpiFilters = useMemo(
    () => ({
      q: search || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      cableType: cableType || undefined,
    }),
    [search, dateFrom, dateTo, cableType]
  );
  const { inquiries: inquiryKpis, quotations: quotationKpis, refresh: refreshKpis } = useCustomerListKpis(
    jwtToken,
    kpiFilters
  );

  const reload = useCallback(async () => {
    if (!jwtToken) {
      setLoading(false);
      setError('Sign in to view your inquiries.');
      setRows([]);
      setQuotations([]);
      setTotal(0);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (tab === 'quotations') {
        const listed = await fetchCommercialQuotations(jwtToken, {
          q: search || undefined,
          bucket: statusFilter || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
        });
        setQuotations(listed.quotations || []);
        setRows([]);
        setTotal((listed.quotations || []).length);
      } else {
        const result = await fetchCommercialInquiries(jwtToken, {
          page,
          pageSize,
          bucket: statusFilter || undefined,
          cableType: cableType || undefined,
          q: search || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          sortBy: 'updatedAt',
          sortDir: 'desc',
        });
        setRows(result.inquiries);
        setTotal(result.total);
        // A page remembered from an earlier visit may now be past the end: go to the last page.
        const lastPage = Math.max(1, Math.ceil(result.total / pageSize));
        if (page > lastPage) setPage(lastPage);
        setQuotations([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inquiries');
      setRows([]);
      setQuotations([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [jwtToken, tab, page, pageSize, statusFilter, cableType, search, dateFrom, dateTo]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const refresh = () => {
      void reload();
      void refreshKpis();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('portal-inquiry-changed', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('portal-inquiry-changed', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload, refreshKpis]);

  const inquiryRows: CustomerInquiryListRow[] = useMemo(() => {
    return rows.map(buildCustomerInquiryListRow);
  }, [rows]);

  const quotationRows: CustomerQuotationListRow[] = useMemo(() => {
    return quotations.map((quotation) => sanitizeCustomerQuotationListItem(quotation));
  }, [quotations]);

  const expandedInquiry = rows.find((row) => row.id === expandedId) || null;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const filtersActive = Boolean(statusFilter || searchInput || cableType || dateFrom || dateTo);

  const openInquiry = (id: string, detailTab?: 'quotation') => {
    rememberCustomerList(location.pathname, { page, pageSize, statusFilter, search, cableType, dateFrom, dateTo });
    navigate(customerInquiryDetailPath(id), detailTab ? { state: { tab: detailTab } } : undefined);
  };

  const handleCreate = async () => {
    if (!jwtToken) return;
    setCreating(true);
    setError(null);
    try {
      const inquiry = await createCustomerInquiry(jwtToken, currentUser);
      navigate(customerInquiryDetailPath(inquiry.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create inquiry');
    } finally {
      setCreating(false);
    }
  };

  const handleKpi = (bucket: string) => {
    setPage(1);
    setSelectedIds(new Set());
    setExpandedId(null);
    setStatusFilter(bucket);
  };

  const clearFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatusFilter('');
    setCableType('');
    setDateFrom('');
    setDateTo('');
    setPage(1);
    setFilterDrawerOpen(false);
  };

  const handleExportCsv = () => {
    const csv = exportInquiryListCsv(inquiryRows);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inquiries-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportQuotationsExcel = () => {
    void exportRowsToExcel('quotations', 'Quotations', quotationRows, [
      { header: 'Quotation #', value: (row) => row.quotationNumber, width: 22 },
      { header: 'Version', value: (row) => row.versionLabel, width: 10 },
      { header: 'Inquiry #', value: (row) => row.inquiryNumber, width: 22 },
      { header: 'Project', value: (row) => row.projectName, width: 30 },
      { header: 'Issued Date', value: (row) => row.issuedDate, width: 14 },
      { header: 'Valid Until', value: (row) => row.validUntil, width: 14 },
      { header: 'Status', value: (row) => row.statusLabel, width: 16 },
      { header: 'Total', value: (row) => row.totalLabel, width: 18 },
      { header: 'Currency', value: (row) => row.currency, width: 10 },
    ]).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Export failed'));
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const visibleIds = tab === 'inquiries' ? inquiryRows.map((row) => row.id) : quotationRows.map((row) => row.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const runAction = (action: CustomerInquiryRowAction, inquiryId: string) => {
    setMenuId(null);
    if (action === 'copy') {
      if (!jwtToken) return;
      void copyCommercialInquiry(jwtToken, inquiryId)
        .then((copied) => navigate(customerInquiryDetailPath(copied.id)))
        .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Copy failed'));
      return;
    }
    if (action === 'view' || action === 'edit' || action === 'continue' || action === 'view_quotation' || action === 'download_pdf') {
      openInquiry(inquiryId);
    }
  };

  const filterControls = (
    <div
      className={`grid grid-cols-1 sm:grid-cols-2 gap-2 ${
        tab === 'inquiries'
          ? 'xl:grid-cols-[minmax(0,1.6fr)_9rem_9rem_minmax(0,1.1fr)]'
          : 'xl:grid-cols-[minmax(0,1.6fr)_10rem_minmax(0,1.1fr)]'
      }`}
    >
      <div className="relative">
        <Search className="h-4 w-4 absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <Input
          value={searchInput}
          onChange={(e) => {
            setPage(1);
            setSearchInput(e.target.value);
          }}
          placeholder={tab === 'quotations' ? CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER : CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER}
          className="ps-9 text-xs h-10"
        />
      </div>
      <Select
        value={statusFilter}
        onChange={(e) => {
          setPage(1);
          setStatusFilter(e.target.value);
        }}
        className="text-xs h-10"
        aria-label="Status"
      >
        {(tab === 'quotations' ? CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS : CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS).map((option) => (
          <option key={option.value || 'all'} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      {tab === 'inquiries' && (
      <Select
        value={cableType}
        onChange={(e) => {
          setPage(1);
          setCableType(e.target.value);
        }}
        className="text-xs h-10"
        aria-label="Cable Type"
      >
        {CUSTOMER_CABLE_TYPE_FILTERS.map((option) => (
          <option key={option.value || 'all-type'} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      )}
      <div className="flex items-center gap-2 min-w-0">
        <Input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setPage(1);
            setDateFrom(e.target.value);
          }}
          className="text-xs h-10"
          aria-label="From date"
        />
        <span className="text-slate-400 text-xs shrink-0">→</span>
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setPage(1);
            setDateTo(e.target.value);
          }}
          className="text-xs h-10"
          aria-label="To date"
        />
      </div>
    </div>
  );

  const activeKpis = tab === 'quotations' ? quotationKpis : inquiryKpis;
  const activeCards = tab === 'quotations' ? QUOTATION_KPI_CARDS : INQUIRY_KPI_CARDS;

  return (
    <div className="space-y-4">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Inquiry / Quotation' }]}
        title="Inquiry / Quotation"
        subtitle="Create new inquiries, track your quotations and request updates."
        actions={
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-none text-[13px] font-semibold bg-brand-500 text-white hover:bg-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-500/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
          >
            <Plus className="h-4 w-4" />
            <span>{creating ? 'Creating…' : 'New Inquiry'}</span>
          </button>
        }
      />

      <div className="min-w-0 overflow-hidden space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-1">
          <div className="flex items-center gap-2" role="tablist">
            {(['inquiries', 'quotations'] as const).map((id) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setTab(id);
                    setPage(1);
                    setSelectedIds(new Set());
                    setExpandedId(null);
                    setStatusFilter('');
                    setCableType('');
                    if (id === 'inquiries') {
                      if (location.pathname === '/customer/quotations') {
                        navigate('/customer/inquiries', { replace: true });
                      }
                    } else if (id === 'quotations') {
                      if (location.pathname !== '/customer/quotations') {
                        navigate('/customer/quotations', { replace: true });
                      }
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-4 py-2.5 -mb-px text-sm font-semibold border-b-2 transition-colors ${
                    active
                      ? 'border-accent-500 text-brand-500 font-bold bg-transparent'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>{id === 'inquiries' ? 'Inquiries' : 'Quotations'}</span>
                  <span className="text-xs font-normal text-slate-400">
                    ({id === 'inquiries' ? inquiryKpis.total : quotationKpis.total})
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <Button
              className="lg:hidden"
              variant="secondary"
              size="sm"
              leadingIcon={Filter}
              onClick={() => setFilterDrawerOpen(true)}
            >
              Filters
            </Button>
            <div className="inline-flex items-center rounded-none border border-slate-200 p-0.5 bg-slate-50">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`px-2.5 py-1.5 rounded-none text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  viewMode === 'cards'
                    ? 'bg-white text-brand-600 shadow-2xs font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                aria-label="Cards view"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-2.5 py-1.5 rounded-none text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  viewMode === 'table'
                    ? 'bg-white text-brand-600 shadow-2xs font-bold'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                aria-label="Table view"
              >
                <List className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Table</span>
              </button>
            </div>
            <button
              type="button"
              disabled={creating}
              onClick={() => void handleCreate()}
              className="sm:hidden inline-flex items-center gap-1 h-8 px-3 rounded-none text-xs font-semibold bg-brand-500 text-white hover:bg-brand-600"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{creating ? 'Creating…' : 'New'}</span>
            </button>
          </div>
        </div>

        <div className="rounded-none border border-slate-200 bg-white p-3.5 shadow-sm hidden lg:block">
          <div>{filterControls}</div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              {tab === 'inquiries' && inquiryRows.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-slate-200 bg-white text-slate-700 font-semibold text-xs hover:bg-slate-50 transition-colors shadow-2xs"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" />
                  <span>Export CSV</span>
                </button>
              )}
              {tab === 'quotations' && quotationRows.length > 0 && (
                <button
                  type="button"
                  onClick={handleExportQuotationsExcel}
                  data-testid="quotations-export-excel"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-none border border-emerald-200 bg-emerald-50 text-emerald-800 font-semibold text-xs hover:bg-emerald-100 transition-colors shadow-2xs"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Export Excel</span>
                </button>
              )}
            </div>
            {filtersActive ? (
              <button
                type="button"
                onClick={clearFilters}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        </div>

        <CustomerListKpiStrip
          cards={activeCards}
          total={activeKpis.total}
          buckets={activeKpis.buckets}
          selected={statusFilter}
          onSelect={handleKpi}
        />

        {error && !loading && (
          <div className="flex items-center gap-2 rounded-none border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <div className="rounded-none border border-slate-200 bg-white shadow-sm overflow-hidden">
          {loading && (
            <div className="flex flex-col items-center py-14 text-slate-500">
              <Loader2 className="h-7 w-7 animate-spin mb-2 text-brand-500" />
              <p className="text-sm">{tab === 'quotations' ? 'Loading quotations…' : 'Loading inquiries…'}</p>
            </div>
          )}

          {!loading && tab === 'inquiries' && inquiryRows.length === 0 && (
            <div className="py-14 px-4 text-center">
              <div className="mx-auto h-11 w-11 rounded-none bg-slate-100 flex items-center justify-center text-slate-400 mb-3">
                <Inbox className="h-5 w-5" />
              </div>
              <p className="text-sm font-semibold text-slate-800">No inquiries yet</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                {filtersActive
                  ? 'Try clearing your search or status filters.'
                  : 'Start your first cable inquiry and our team will guide you through the process.'}
              </p>
              {!filtersActive && (
                <Button className="mt-4" variant="primary" size="sm" leadingIcon={Plus} onClick={() => void handleCreate()}>
                  New Inquiry
                </Button>
              )}
            </div>
          )}

          {!loading && tab === 'quotations' && quotationRows.length === 0 && (
            <div className="py-14 px-4 text-center">
              <p className="text-sm font-semibold text-slate-800">No quotations available yet.</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
                Quotations will appear here once your inquiry has completed the required process.
              </p>
            </div>
          )}

          {!loading && tab === 'inquiries' && inquiryRows.length > 0 && (
            <>
              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
                  {inquiryRows.map((row) => {
                    const inquiry = rows.find((item) => item.id === row.id);
                    return (
                      <div
                        key={row.id}
                        className="rounded-none border border-slate-200 bg-white p-4 shadow-sm hover:border-slate-300 transition-all flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                            <div className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(row.id)}
                                onChange={() => toggleSelected(row.id)}
                                aria-label={`Select ${row.inquiryNumber}`}
                                className="rounded-none border-slate-300 text-brand-600 focus:ring-brand-500"
                              />
                              <button
                                type="button"
                                className="font-mono font-bold text-sm text-brand-600 hover:text-brand-700 hover:underline"
                                onClick={() => openInquiry(row.id)}
                              >
                                {row.inquiryNumber}
                              </button>
                              <span className="rounded-none bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                                {row.versionLabel}
                              </span>
                            </div>
                            <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
                          </div>
                          <div className="space-y-1.5">
                            <p className="font-bold text-sm text-slate-800 truncate" title={row.projectName}>
                              {row.projectName}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                              {row.cableType && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-none bg-slate-100 text-slate-700 font-medium text-[11.5px]">
                                  {row.cableType}
                                </span>
                              )}
                              {row.application && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-none bg-slate-100 text-slate-700 font-medium text-[11.5px]">
                                  {row.application}
                                </span>
                              )}
                              <span className="font-semibold text-slate-700">{row.quantityLabel}</span>
                            </div>
                            <p className="text-[11px] text-slate-400 pt-1">
                              Created {row.createdDate} · Updated {row.lastUpdated}
                            </p>
                          </div>
                        </div>
                        <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openInquiry(row.id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-none text-xs font-semibold bg-brand-50 text-brand-700 hover:bg-brand-100 transition-colors"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>View</span>
                            </button>
                            {row.actions.includes('continue') && (
                              <button
                                type="button"
                                onClick={() => openInquiry(row.id)}
                                className="inline-flex items-center px-2.5 py-1.5 rounded-none text-xs font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
                              >
                                Continue
                              </button>
                            )}
                            {row.actions.includes('view_quotation') && (
                              <button
                                type="button"
                                onClick={() => openInquiry(row.id, 'quotation')}
                                className="inline-flex items-center px-2.5 py-1.5 rounded-none text-xs font-semibold border border-brand-200 text-brand-700 bg-brand-50/50 hover:bg-brand-50 transition-colors"
                              >
                                Quotation
                              </button>
                            )}
                          </div>
                          <RowActions
                            actions={row.actions}
                            open={menuId === row.id}
                            menuRef={menuId === row.id ? menuRef : undefined}
                            onView={() => openInquiry(row.id)}
                            onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                            onAction={(action) => runAction(action, row.id)}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[860px]">
                    <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wide text-[11px]">
                      <tr>
                        <th className="px-3 py-3 w-10">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={() => {
                              if (allSelected) setSelectedIds(new Set());
                              else setSelectedIds(new Set(visibleIds));
                            }}
                            aria-label="Select all inquiries on this page"
                          />
                        </th>
                        <th className="px-3 py-3">Inquiry No.</th>
                        <th className="px-3 py-3">Created Date</th>
                        <th className="px-3 py-3">Project Name / Reference</th>
                        <th className="px-3 py-3">Cable Type</th>
                        <th className="px-3 py-3">Application</th>
                        <th className="px-3 py-3">Quantity</th>
                        <th className="px-3 py-3">Status</th>
                        <th className="px-3 py-3">Last Updated</th>
                        <th className="px-3 py-3 text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {inquiryRows.map((row) => {
                        const inquiry = rows.find((item) => item.id === row.id);
                        return (
                          <React.Fragment key={row.id}>
                            <tr className={`hover:bg-brand-50/40 ${expandedId === row.id ? 'bg-brand-50/30' : ''}`}>
                              <td className="px-3 py-3">
                                <input
                                  type="checkbox"
                                  checked={selectedIds.has(row.id)}
                                  onChange={() => toggleSelected(row.id)}
                                  aria-label={`Select ${row.inquiryNumber}`}
                                />
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap">
                                <span className="inline-flex items-center gap-1">
                                <InquiryVersionExpander
                                  expanded={expandedId === row.id}
                                  inquiryNumber={row.inquiryNumber}
                                  hasEarlierVersions={Boolean(inquiry && inquiryHasEarlierVersions(inquiry))}
                                  onToggle={() => setExpandedId((id) => (id === row.id ? null : row.id))}
                                />
                                <button
                                  type="button"
                                  className="font-mono font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                                  title={`Open ${row.inquiryNumber}`}
                                  onClick={() => openInquiry(row.id)}
                                >
                                  {row.inquiryNumber}{' '}
                                  <span className="ms-1 rounded-none bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                                    {row.versionLabel}
                                  </span>
                                </button>
                                </span>
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap text-slate-600">{row.createdDate}</td>
                              <td className="px-3 py-3 text-slate-700 max-w-[12rem] truncate" title={row.projectName}>
                                {row.projectName}
                              </td>
                              <td className="px-3 py-3 text-slate-700">{row.cableType}</td>
                              <td className="px-3 py-3">{row.application}</td>
                              <td className="px-3 py-3 whitespace-nowrap">{row.quantityLabel}</td>
                              <td className="px-3 py-3">
                                <InquiryStatusBadge label={row.statusLabel} tone={row.statusTone} detail={row.statusDetail} />
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap text-slate-500">{row.lastUpdated}</td>
                              <td className="px-3 py-3">
                                <RowActions
                                  actions={row.actions}
                                  open={menuId === row.id}
                                  menuRef={menuId === row.id ? menuRef : undefined}
                                  onView={() => openInquiry(row.id)}
                                  onToggleMenu={() => setMenuId((id) => (id === row.id ? null : row.id))}
                                  onAction={(action) => runAction(action, row.id)}
                                />
                              </td>
                            </tr>
                            {expandedId === row.id && inquiry ? (
                              <tr>
                                <td colSpan={10} className="bg-slate-50/70 p-0">
                                  {inquiryHasEarlierVersions(inquiry) && (
                                    <InquiryVersionRows token={jwtToken} inquiryId={inquiry.id} onOpen={(versionId) => openInquiry(versionId)} />
                                  )}
                                  <InquiryExpandPanel
                                    inquiry={inquiry}
                                    onOpen={() => openInquiry(inquiry.id)}
                                    onCopy={() => runAction('copy', inquiry.id)}
                                  />
                                </td>
                              </tr>
                            ) : null}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {!loading && tab === 'quotations' && quotationRows.length > 0 && (
            <>
              {viewMode === 'cards' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 p-4">
                  {quotationRows.map((row) => (
                    <div
                      key={row.id}
                      className="rounded-none border border-slate-200 bg-white p-4 shadow-sm hover:border-slate-300 transition-all flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(row.id)}
                              onChange={() => toggleSelected(row.id)}
                              className="rounded-none border-slate-300 text-brand-600 focus:ring-brand-500"
                            />
                            <button
                              type="button"
                              className="font-mono font-bold text-sm text-brand-600 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                              title={`Open ${row.quotationNumber}`}
                              onClick={() => openInquiry(row.inquiryId, 'quotation')}
                            >
                              {row.quotationNumber}
                            </button>
                            <span className="rounded-none bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{row.versionLabel}</span>
                          </div>
                          <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
                        </div>
                        <div className="space-y-1.5">
                          <p className="font-bold text-sm text-slate-800 truncate">{row.projectName}</p>
                          <p className="text-xs text-slate-500 font-mono">
                            Ref:{' '}
                            <button
                              type="button"
                              className="font-mono text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                              title={`Open ${row.inquiryNumber}`}
                              onClick={() => openInquiry(row.inquiryId)}
                            >
                              {row.inquiryNumber}
                            </button>
                          </p>
                          <div className="text-[11px] text-slate-400 space-y-0.5 pt-1">
                            <p>Issued: {row.issuedDate}</p>
                            <p>Valid until: {row.validUntil}</p>
                          </div>
                          <p className="mt-2 text-xl font-bold font-display text-slate-900">{row.totalLabel}</p>
                        </div>
                      </div>
                      <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => openInquiry(row.inquiryId, 'quotation')}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-none text-xs font-semibold bg-brand-500 text-white hover:bg-brand-600 transition-colors shadow-2xs"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View Quotation</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs min-w-[760px]">
                    <thead className="bg-slate-50 text-slate-500 font-bold uppercase tracking-wide text-[11px]">
                      <tr>
                        <th className="px-3 py-3 w-10">
                          <input
                            type="checkbox"
                            checked={allSelected}
                            onChange={() => {
                              if (allSelected) setSelectedIds(new Set());
                              else setSelectedIds(new Set(visibleIds));
                            }}
                            aria-label="Select all quotations on this page"
                          />
                        </th>
                        <th className="px-3 py-3">Quotation No.</th>
                        <th className="px-3 py-3">Inquiry No.</th>
                        <th className="px-3 py-3">Project</th>
                        <th className="px-3 py-3">Issued</th>
                        <th className="px-3 py-3">Valid Until</th>
                        <th className="px-3 py-3">Total</th>
                        <th className="px-3 py-3">Status</th>
                        <th className="px-3 py-3 text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {quotationRows.map((row) => (
                        <tr key={row.id} className="hover:bg-brand-50/40">
                          <td className="px-3 py-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(row.id)}
                              onChange={() => toggleSelected(row.id)}
                            />
                          </td>
                          <td className="px-3 py-3 font-mono font-semibold text-brand-700 whitespace-nowrap">
                            {/* Item 3: the number is the primary link into that quotation's inquiry. */}
                            <button
                              type="button"
                              className="font-mono font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                              title={`Open ${row.quotationNumber}`}
                              onClick={() => openInquiry(row.inquiryId, 'quotation')}
                            >
                              {row.quotationNumber}
                            </button>
                            <span className="ms-1.5 rounded-none bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">{row.versionLabel}</span>
                          </td>
                          <td className="px-3 py-3 font-mono">
                            <button
                              type="button"
                              className="font-mono text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500"
                              title={`Open ${row.inquiryNumber}`}
                              onClick={() => openInquiry(row.inquiryId)}
                            >
                              {row.inquiryNumber}
                            </button>
                          </td>
                          <td className="px-3 py-3 text-slate-700">{row.projectName}</td>
                          <td className="px-3 py-3 whitespace-nowrap">{row.issuedDate}</td>
                          <td className="px-3 py-3 whitespace-nowrap">{row.validUntil}</td>
                          <td className="px-3 py-3 whitespace-nowrap">{row.totalLabel}</td>
                          <td className="px-3 py-3">
                            <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex justify-end gap-1">
                              <IconButton label="View quotation" onClick={() => openInquiry(row.inquiryId, 'quotation')}>
                                <Eye className="h-4 w-4" />
                              </IconButton>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {!loading && (tab === 'inquiries' ? inquiryRows.length > 0 : quotationRows.length > 0) && (
            <div className="px-5 py-3.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-500">
              <p className="font-medium text-slate-600">
                {tab === 'quotations'
                  ? `Showing ${quotationRows.length} quotation${quotationRows.length === 1 ? '' : 's'}`
                  : `Showing ${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total} inquiries`}
              </p>
              {tab === 'inquiries' && (
                <div className="flex items-center gap-4">
                  <label className="flex items-center gap-2 font-medium text-slate-600">
                    Rows per page
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPage(1);
                        setPageSize(Number(e.target.value));
                      }}
                      className="border border-slate-200 rounded-none px-2.5 py-1 text-xs bg-white text-slate-800 focus:outline-none focus:border-brand-500"
                    >
                      {[5, 10, 25].map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-none border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors shadow-2xs"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      aria-label="Previous page"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <span className="min-w-[2.5rem] text-center font-bold text-brand-700">{page}</span>
                    <button
                      type="button"
                      className="h-8 w-8 inline-flex items-center justify-center rounded-none border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition-colors shadow-2xs"
                      disabled={page >= pageCount}
                      onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                      aria-label="Next page"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <Drawer
        open={filterDrawerOpen}
        onClose={() => setFilterDrawerOpen(false)}
        title="Filters"
        footer={
          <div className="flex w-full justify-between gap-2">
            <Button variant="tertiary" size="sm" onClick={clearFilters}>
              Clear
            </Button>
            <Button variant="primary" size="sm" onClick={() => setFilterDrawerOpen(false)}>
              Apply
            </Button>
          </div>
        }
      >
        {filterControls}
      </Drawer>
    </div>
  );
};

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="h-8 w-8 inline-flex items-center justify-center rounded-none text-slate-500 hover:bg-brand-50 hover:text-brand-700"
    >
      {children}
    </button>
  );
}

function RowActions({
  actions,
  open,
  menuRef,
  onView,
  onToggleMenu,
  onAction,
}: {
  actions: CustomerInquiryRowAction[];
  open: boolean;
  menuRef?: React.Ref<HTMLDivElement>;
  onView: () => void;
  onToggleMenu: () => void;
  onAction: (action: CustomerInquiryRowAction) => void;
}) {
  const extra = actions.filter((action) => action !== 'view' && action !== 'download_pdf');
  return (
    <div className="relative flex justify-end gap-0.5" ref={menuRef}>
      <IconButton label="View inquiry" onClick={onView}>
        <Eye className="h-4 w-4" />
      </IconButton>
      {extra.length > 0 && (
        <>
          <IconButton label="More actions" onClick={onToggleMenu}>
            <MoreHorizontal className="h-4 w-4" />
          </IconButton>
          {open && (
            <div className="absolute end-0 top-9 z-20 min-w-[11rem] rounded-none border border-slate-200 bg-white py-1 shadow-lg">
              {extra.includes('edit') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('edit')}>
                  Edit
                </button>
              )}
              {extra.includes('continue') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('continue')}>
                  Continue Inquiry
                </button>
              )}
              {extra.includes('copy') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('copy')}>
                  Copy as new draft
                </button>
              )}
              {extra.includes('view_quotation') && (
                <button type="button" className="w-full text-start px-3 py-2 text-xs hover:bg-slate-50" onClick={() => onAction('view_quotation')}>
                  View Quotation
                </button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function InquiryExpandPanel({
  inquiry,
  onOpen,
  onCopy,
}: {
  inquiry: CommercialInquiryDto;
  onOpen: () => void;
  onCopy: () => void;
}) {
  const timeline = customerInquiryTimelineState(inquiry.status);
  const lines = inquiry.lines || [];
  const canEdit = portalInquiryEditable(inquiry);
  const destination = customerInquiryDestination(inquiry);
  const quotation = inquiry.quotations?.[0];
  const panelBucket = inquiryKpiBucketOf({
    status: inquiry.status,
    isCurrent: inquiry.isCurrent !== false,
    commercialMetadata: inquiry.commercialMetadata,
  });

  return (
    <div className="m-3 rounded-none border border-slate-200 bg-white p-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="h-4 w-4 text-brand-600 shrink-0" />
          <p className="font-mono font-bold text-brand-800">{displayInquiryNumber(inquiry)}</p>
          <Badge tone="neutral">{portalVersionLabel(inquiry.versionNo)}</Badge>
          <InquiryStatusBadge
            label={inquiryKpiBucketLabel(panelBucket)}
            tone={inquiryBucketTone(panelBucket)}
            detail={portalCanceledSubtitle(inquiry.commercialMetadata)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={onCopy}>
            Copy
          </Button>
          {canEdit && (
            <Button variant="secondary" size="sm" onClick={onOpen}>
              Edit
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={onOpen}>
            Open
          </Button>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
        <ExpandField label="Project Name" value={inquiry.projectName || '—'} />
        <ExpandField label="Customer Reference" value={inquiry.customerReference || '—'} />
        <ExpandField label="Destination" value={destination} />
        <ExpandField label="Required Quotation Date" value={formatCustomerListDate(inquiry.requestedDeliveryDate)} />
        <ExpandField label="Remarks" value={inquiry.notes || '—'} className="sm:col-span-2" />
      </div>

      <ol className="flex flex-wrap items-center gap-2 text-[11px]">
        {timeline.map((step, index) => (
          <li key={step.id} className="flex items-center gap-2">
            {index > 0 && <span className="text-slate-300">—</span>}
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 font-semibold ${
                step.state === 'complete'
                  ? 'bg-brand-50 text-brand-700'
                  : step.state === 'current'
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 text-slate-400'
              }`}
            >
              {step.label}
            </span>
          </li>
        ))}
      </ol>

      {quotation?.quotationNumber ? (
        <p className="text-xs text-slate-600">
          Quotation <span className="font-mono font-semibold">{quotationRef(quotation as never)}</span>
        </p>
      ) : null}

      <div>
        <p className="text-xs font-bold text-slate-700 mb-2">Cable Items ({lines.length})</p>
        {lines.length === 0 ? (
          <p className="text-xs text-slate-500">No cable lines yet. Open the inquiry to add a cable configuration.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="text-start py-1.5 pr-3 font-semibold">#</th>
                  <th className="text-start py-1.5 pr-3 font-semibold">Product Description</th>
                  <th className="text-start py-1.5 pr-3 font-semibold">Quantity</th>
                  <th className="text-start py-1.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3">{line.lineNumber}</td>
                    <td className="py-2 pr-3 text-slate-800">{line.cableDescription || '—'}</td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatCustomerQuantityMeters(lineQuantityMeters(line))}</td>
                    <td className="py-2">
                      <Badge tone={customerFacingInquiryStatusTone(line.status || 'DRAFT')}>
                        {customerFacingLineStatusLabel(line.status)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function InquiryStatusBadge({
  label,
  tone,
  detail,
}: {
  label: string;
  tone: BadgeTone;
  detail?: string | null;
}) {
  return (
    <span className="inline-flex flex-col items-start gap-0.5" title={detail ? `${label} · ${detail}` : undefined}>
      <Badge tone={tone}>{label}</Badge>
      {detail ? <span className="text-[10px] leading-tight text-slate-500">{detail}</span> : null}
    </span>
  );
}

function ExpandField({ label, value, className = '' }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <p className="text-slate-400">{label}</p>
      <p className="text-slate-800 font-medium mt-0.5">{value}</p>
    </div>
  );
}
