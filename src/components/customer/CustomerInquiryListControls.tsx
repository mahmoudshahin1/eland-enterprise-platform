import React from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Button, Input, Select } from '../ui';
import {
  CUSTOMER_CABLE_TYPE_FILTERS,
  CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER,
  CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS,
  CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER,
  CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS,
} from './customerInquiryListPresentation';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The register's filter fields (shown in the filter panel on desktop and in the Filters drawer). */
export function CustomerInquiryListFilters({ list, stacked = false }: { list: CustomerInquiryListState; stacked?: boolean }) {
  const {
    tab,
    searchInput,
    setSearchInput,
    statusFilter,
    setStatusFilter,
    cableType,
    setCableType,
    dateFrom,
    setDateFrom,
    dateTo,
    setDateTo,
    setPage,
  } = list;
  // In the Filters window the fields stand one under the other, as in the final design.
  return (
    <div className={stacked ? 'grid grid-cols-1 gap-3' : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))]'}>
      <FilterField label="Search" className={stacked ? '' : 'sm:col-span-2 lg:col-span-1'}>
        <span className="relative block">
          <Search className="absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            value={searchInput}
            onChange={(e) => {
              setPage(1);
              setSearchInput(e.target.value);
            }}
            placeholder={tab === 'quotations' ? CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER : CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER}
            className="!ps-9"
          />
        </span>
      </FilterField>
      <FilterField label="Status">
        <Select
          value={statusFilter}
          onChange={(e) => {
            setPage(1);
            setStatusFilter(e.target.value);
          }}
        >
          {(tab === 'quotations' ? CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS : CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS).map((option) => (
            <option key={option.value || 'all'} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </FilterField>
      {tab === 'inquiries' && (
        <FilterField label="Cable Type">
          <Select
            value={cableType}
            onChange={(e) => {
              setPage(1);
              setCableType(e.target.value);
            }}
          >
            {CUSTOMER_CABLE_TYPE_FILTERS.map((option) => (
              <option key={option.value || 'all-type'} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </FilterField>
      )}
      <FilterField label="From date">
        <Input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setPage(1);
            setDateFrom(e.target.value);
          }}
        />
      </FilterField>
      <FilterField label="To date">
        <Input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setPage(1);
            setDateTo(e.target.value);
          }}
        />
      </FilterField>
    </div>
  );
}

/** A label around its field, so the same fields can stand on the page and in the Filters panel without ids. */
function FilterField({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`block min-w-0 space-y-1.5 text-[13px] font-semibold text-ink ${className}`}>
      <span className="block">{label}</span>
      {children}
    </label>
  );
}

/** The register's footer: how many rows show, rows per page and the page arrows. */
export function CustomerInquiryListFooter({ list }: { list: CustomerInquiryListState }) {
  const { tab, quotationRows, page, setPage, pageSize, setPageSize, total, pageCount } = list;
  return (
    <div className="eq-panel flex flex-wrap items-center justify-between gap-3 px-[18px] py-3 text-[13px] text-muted">
      <p>
        {tab === 'quotations'
          ? `Showing ${quotationRows.length} quotation${quotationRows.length === 1 ? '' : 's'}`
          : `Showing ${(page - 1) * pageSize + 1} to ${Math.min(page * pageSize, total)} of ${total} inquiries`}
      </p>
      {tab === 'inquiries' && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            Rows per page
            <select
              value={pageSize}
              onChange={(e) => {
                setPage(1);
                setPageSize(Number(e.target.value));
              }}
              className="eq-input !h-9 !py-1"
            >
              {[5, 10, 25].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={ChevronLeft}
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
            />
            <span className="min-w-[2.5rem] text-center font-semibold tabular-nums text-ink">{page}</span>
            <Button
              variant="secondary"
              size="sm"
              leadingIcon={ChevronRight}
              disabled={page >= pageCount}
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              aria-label="Next page"
            />
          </div>
        </div>
      )}
    </div>
  );
}
