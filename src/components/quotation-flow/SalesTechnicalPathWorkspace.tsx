import React from 'react';
import { UrgentRequestsPanel } from './UrgentRequestsPanel';
import { SALES_LIST_PAGE_SIZES } from '../../domain/salesQuotationListFilters';
import { Pager } from './FlowBits';
import { SalesPathTable } from './SalesPathTable';
import { SalesPathFilterBar, salesFieldCls } from './SalesPathFilterBar';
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
    <div className="space-y-4" data-testid="sales-technical-path">
      <section className="eq-card">
        <SalesPathFilterBar list={list} />
        <SalesPathMoreFilters list={list} />
        {list.openError && <p className="m-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{list.openError}</p>}

        {linkFilterText && (
          <p className="flex flex-wrap items-center gap-2 border-b border-[#ccdcec] bg-[#f4f8fc] px-3 py-2 text-[13px] text-[#002f60]" data-testid="sales-link-filter">
            <span>Showing: {linkFilterText}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={() => updateFilter({ whereNow: undefined, sentFrom: undefined, approval: undefined, state: undefined })}>
              Clear
            </button>
          </p>
        )}
        {list.notice && (
          <p
            className={`m-3 flex items-start gap-3 border px-3 py-2 text-[13px] ${list.notice.tone === 'ok' ? 'border-green-200 bg-green-50 text-green-800' : 'border-red-200 bg-red-50 text-red-700'}`}
            role={list.notice.tone === 'ok' ? 'status' : 'alert'}
            data-testid="sales-list-notice"
          >
            <span className="flex-1">{list.notice.text}</span>
            <button type="button" className="text-[#0050a2] hover:underline" onClick={list.clearNotice}>Dismiss</button>
          </p>
        )}
        {filters.approval && <UrgentRequestsPanel token={list.token} onOpenQuotation={onOpenQuotation} onChanged={list.reload} />}
        {list.listError && <p className="m-3 border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">{list.listError}</p>}
        {!list.listError && page && rows.length === 0 && <p className="p-4 text-[13px] text-slate-600">No quotations match.</p>}
        {rows.length > 0 && (
          <SalesPathTable
            rows={rows}
            selectedId={initialInquiryId ?? null}
            onSelect={onOpenQuotation}
            take={{ token: list.token, onTaken: list.onTaken, onFailed: list.onTakeFailed }}
          />
        )}
        {!page && list.listLoading && <p className="p-4 text-[13px] text-slate-500">Loading…</p>}
        {page && (
          <div className="flex flex-wrap items-center border-t border-[#ccdcec]">
            <div className="min-w-0 flex-1 [&>div]:border-t-0">
              <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={list.setPage} />
            </div>
            <label className="flex items-center gap-2 px-3 py-2 text-[12px] text-slate-600">
              Rows per page
              <select
                className={salesFieldCls}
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
      </section>
    </div>
  );
};
