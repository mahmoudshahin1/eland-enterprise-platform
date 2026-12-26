import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { rememberCustomerList, shouldRestoreCustomerList, readCustomerList } from './customerListMemory';
import { useAuth } from '../../context/AuthContext';
import {
  copyCommercialInquiry,
  fetchCommercialInquiries,
  fetchCommercialQuotations,
  type CommercialInquiryDto,
  type CommercialQuotationListDto,
} from '../../services/commercialInquiryApiService';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { createCustomerInquiry } from '../../services/customerInquiryCreation';
import { useCustomerListKpis } from './useCustomerListKpis';
import {
  buildCustomerInquiryListRow,
  customerStatusFilterFromLegacyCode,
  exportInquiryListCsv,
  sanitizeCustomerQuotationListItem,
  type CustomerInquiryListRow,
  type CustomerInquiryRowAction,
  type CustomerInquiryWorkspaceTab,
  type CustomerQuotationListRow,
} from './customerInquiryListPresentation';
import { exportRowsToExcel } from '../../utils/exportRowsToExcel';

export interface CustomerInquiryListProps {
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
  initialSearch?: string;
  onInitialSearchConsumed?: () => void;
}

/**
 * The customer inquiry / quotation register's state, loading and actions (split out of
 * CustomerInquiryList.tsx, item 10.6). The page component only renders what this returns.
 */
export function useCustomerInquiryList({
  initialStatus,
  onInitialStatusConsumed,
  initialSearch,
  onInitialSearchConsumed,
}: CustomerInquiryListProps) {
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

  const handleExportInquiriesExcel = () => {
    void exportRowsToExcel('inquiries', 'Inquiries', inquiryRows, [
      { header: 'Inquiry No.', value: (row) => row.inquiryNumber, width: 22 },
      { header: 'Created Date', value: (row) => row.createdDate, width: 14 },
      { header: 'Project Name/Reference', value: (row) => row.projectName, width: 30 },
      { header: 'Cable Type', value: (row) => row.cableType, width: 18 },
      { header: 'Application', value: (row) => row.application, width: 18 },
      { header: 'Quantity', value: (row) => row.quantityLabel, width: 14 },
      { header: 'Status', value: (row) => row.statusLabel, width: 16 },
      { header: 'Last Updated', value: (row) => row.lastUpdated, width: 14 },
    ]).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Export failed'));
  };

  const handleExportQuotationsExcel = () => {
    void exportRowsToExcel('quotations', 'Quotations', quotationRows, [
      { header: 'Quotation #', value: (row) => row.quotationNumber, width: 22 },
      { header: 'Version', value: (row) => row.versionLabel, width: 16 },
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


  const switchTab = (id: CustomerInquiryWorkspaceTab) => {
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
  };

  return {
    jwtToken,
    tab,
    rows,
    total,
    page,
    setPage,
    pageSize,
    setPageSize,
    loading,
    creating,
    error,
    statusFilter,
    setStatusFilter,
    searchInput,
    setSearchInput,
    cableType,
    setCableType,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    selectedIds,
    setSelectedIds,
    expandedId,
    setExpandedId,
    menuId,
    setMenuId,
    filterDrawerOpen,
    setFilterDrawerOpen,
    menuRef,
    inquiryKpis,
    quotationKpis,
    inquiryRows,
    quotationRows,
    expandedInquiry,
    pageCount,
    filtersActive,
    openInquiry,
    handleCreate,
    handleKpi,
    clearFilters,
    handleExportCsv,
    handleExportInquiriesExcel,
    handleExportQuotationsExcel,
    toggleSelected,
    visibleIds,
    allSelected,
    runAction,
    switchTab,
  };
}

export type CustomerInquiryListState = ReturnType<typeof useCustomerInquiryList>;
