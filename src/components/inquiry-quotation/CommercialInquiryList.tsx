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
import { useLocation, useNavigate } from 'react-router-dom';
import { INTERNAL_HOME_PATH, V2_INTERNAL_HOME_PATH } from '../../app/shellRoutes';
import { StatCard } from '../ui/StatCard';
import { StatusBadge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { PageHeader } from '../ui/PageHeader';
import { RowNumber } from '../ui/Row';
import { rowTone, type RowTone } from '../ui/rowTone';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { commercialListWording } from './commercialListWording';
import { registerColumns } from './registerColumns';

interface CommercialInquiryListProps {
  onOpen: (id: string) => void;
  onNew: () => void;
  refreshKey?: number;
  initialStatus?: string;
  onInitialStatusConsumed?: () => void;
  /** False while it waits, mounted, behind an open record: the page then has that record's own way back, not this one's. */
  shown?: boolean;
}

/** Item 9.5: figure columns are right-aligned in tabular digits. */
function isFigureColumn(col: { id: string; dataType?: string }): boolean {
  // The version column holds a label such as "V2 · Current", so it is text, not a figure.
  if (col.id === 'versionNo') return false;
  return col.dataType === 'number' || col.id === 'lineCount' || col.id === 'estimatedValue';
}

/** Columns that hold names and long text: they take the room and wrap; every other cell stays on one line. */
const WRAPPING = new Set(['customerName', 'projectName', 'quotationOwner', 'salesAgent', 'modifiedBy', 'updatedAt', 'offer', 'customerReference']);

/** The register's rows say only where the record stands: its list answers nothing about late or returned. */
function registerRowTone(status: string): RowTone {
  return rowTone({ active: status === 'SUBMITTED' || status === 'UNDER_REVIEW', done: status === 'QUOTED' });
}

export const CommercialInquiryList: React.FC<CommercialInquiryListProps> = ({
  onOpen,
  onNew,
  refreshKey = 0,
  initialStatus,
  onInitialStatusConsumed,
  shown = true,
}) => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const homePath = useLocation().pathname.startsWith('/v2/') ? V2_INTERNAL_HOME_PATH : INTERNAL_HOME_PATH;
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

  const tableColumns = useMemo(() => registerColumns(visibleColumns), [visibleColumns]);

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
          .map((c) => `"${cellValue(row, c.id).replace(/"/g, '""')}"`)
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
    <div className="space-y-[18px]">
      <PageHeader
        className="mb-0"
        breadcrumbs={isCustomer || !shown ? undefined : [{ label: 'Home', onClick: () => navigate(homePath) }, { label: wording.title }]}
        title={wording.title}
        description={wording.subtitle}
        actions={
          <>
            {canCreate && (
              <Button leadingIcon={Plus} onClick={onNew}>
                {wording.newLabel}
              </Button>
            )}
            {canExport && (
              <Button variant="secondary" leadingIcon={Download} onClick={exportCsv}>
                Export
              </Button>
            )}
          </>
        }
      />

      {/* 2. KPI Stat Cards */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <StatCard
          icon={FileText}
          turn={0}
          label={wording.openKpi}
          value={kpiCounts.open}
          onViewAll={() => handleKpiFilter('DRAFT')}
          viewAllLabel="View all"
          selected={filters.status === 'DRAFT'}
        />
        <StatCard
          icon={Send}
          turn={3}
          label="Submitted"
          value={kpiCounts.submitted}
          onViewAll={() => handleKpiFilter('SUBMITTED')}
          viewAllLabel="View all"
          selected={filters.status === 'SUBMITTED'}
        />
        <StatCard
          icon={Clock}
          tone="honey"
          label="Under Review"
          value={kpiCounts.underReview}
          onViewAll={() => handleKpiFilter('UNDER_REVIEW')}
          viewAllLabel="View all"
          selected={filters.status === 'UNDER_REVIEW'}
        />
        <StatCard
          icon={CheckCircle2}
          tone="done"
          label="Closed"
          value={kpiCounts.closed}
          onViewAll={() => handleKpiFilter('CLOSED')}
          viewAllLabel="View all"
          selected={filters.status === 'CLOSED'}
        />
      </div>

      {/* 3. Search & Filter Bar */}
      <div className="eq-panel eq-panel-pad space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="eq-label min-w-[220px] flex-[3_1_260px]">
            <span>Search</span>
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
              <input
                value={filters.q || ''}
                onChange={(e) => {
                  setPage(1);
                  setFilters((prev) => ({ ...prev, q: e.target.value }));
                }}
                placeholder={wording.searchPlaceholder}
                className="eq-input w-full pl-9"
              />
            </span>
          </label>

          <label className="eq-label min-w-[150px] flex-1">
            <span>Status</span>
            <select
              value={filters.status || ''}
              onChange={(e) => {
                setPage(1);
                setFilters((prev) => ({ ...prev, status: e.target.value }));
              }}
              className="eq-input"
            >
              <option value="">All Statuses</option>
              <option value="DRAFT">Open</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="UNDER_REVIEW">Under Review</option>
              <option value="QUOTED">Quotation Generated</option>
              <option value="CANCELLED">Canceled</option>
            </select>
          </label>

          {([['dateFrom', 'From date'], ['dateTo', 'To date']] as const).map(([key, label]) => (
            <label key={key} className="eq-label min-w-[140px]">
              <span>{label}</span>
              <input
                type="date"
                value={filters[key] || ''}
                onChange={(e) => {
                  const { value } = e.target;
                  setPage(1);
                  setFilters((prev) => ({ ...prev, [key]: value }));
                }}
                className="eq-input"
              />
            </label>
          ))}

          <Button variant="secondary" leadingIcon={SlidersHorizontal} aria-expanded={showColumns} onClick={() => setShowColumns((v) => !v)}>
            Columns
          </Button>
        </div>

        {/* Column Customization Drawer */}
        {showColumns && (
          <div className="space-y-3 rounded-field border border-line bg-brand-surface p-3.5 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-ink">Column visibility (personal view)</p>
              <button
                type="button"
                onClick={() => {
                  const next = {
                    visibleFieldIds: platformListFields.filter((f) => f.defaultVisible).map((f) => f.id),
                  };
                  setColumnPref(next);
                  saveListColumnPreference(next, prefUserId);
                }}
                className="eq-btn2"
              >
                Reset to Default
              </button>
            </div>

            <div className="flex flex-wrap gap-4">
              {platformListFields.filter((c) => {
                if (isCustomer && (c.systemProtected || c.customerVisible === false)) return false;
                return true;
              }).map((col) => (
                <label key={col.id} className="flex items-center gap-1.5 cursor-pointer text-ink">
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
                    className="h-4 w-4 accent-brand-500"
                  />
                  <span>{columnLabel(col)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-field bg-error-50 px-4 py-3 text-sm text-error-600">
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </div>
      )}

      {/* 4. Inquiry Register Data Table */}
      <div className="eq-panel overflow-hidden">
        {/* The table keeps its own width and scrolls inside this box; names wrap in their own column. */}
        <Table raised minWidth={1080} className="rounded-panel border-0 pt-2 shadow-none">
          <THead>
            <Tr>
              {tableColumns.map(({ col }) => (
                <Th key={col.id} numeric={isFigureColumn(col)}>
                  {columnLabel(col)}
                </Th>
              ))}
              <Th numeric>Actions</Th>
            </Tr>
          </THead>
          <TBody>
              {loading ? (
                <tr>
                  <td colSpan={tableColumns.length + 1} className="py-12 text-center text-muted">
                    <div className="inline-flex items-center gap-2">
                      <RefreshCw className="h-4 w-4 animate-spin text-brand-500" />
                      <span>Loading inquiries…</span>
                    </div>
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={tableColumns.length + 1} className="py-12 text-center text-muted">
                    <p className="font-semibold text-ink">{wording.empty}</p>
                    <p className="mt-1 text-[13px]">
                      {filters.q || filters.status
                        ? 'Try clearing your search or status filters.'
                        : wording.emptyHint}
                    </p>
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <React.Fragment key={row.id}>
                  <Tr
                    tabIndex={0}
                    tone={registerRowTone(row.status)}
                    // Phase 6: the row opens the inquiry; its own controls (the version expander) keep their action.
                    onClick={(event) => {
                      if (shouldOpenOnRowClick(event)) onOpen(row.id);
                    }}
                    onKeyDown={(event) => {
                      if (event.target === event.currentTarget && event.key === 'Enter') onOpen(row.id);
                    }}
                    className="cursor-pointer"
                  >
                    {tableColumns.map(({ col, under }) => (
                      <Td
                        key={col.id}
                        numeric={isFigureColumn(col)}
                        className={WRAPPING.has(col.id) ? 'min-w-[130px] max-w-[260px] wrap-anywhere' : 'whitespace-nowrap'}
                      >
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
                          <RowNumber
                            onClick={(event) => {
                              event.stopPropagation();
                              onOpen(row.id);
                            }}
                            title={`Open ${row.inquiryNumber}`}
                          >
                            {row.inquiryNumber}
                          </RowNumber>
                          </span>
                        ) : col.id === 'customerReference' ? (
                          <span>{cellValue(row, col.id)}</span>
                        ) : (
                          <span className={col.id === 'estimatedValue' || col.id === 'customerName' ? 'font-semibold' : undefined}>{cellValue(row, col.id)}</span>
                        )}
                        <UnderLine
                          indent={col.id === 'inquiryNumber'}
                          facts={under.map((u) => ({ name: columnLabel(u.col), value: cellValue(row, u.col.id), named: u.named }))}
                        />
                      </Td>
                    ))}
                    <Td numeric>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(row.id);
                        }}
                        className="inline-grid h-8 w-8 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
                        title="View Details"
                        aria-label={`View details of ${row.inquiryNumber}`}
                      >
                        <MoreHorizontal className="h-4 w-4" aria-hidden />
                      </button>
                    </Td>
                  </Tr>
                  {expandedIds.has(row.id) && (
                    <tr>
                      <td colSpan={tableColumns.length + 1} className="bg-brand-surface !p-0 !ps-10">
                        <InquiryVersionRows token={jwtToken} inquiryId={row.id} onOpen={onOpen} />
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                ))
              )}
          </TBody>
        </Table>

        {/* 5. Pagination Footer */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-line px-4 py-3 text-[13px] text-muted">
          <div>
            Showing {total > 0 ? (page - 1) * pageSize + 1 : 0} to{' '}
            {Math.min(page * pageSize, total)} of {total} inquiries
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                aria-label="Previous page"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="eq-btn2 !min-h-[34px] !px-3"
              >
                ‹
              </button>
              <span className="px-2 font-semibold text-ink">
                {page} / {pageCount}
              </span>
              <button
                type="button"
                disabled={page >= pageCount}
                aria-label="Next page"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                className="eq-btn2 !min-h-[34px] !px-3"
              >
                ›
              </button>
            </div>

            <div className="flex items-center gap-1">
              <select
                value={pageSize}
                onChange={(e) => {
                  setPage(1);
                  setPageSize(Number(e.target.value));
                }}
                aria-label="Rows per page"
                className="eq-input !h-[34px] !py-1"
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

/** The quieter line under a cell's main value: the companion columns this user shows, left out where the record has none. */
const UnderLine: React.FC<{ facts: Array<{ name: string; value: string; named: boolean }>; indent: boolean }> = ({ facts, indent }) => {
  const known = facts.filter((f) => f.value && f.value !== '—');
  if (known.length === 0) return null;
  return (
    <span className={`block text-[12px] font-normal text-muted ${indent ? 'ps-7' : ''}`}>
      {known.map((f, i) => (
        <span key={f.name} title={f.name}>
          {i > 0 ? ' · ' : ''}
          {f.named ? `${f.name} ${f.value}` : f.value}
        </span>
      ))}
    </span>
  );
};
