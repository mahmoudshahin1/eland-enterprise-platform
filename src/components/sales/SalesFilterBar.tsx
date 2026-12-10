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
  <div className="space-y-2 border-b border-slate-200 pb-3">
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-1 items-center gap-2 lg:max-w-lg">
        <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
        <input
          type="search"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          placeholder="Search by INQ #, TCR #, customer, cable code or description..."
          aria-label="Search Sales requests"
          className="h-9 w-full rounded-none border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
          Sales Rep
          <select
            value={repFilter}
            onChange={(e) => onRepFilter(e.target.value)}
            aria-label="Sales Rep"
            className="h-9 rounded-none border border-slate-300 bg-white px-2 text-xs"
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
          className="inline-flex h-9 items-center gap-1 rounded-none border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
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
          className={`h-9 rounded-none border px-3 text-xs font-bold tabular-nums transition-colors ${
            pill === id ? 'border-blue-600 bg-blue-600 text-white shadow-sm' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          {label}
          {counts ? ` (${counts[id]})` : ''}
        </button>
      ))}
    </div>
  </div>
);
