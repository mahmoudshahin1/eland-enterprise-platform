import React from 'react';
import { UrgentRequestsPanel } from './UrgentRequestsPanel';
import { SALES_LIST_PAGE_SIZES } from '../../domain/salesQuotationListFilters';
import { EmptyState } from '../ui/EmptyState';
import { Pager } from './FlowBits';
import { SalesPathTable } from './SalesPathTable';
import { SalesPathFilterBar } from './SalesPathFilterBar';
import { SalesPathMoreFilters } from './SalesPathMoreFilters';
import { salesLinkFilterText } from './salesPathFilters';
import { useSalesPathList } from './useSalesPathList';
import type { SalesLinkFilters } from '../dashboard/dashboardLinks';

export { canEditRouting } from './SalesRoutingPanel';
export { SalesPathTable, lastActionLabel, salesWhereNow } from './SalesPathTable';
export {
  SALES_PATH_PAGE_SIZE,
  SALES_STAGE_FILTERS,
  salesLinkFilterText,
  salesListQuery,
  salesPathFiltersFrom,
  type SalesPathFilters,
  type SalesPathScope,
} from './salesPathFilters';

/**
 * The Sales quotations list (the Sales side of the Technical Office path): every quotation, where it is now and the
 * counters. Each row opens the quotation's own page (SalesQuotationPage), where every step is taken.
 */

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
 * The Sales quotations list: filters (Mine/All, stage, region, search, a dashboard link's filters, and B1's created
 * dates, customer, owner, transaction type and attachments, all kept in the address), the paged table with Take on
 * unowned rows of the reader's region, and Open by number. A row opens the quotation's own page; the list has no
 * side panel, so each step is pressed in one place only (the page's header).
 */
export const SalesTechnicalPathWorkspace: React.FC<SalesTechnicalPathWorkspaceProps> = ({ initialInquiryId, onOpenQuotation, initialFilters }) => {
  const list = useSalesPathList(initialFilters, onOpenQuotation);
  const { filters, updateFilter } = list;
  const page = list.list;
  const rows = page?.rows ?? [];
  // Filters with their own field show there; the line names only those a dashboard link sets alone.
  const linkFilterText = salesLinkFilterText({ whereNow: filters.whereNow, sentFrom: filters.sentFrom, approval: filters.approval, state: filters.state });

  return (
    <div className="space-y-[14px]" data-testid="sales-technical-path">
      {list.notice && (
        <p
          className={`flex items-start gap-3 rounded-field px-3.5 py-2.5 text-[14px] text-ink ${list.notice.tone === 'ok' ? 'bg-success-50' : 'bg-error-50'}`}
          role={list.notice.tone === 'ok' ? 'status' : 'alert'}
          data-testid="sales-list-notice"
        >
          <span className="min-w-0 flex-1 break-words">{list.notice.text}</span>
          <button type="button" className="eq-link" onClick={list.clearNotice}>Dismiss</button>
        </p>
      )}
      {linkFilterText && (
        <p className="flex flex-wrap items-center gap-3 rounded-field bg-tint px-3.5 py-2.5 text-[14px] text-ink" data-testid="sales-link-filter">
          <span className="min-w-0 flex-1 break-words">Showing: {linkFilterText}</span>
          <button type="button" className="eq-link" onClick={() => updateFilter({ whereNow: undefined, sentFrom: undefined, approval: undefined, state: undefined })}>
            Clear
          </button>
        </p>
      )}
      {filters.approval && <UrgentRequestsPanel token={list.token} onOpenQuotation={onOpenQuotation} onChanged={list.reload} />}
      <SalesPathFilterBar list={list} />
      {list.openError && <ListError text={list.openError} />}
      <SalesPathMoreFilters list={list} />
      {list.listError && <ListError text={list.listError} />}
      {!list.listError && page && rows.length === 0 && <EmptyState title="No quotations match." />}
      {rows.length > 0 && (
        <SalesPathTable
          rows={rows}
          selectedId={initialInquiryId ?? null}
          onSelect={onOpenQuotation}
          take={{ token: list.token, onTaken: list.onTaken, onFailed: list.onTakeFailed }}
        />
      )}
      {!page && list.listLoading && <p className="text-[14px] text-muted">Loading…</p>}
      {page && (
        <div className="flex flex-wrap items-center">
          <div className="min-w-0 flex-1 [&>div]:border-t-0">
            <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={list.setPage} />
          </div>
          <label className="flex items-center gap-2 px-3 py-2 text-[13px] text-muted">
            Rows per page
            <select
              className="eq-input"
              value={String(page.pageSize)}
              onChange={(e) => updateFilter({ pageSize: Number(e.target.value) })}
              data-testid="sales-page-size"
            >
              {SALES_LIST_PAGE_SIZES.map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
};

const ListError: React.FC<{ text: string }> = ({ text }) => (
  <p className="rounded-field bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert">{text}</p>
);
