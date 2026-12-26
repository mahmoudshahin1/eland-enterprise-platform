import { csvSafeText } from '../../domain/csvCell';
import { InquiryVersionExpander, InquiryVersionRows } from './InquiryVersionRows';
import { quotationRef } from '../../domain/documentNumbers';
import { DRAFT_OFFER_NUMBER_LABEL, isOfferIssued, realQuotationNumber } from '../../domain/quotationDraftNumber';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { inquiryRowStage } from './inquiryCardLead';
import { inquiryVersionValue } from './inquiryVersionValue';
import { inquiryHasEarlierVersions, inquiryVersionLabel } from '../../domain/inquiryVersioning';
import { offerStatusLabel } from '../../domain/inquiryPortalLifecycle';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Filter,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import {
  CommercialInquiryDto,
  fetchCommercialInquiries,
  fetchInquiryFieldDefinitions,
  formatInquiryStatus,
  InquiryListQuery,
} from '../../services/commercialInquiryApiService';
import {
  INQUIRY_LIST_COLUMNS,
  applyPlatformFieldOverrides,
  loadListColumnPreference,
  saveListColumnPreference,
  visibleFieldsForUser,
} from '../../services/inquiryFieldManifest';
import { StatCard } from '../ui/StatCard';
import { StatusBadge } from '../ui/Badge';
import { commercialListWording } from './commercialListWording';

interface CommercialInquiryListProps {
  onOpen: (id: string) => void;
  onNew: () => void;
  refreshKey?: number;
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
}

/** Item 9.5: figure columns are right-aligned in tabular digits. */
function isFigureColumn(col: { id: string; dataType?: string }): boolean {
  // The version column holds a label such as "V2 · Current", so it is text, not a figure.
  if (col.id === 'versionNo') return false;
  return col.dataType === 'number' || col.id === 'lineCount' || col.id === 'estimatedValue';
}

