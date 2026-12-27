import React, { useEffect, useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { TRANSACTION_TYPE_OPTIONS } from '../../domain/salesQuotationListFilters';
import { CustomerPicker } from '../inquiry-quotation/new-quotation/CustomerPicker';
import type { SalesPathList } from './useSalesPathList';

type FilterName = 'Created from' | 'Created to' | 'Customer' | 'Sales owner' | 'Transaction type' | 'Has attachments';
const NAMES: readonly FilterName[] = ['Created from', 'Created to', 'Customer', 'Sales owner', 'Transaction type', 'Has attachments'];

/**
 * The list's second filter row (B1): Created From / To, the customer, the Sales owner (a Sales manager's; a
 * representative keeps Mine / All), the transaction type and Has attachments. Every filter is applied by the server.
 * Folded until one is set; the fold's line names the ones in use.
 */
export const SalesPathMoreFilters: React.FC<{ list: SalesPathList }> = ({ list }) => {
  const { filters, updateFilter } = list;
  const anySet = Boolean(filters.dateFrom || filters.dateTo || filters.customer || filters.owner || filters.transactionType || filters.hasAttachments);
  const needed = anySet || Boolean(list.rangeProblem);
  // Opened by a filter that is set; from then on only the reader closes it, so clearing a filter leaves the fields in place.
  const [open, setOpen] = useState(needed);
  useEffect(() => {
    if (needed) setOpen(true);
  }, [needed]);
  const isSet: Record<FilterName, boolean> = {
    'Created from': Boolean(filters.dateFrom),
    'Created to': Boolean(filters.dateTo),
    Customer: Boolean(filters.customer),
    'Sales owner': Boolean(filters.owner),
    'Transaction type': Boolean(filters.transactionType),
    'Has attachments': Boolean(filters.hasAttachments),
  };
  const set = NAMES.filter((n) => isSet[n]);
  return (
    <details className="eq-panel group" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-testid="sales-more-filters">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-[18px] py-3 text-[14px] [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 shrink-0 text-ink group-open:rotate-90" aria-hidden />
        <span className="min-w-0">
          <b className="block font-semibold text-ink">{set.length ? set.join(', ') : 'More filters'}</b>
          <span className="block text-[13px] text-muted">{NAMES.filter((n) => (n !== 'Sales owner' || list.isManager) && !set.includes(n)).join(', ')}</span>
        </span>
      </summary>
      <div className="flex flex-wrap items-end gap-3 border-t border-line px-[18px] py-4">
      <label className="eq-label">
        <span>Created from</span>
        <input
          type="date"
          className="eq-input"
          value={filters.dateFrom ?? ''}
          max={filters.dateTo || undefined}
          onChange={(e) => updateFilter({ dateFrom: e.target.value || undefined })}
          data-testid="sales-filter-created-from"
        />
      </label>
      <label className="eq-label">
        <span>Created to</span>
        <input
          type="date"
          className="eq-input"
          value={filters.dateTo ?? ''}
          min={filters.dateFrom || undefined}
          onChange={(e) => updateFilter({ dateTo: e.target.value || undefined })}
          data-testid="sales-filter-created-to"
        />
      </label>
      <div className="eq-label w-64">
        <span>Customer</span>
        {filters.customer ? (
          <span className="eq-input flex items-center gap-2" data-testid="sales-filter-customer-chosen">
            <span className="min-w-0 flex-1 truncate font-semibold" title={filters.customer}>{filters.customer}</span>
            <button
              type="button"
              className="inline-flex items-center text-brand-500 hover:underline"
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
        <label className="eq-label">
          <span>Sales owner</span>
          <select
            className="eq-input max-w-[220px]"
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
      <label className="eq-label">
        <span>Transaction type</span>
        <select
          className="eq-input"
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
      <label className="flex min-h-[42px] items-center gap-2 text-[14px] text-ink">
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
          className="eq-link min-h-[42px]"
          onClick={() => updateFilter({ dateFrom: undefined, dateTo: undefined, customer: undefined, owner: undefined, transactionType: undefined, hasAttachments: undefined })}
        >
          Clear these filters
        </button>
      )}
      {list.rangeProblem && (
        <p className="w-full text-[13px] text-error-600" role="alert">
          {list.rangeProblem}
        </p>
      )}
      </div>
    </details>
  );
};
