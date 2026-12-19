import React from 'react';
import { X } from 'lucide-react';
import { TRANSACTION_TYPE_OPTIONS } from '../../domain/salesQuotationListFilters';
import { CustomerPicker } from '../inquiry-quotation/new-quotation/CustomerPicker';
import { salesFieldCls } from './SalesPathFilterBar';
import type { SalesPathList } from './useSalesPathList';

/**
 * The list's second filter row (B1): Created From / To, the customer, the Sales owner (a Sales manager's; a
 * representative keeps Mine / All), the transaction type and Has attachments. Every filter is applied by the server.
 */
export const SalesPathMoreFilters: React.FC<{ list: SalesPathList }> = ({ list }) => {
  const { filters, updateFilter } = list;
  const anySet = Boolean(filters.dateFrom || filters.dateTo || filters.customer || filters.owner || filters.transactionType || filters.hasAttachments);
  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-[#ccdcec] bg-[#fafcfe] p-3" data-testid="sales-more-filters">
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block">Created from</span>
        <input
          type="date"
          className={salesFieldCls}
          value={filters.dateFrom ?? ''}
          max={filters.dateTo || undefined}
          onChange={(e) => updateFilter({ dateFrom: e.target.value || undefined })}
          data-testid="sales-filter-created-from"
        />
      </label>
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block">Created to</span>
        <input
          type="date"
          className={salesFieldCls}
          value={filters.dateTo ?? ''}
          min={filters.dateFrom || undefined}
          onChange={(e) => updateFilter({ dateTo: e.target.value || undefined })}
          data-testid="sales-filter-created-to"
        />
      </label>
      <div className="w-64 text-[12px] text-slate-600">
        <span className="mb-1 block">Customer</span>
        {filters.customer ? (
          <span className="flex items-center gap-2 border border-[#0050a2] bg-[#f4f8fc] px-2 py-1.5 text-[13px] text-[#002f60]" data-testid="sales-filter-customer-chosen">
            <span className="min-w-0 flex-1 truncate font-semibold">{filters.customer}</span>
            <button
              type="button"
              className="inline-flex items-center text-[#0050a2] hover:underline"
              aria-label={`Clear the customer filter ${filters.customer}`}
              onClick={() => updateFilter({ customer: undefined })}
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </span>
        ) : (
          <CustomerPicker
            customer={null}
            required={false}
            query={list.customerQuery}
            onQuery={list.setCustomerQuery}
            options={list.customerSearch.options}
            searchState={list.customerQuery.trim() ? list.customerSearch.state : 'idle'}
            onRetry={list.customerSearch.retry}
            onPick={(c) => {
              list.setCustomerQuery('');
              updateFilter({ customer: c.name });
            }}
            onClear={() => updateFilter({ customer: undefined })}
          />
        )}
      </div>
      {list.isManager && (
        <label className="text-[12px] text-slate-600">
          <span className="mb-1 block">Sales owner</span>
          <select
            className={`${salesFieldCls} max-w-[220px]`}
            value={filters.owner ?? ''}
            onChange={(e) => updateFilter({ owner: e.target.value || undefined })}
            data-testid="sales-filter-owner"
          >
            <option value="">Every owner</option>
            {(list.salesUsers ?? []).map((u) => (
              <option key={u.userId} value={u.userId}>{u.name}</option>
            ))}
            {filters.owner && list.salesUsers && !list.salesUsers.some((u) => u.userId === filters.owner) && <option value={filters.owner}>Another user</option>}
          </select>
        </label>
      )}
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block">Transaction type</span>
        <select
          className={salesFieldCls}
          value={filters.transactionType ?? ''}
          onChange={(e) => updateFilter({ transactionType: e.target.value || undefined })}
          data-testid="sales-filter-type"
        >
          <option value="">Every type</option>
          {TRANSACTION_TYPE_OPTIONS.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2 pb-2 text-[13px] text-[#002f60]">
        <input
          type="checkbox"
          checked={Boolean(filters.hasAttachments)}
          onChange={(e) => updateFilter({ hasAttachments: e.target.checked || undefined })}
          data-testid="sales-filter-attachments"
        />
        Has attachments
      </label>
      {anySet && (
        <button
          type="button"
          className="pb-2 text-[13px] text-[#0050a2] hover:underline"
          onClick={() => updateFilter({ dateFrom: undefined, dateTo: undefined, customer: undefined, owner: undefined, transactionType: undefined, hasAttachments: undefined })}
        >
          Clear these filters
        </button>
      )}
      {list.rangeProblem && (
        <p className="w-full text-[13px] text-red-700" role="alert">
          {list.rangeProblem}
        </p>
      )}
    </div>
  );
};