export const CommercialInquiryList: React.FC<CommercialInquiryListProps> = ({
  onOpen,
  onNew,
  refreshKey = 0,
  initialStatus,
  onInitialStatusConsumed,
}) => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const isCustomer = currentUser?.userType === 'customer';
  const wording = commercialListWording(isCustomer);
  const columnLabel = (col: { id: string; label: string }) => (col.id === 'inquiryNumber' && wording.numberColumn) || col.label;
  const canCreate = isCustomer || hasPermission('salesQuotations');
  const canExport = hasPermission('salesQuotations') || hasPermission('reportsAnalytics') || isCustomer;

  const [rows, setRows] = useState<CommercialInquiryDto[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showColumns, setShowColumns] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const toggleExpanded = (id: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [kpiCounts, setKpiCounts] = useState({
    open: 0,
    submitted: 0,
    underReview: 0,
    closed: 0,
  });

  const prefUserId = currentUser?.id;
  const [columnPref, setColumnPref] = useState(() => loadListColumnPreference(prefUserId));
  const [platformListFields, setPlatformListFields] = useState(INQUIRY_LIST_COLUMNS);
  const [filters, setFilters] = useState<InquiryListQuery>({
    q: '',
    status: initialStatus || '',
    dateFrom: '',
    dateTo: '',
    sortBy: 'updatedAt',
    sortDir: 'desc',
  });

  useEffect(() => {
    setColumnPref(loadListColumnPreference(prefUserId));
  }, [prefUserId]);

  useEffect(() => {
    if (!jwtToken) {
      setPlatformListFields(INQUIRY_LIST_COLUMNS);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const defs = await fetchInquiryFieldDefinitions(jwtToken);
        if (cancelled) return;
        setPlatformListFields(applyPlatformFieldOverrides(INQUIRY_LIST_COLUMNS, defs.fields || []));
      } catch {
        if (!cancelled) setPlatformListFields(INQUIRY_LIST_COLUMNS);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [jwtToken]);

  useEffect(() => {
    if (initialStatus) {
      setPage(1);
      setFilters((prev) => ({ ...prev, status: initialStatus }));
      onInitialStatusConsumed?.();
    }
  }, [initialStatus, onInitialStatusConsumed]);

  const visibleColumns = useMemo(
    () => visibleFieldsForUser(platformListFields, columnPref, isCustomer),
    [platformListFields, columnPref, isCustomer]
  );

  // Fetch KPI counts across all user inquiries
  const loadKpis = useCallback(async () => {
    if (!jwtToken) return;
    try {
      const allRes = await fetchCommercialInquiries(jwtToken, { pageSize: 200 });
      const all = allRes.inquiries || [];
      const openCount = all.filter((i) => i.status === 'DRAFT').length;
      const subCount = all.filter((i) => i.status === 'SUBMITTED').length;
      const revCount = all.filter((i) => i.status === 'UNDER_REVIEW').length;
      const closedCount = all.filter(
        (i) => i.status === 'CLOSED' || i.status === 'CANCELLED' || i.status === 'QUOTED'
      ).length;
      setKpiCounts({
        open: openCount,
        submitted: subCount,
        underReview: revCount,
        closed: closedCount,
      });
    } catch {
      // Non-critical KPI fallback
    }
  }, [jwtToken]);

  const load = useCallback(async (quiet = false) => {
    if (!jwtToken) {
      setError('Sign in to load commercial inquiries.');
      setRows([]);
      setTotal(0);
      return;
    }
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const result = await fetchCommercialInquiries(jwtToken, {
        ...filters,
        page,
        pageSize,
        status: filters.status || undefined,
        dateFrom: filters.dateFrom || undefined,
        dateTo: filters.dateTo || undefined,
      });
      setRows(result.inquiries);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inquiries');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, filters, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  useEffect(() => {
    void loadKpis();
  }, [loadKpis, refreshKey]);

  // Live refresh (item 8): the register follows quotations changed by others, quietly (rows stay on screen).
  useLiveRefresh([liveTopics.quotations], () => {
    void load(true);
    void loadKpis();
  }, { enabled: Boolean(jwtToken) });

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  const handleKpiFilter = (targetStatus: string) => {
    setPage(1);
    setFilters((prev) => ({
      ...prev,
      status: prev.status === targetStatus ? '' : targetStatus,
    }));
  };

  const cellValue = (inquiry: CommercialInquiryDto, fieldId: string): string => {
    switch (fieldId) {
      case 'inquiryNumber':
        return inquiry.inquiryNumber;
      case 'versionNo':
        // Item 10.3: the version text comes from the one shared label.
        return inquiryVersionLabel(inquiry).text;
      case 'inquiryDate':
        return new Date(inquiry.inquiryDate).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        });
      case 'customerReference':
        return inquiry.customerReference || '—';
      case 'customerName':
        return inquiry.customerName;
      case 'projectName':
        return inquiry.projectName || '—';
      case 'salesAgent':
        return inquiry.salesAgent || '—';
      case 'status':
        return formatInquiryStatus(inquiry.status);
      case 'offer': {
        // rc7: latest quotation version and its readable state (approved & issued, accepted, draft …).
        const latest = [...(inquiry.quotations || [])].sort((a, b) => (b.versionNo || 0) - (a.versionNo || 0))[0];
        // Item 10.3: the number and version come from the shared document-number helper.
        // Before issue the number is only reserved (or not given yet: "Draft").
        if (!latest) return '—';
        const reservedNumber = realQuotationNumber(latest);
        const ref = quotationRef({ quotationNumber: reservedNumber || DRAFT_OFFER_NUMBER_LABEL, versionNo: latest.versionNo || 1 });
        const note = reservedNumber && !isOfferIssued(latest) ? ' (reserved, not issued)' : '';
        return `${ref}${note} · ${offerStatusLabel(latest)}`;
      }
      case 'currency':
        return inquiry.currency;
      case 'requestedDeliveryDate':
        return inquiry.requestedDeliveryDate
          ? new Date(inquiry.requestedDeliveryDate).toLocaleDateString('en-GB', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })
          : '—';
      case 'quotationOwner':
        return inquiry.quotationOwner || inquiry.createdBy || '—';
      case 'lineCount':
        return String(inquiry.lines?.length || 0);
      case 'estimatedValue': {
        // Item 9.1 / N-P2-17: the register's Value is the offer (selling) total, the same figure the
        // nested version rows and the Versions tab show; no material-cost fallback.
        const value = inquiryVersionValue(inquiry);
        return value == null ? '—' : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
      }
      case 'updatedAt':
        return inquiry.updatedAt
          ? new Date(inquiry.updatedAt).toLocaleDateString('en-GB', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
            })
          : '—';
      case 'modifiedBy':
        return inquiry.modifiedBy || inquiry.createdBy || '—';
      default:
        return '—';
    }
  };

  const exportCsv = () => {
    const header = visibleColumns.map((c) => c.label).join(',');
    const body = rows
      .map((row) =>
        visibleColumns
          .map((c) => `"${csvSafeText(cellValue(row, c.id)).replace(/"/g, '""')}"`)
          .join(',')
      )
      .join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'commercial-inquiries.csv';
    a.click();
  };

  return (
    <div className="space-y-5">
      {/* 1. Header with Title, Subtitle, and Primary CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-brand-800 tracking-tight font-display">
            {wording.title}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {wording.subtitle}
          </p>
        </div>

        {canCreate && (
          <button
            onClick={onNew}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-none bg-[#0050a2] hover:bg-[#3373b5] text-white font-bold text-xs shadow-sm transition-colors"
          >
            <Plus className="h-4 w-4" />
            <span>{wording.newLabel}</span>
          </button>
        )}
      </div>

      {/* 2. KPI Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <StatCard
          icon={FileText}
          label={wording.openKpi}
          value={kpiCounts.open}
          onViewAll={() => handleKpiFilter('DRAFT')}
          viewAllLabel="View all"
          selected={filters.status === 'DRAFT'}
        />
        <StatCard
          icon={Send}
          label="Submitted"
          value={kpiCounts.submitted}
          onViewAll={() => handleKpiFilter('SUBMITTED')}
          viewAllLabel="View all"
          selected={filters.status === 'SUBMITTED'}
        />
        <StatCard
          icon={Clock}
          label="Under Review"
          value={kpiCounts.underReview}
          onViewAll={() => handleKpiFilter('UNDER_REVIEW')}
          viewAllLabel="View all"
          selected={filters.status === 'UNDER_REVIEW'}
        />
        <StatCard
          icon={CheckCircle2}
          label="Closed"
          value={kpiCounts.closed}
          onViewAll={() => handleKpiFilter('CLOSED')}
          viewAllLabel="View all"
          selected={filters.status === 'CLOSED'}
        />
      </div>

      {/* 3. Search & Filter Bar */}
      <div className="eq-panel eq-panel-pad space-y-3">
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={filters.q || ''}
              onChange={(e) => {
                setPage(1);
                setFilters((prev) => ({ ...prev, q: e.target.value }));
              }}
              placeholder={wording.searchPlaceholder}
              className="w-full pl-9 pr-3 py-2 rounded-none border border-slate-200 text-xs placeholder-slate-400 focus:outline-none focus:border-[#0050a2] focus:ring-1 focus:ring-[#0050a2] transition-colors"
            />
          </div>

          {/* Status Dropdown */}
          <div className="w-full lg:w-44">
            <select
              value={filters.status || ''}
              onChange={(e) => {
                setPage(1);
                setFilters((prev) => ({ ...prev, status: e.target.value }));
              }}
              className="w-full py-2 px-3 rounded-none border border-slate-200 text-xs text-slate-700 font-medium focus:outline-none focus:border-[#0050a2] focus:ring-1 focus:ring-[#0050a2]"
            >
              <option value="">All Statuses</option>
              <option value="DRAFT">Open</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="QUOTED">Quotation Generated</option>
              <option value="CANCELLED">Canceled</option>
            </select>
          </div>

          {/* Date Range Inputs */}
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={filters.dateFrom || ''}
              onChange={(e) => {
                setPage(1);
                setFilters((prev) => ({ ...prev, dateFrom: e.target.value }));
              }}
              className="py-2 px-2.5 rounded-none border border-slate-200 text-xs text-slate-700 focus:outline-none focus:border-[#0050a2]"
              title="From date"
            />
            <span className="text-slate-400 text-xs">to</span>
            <input
              type="date"
              value={filters.dateTo || ''}
              onChange={(e) => {
                setPage(1);
                setFilters((prev) => ({ ...prev, dateTo: e.target.value }));
              }}
              className="py-2 px-2.5 rounded-none border border-slate-200 text-xs text-slate-700 focus:outline-none focus:border-[#0050a2]"
              title="To date"
            />
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 ml-auto">
            {canExport && (
              <button
                type="button"
                onClick={exportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-none border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <Download className="h-3.5 w-3.5 text-slate-500" />
                <span>Export</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowColumns((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-none border text-xs font-semibold transition-colors ${
                showColumns
                  ? 'border-[#0050a2] text-[#0050a2] bg-[#eef4fa]'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
            </button>
          </div>
        </div>

        {/* Column Customization Drawer */}
        {showColumns && (
          <div className="bg-slate-50 rounded-none p-3.5 border border-slate-200 text-xs space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold text-slate-800">Column visibility (personal view)</p>
              <button
                type="button"
                onClick={() => {
                  const next = {
                    visibleFieldIds: platformListFields.filter((f) => f.defaultVisible).map((f) => f.id),
                  };
                  setColumnPref(next);
                  saveListColumnPreference(next, prefUserId);
                }}
                className="px-2.5 py-1 rounded-none bg-white border border-slate-200 font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
              >
                Reset to Default
              </button>
            </div>

            <div className="flex flex-wrap gap-4">
              {platformListFields.filter((c) => {
                if (isCustomer && (c.systemProtected || c.customerVisible === false)) return false;
                return true;
              }).map((col) => (
                <label key={col.id} className="flex items-center gap-1.5 cursor-pointer text-slate-700">
                  <input
                    type="checkbox"
                    checked={columnPref.visibleFieldIds.includes(col.id)}
                    onChange={() => {
                      setColumnPref((prev) => {
                        const exists = prev.visibleFieldIds.includes(col.id);
                        const visibleFieldIds = exists
                          ? prev.visibleFieldIds.filter((id) => id !== col.id)
                          : [...prev.visibleFieldIds, col.id];
                        const next = { visibleFieldIds };
                        saveListColumnPreference(next, prefUserId);
                        return next;
                      });
                    }}
                    className="rounded-none border-slate-300 text-[#0050a2] focus:ring-[#0050a2]"
                  />
                  <span>{columnLabel(col)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3.5 rounded-none border border-red-200 bg-red-50 text-red-800 text-xs flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600" />
          <span>{error}</span>
        </div>
      )}

      {/* 4. Inquiry Register Data Table */}
      <div className="eq-panel overflow-hidden">
        {/* Desktop Table View */}
        <div className="overflow-x-auto">
          {/* Item 9.5: the shared calm table (.eq-table); this register adds no table styling of its own. */}
          <table className="eq-table">
            <thead>
              <tr>
                {visibleColumns.map((col) => (
                  <th key={col.id} scope="col" className={isFigureColumn(col) ? 'eq-num' : undefined}>
                    {columnLabel(col)}
                  </th>
                ))}
                <th scope="col" className="eq-num">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={visibleColumns.length + 1} className="py-12 text-center text-slate-400">
                    <div className="inline-flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin text-[#0050a2]" />
                      <span>Loading inquiries…</span>
                    </div>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length + 1} className="py-12 text-center text-slate-500">
                    <p className="font-semibold text-slate-700">{wording.empty}</p>
                    <p className="text-slate-400 text-xs mt-1">
                      {filters.q || filters.status
                        ? 'Try clearing your search or status filters.'
                        : wording.emptyHint}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <React.Fragment key={row.id}>
                  <tr
                    tabIndex={0}
                    // Phase 6: the row opens the inquiry; its own controls (the version expander) keep their action.
                    onClick={(event) => {
                      if (shouldOpenOnRowClick(event)) onOpen(row.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && event.key === 'Enter') onOpen(row.id);
                    }}
                    className={`cursor-pointer hover:bg-[#eef4fa] ${
                      selectedId === row.id ? 'bg-[#eef4fa]' : ''
                    }`}
                  >
                    {visibleColumns.map((col) => (
                      <td key={col.id} className={`whitespace-nowrap ${isFigureColumn(col) ? 'eq-num' : ''}`}>
                        {col.id === 'status' ? (
                          <StatusBadge
                            status={row.status}
                            label={formatInquiryStatus(row.status)}
                            stage={inquiryRowStage(row)}
                          />
                        ) : col.id === 'inquiryNumber' ? (
                          <span className="inline-flex items-center gap-1">
                          {inquiryHasEarlierVersions(row) ? (
                            <InquiryVersionExpander
                              expanded={expandedIds.has(row.id)}
                              inquiryNumber={row.inquiryNumber}
                              onToggle={() => toggleExpanded(row.id)}
                            />
                          ) : (
                            <span className="inline-block h-6 w-6" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpen(row.id);
                            }}
                            className="font-mono font-bold text-[#0050a2] hover:text-[#3373b5] hover:underline"
                            title={`Open ${row.inquiryNumber}`}
                          >
                            {row.inquiryNumber}
                          </button>
                          </span>
                        ) : col.id === 'customerReference' ? (
                          <span className="font-mono font-medium text-slate-700">
                            {cellValue(row, col.id)}
                          </span>
                        ) : (
                          <span className="text-slate-700 font-medium">{cellValue(row, col.id)}</span>
                        )}
                      </td>
                    ))}
                    <td className="eq-num whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(row.id);
                        }}
                        className="p-1.5 rounded-none text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                        title="View Details"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                  {expandedIds.has(row.id) && (
                    <tr>
                      <td colSpan={visibleColumns.length + 1} className="bg-slate-50/70 p-0 ps-10">
                        <InquiryVersionRows token={jwtToken} inquiryId={row.id} onOpen={onOpen} />
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* 5. Pagination Footer */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 text-xs text-slate-600 bg-slate-50/40">
          <div>
            Showing {total > 0 ? (page - 1) * pageSize + 1 : 0} to{' '}
            {Math.min(page * pageSize, total)} of {total} inquiries
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1.5 rounded-none border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none font-medium transition-colors"
              >
                ‹
              </button>
              <span className="px-2 font-semibold text-slate-800">
                {page} / {pageCount}
              </span>
              <button
                type="button"
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                className="px-2.5 py-1.5 rounded-none border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none font-medium transition-colors"
              >
                ›
              </button>
            </div>

            <div className="flex items-center gap-1 text-slate-500">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPage(1);
                  setPageSize(Number(e.target.value));
                }}
                className="py-1 px-2 rounded-none border border-slate-200 bg-white text-xs font-medium focus:outline-none"
              >
                <option value="10">10 / page</option>
                <option value="25">25 / page</option>
                <option value="50">50 / page</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
