import React from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Input, Select } from '../ui';
import {
  CUSTOMER_CABLE_TYPE_FILTERS,
  CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER,
  CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS,
  CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER,
  CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS,
} from './customerInquiryListPresentation';
import type { CustomerInquiryListState } from './useCustomerInquiryList';

/** The register's filter fields (shown in the filter panel on desktop and in the Filters drawer). */
export function CustomerInquiryListFilters({ list }: { list: CustomerInquiryListState }) {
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
  return (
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
}

/** The register's footer: how many rows show, rows per page and the page arrows. */
export function CustomerInquiryListFooter({ list }: { list: CustomerInquiryListState }) {
  const { tab, quotationRows, page, setPage, pageSize, setPageSize, total, pageCount } = list;
  return (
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
  );
}
