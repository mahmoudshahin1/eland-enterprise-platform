import React from 'react';
import { RefreshCw, Search } from 'lucide-react';
import { SALES_STATUS_PILLS, type SalesStatusCounts, type SalesStatusPill } from '../../domain/salesStatusGroups';
import { QueueViewToggle, type QueueView } from '../technical-office/QueueViewToggle';

interface Props {
  counts: SalesStatusCounts | null;
  pill: SalesStatusPill;
  onPill: (pill: SalesStatusPill) => void;
  search: string;
  onSearch: (value: string) => void;
  salesUsers: Array<{ userId: string; name: string }>;
  repFilter: string;
  onRepFilter: (userId: string) => void;
  view: QueueView;
  onView: (view: QueueView) => void;
  onRefresh: () => void;
  loading: boolean;
}

/** Search, status pills with live counts, Sales Rep filter, Table/Cards toggle and Refresh. All filters apply client-side. */
export const SalesFilterBar: React.FC<Props> = ({
  counts,
  pill,
  onPill,
  search,
  onSearch,
  salesUsers,
  repFilter,
  onRepFilter,
  view,
  onView,
  onRefresh,
  loading,
}) => (
  <div className="space-y-3">
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
      <div className="relative min-w-0 flex-1 lg:max-w-lg">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search by INQ #, TCR #, customer, cable code or description..."
          aria-label="Search Sales requests"
          className="eq-input w-full !rounded-full !border-transparent !bg-brand-50 !pl-10"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="eq-label">
          Sales Rep
          <select
            value={repFilter}
            onChange={(e) => onRepFilter(e.target.value)}
            aria-label="Sales Rep"
            className="eq-input"
          >
            <option value="">All Sales reps</option>
            <option value="__unassigned">Unassigned</option>
            {salesUsers.map((u) => (
              <option key={u.userId} value={u.userId}>
                {u.name}
              </option>
            ))}
          </select>
        </label>
        <QueueViewToggle value={view} onChange={onView} />
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="eq-btn2"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`} />
          Refresh
        </button>
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
      {SALES_STATUS_PILLS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => onPill(id)}
          aria-pressed={pill === id}
          className={`min-h-[34px] rounded-field px-3.5 text-[13px] font-semibold tabular-nums transition-colors ${
            pill === id ? 'bg-brand-500 text-white' : 'bg-brand-50 text-ink hover:bg-tint'
          }`}
        >
          {label}
          {counts ? ` (${counts[id]})` : ''}
        </button>
      ))}
    </div>
  </div>
);
