import React from 'react';
import { Search } from 'lucide-react';
import {
  CUSTOM_CABLE_STATUS_PILLS,
  type CustomCableStatusCounts,
  type CustomCableStatusPill,
} from '../../domain/customCableStatusGroups';

interface Props {
  counts: CustomCableStatusCounts | null;
  pill: CustomCableStatusPill;
  onPill: (pill: CustomCableStatusPill) => void;
  search: string;
  onSearch: (value: string) => void;
}

/** Status pills with live counts plus a free-text search; both filter the loaded list client-side. */
export const CustomCableFilterBar: React.FC<Props> = ({ counts, pill, onPill, search, onSearch }) => (
  <div className="flex flex-col gap-2 border-b border-slate-200 pb-3 lg:flex-row lg:items-center lg:justify-between">
    <div className="flex min-w-0 flex-1 items-center gap-2 lg:max-w-md">
      <Search className="h-4 w-4 shrink-0 text-slate-400" aria-hidden />
      <input
        type="search"
        value={search}
        onChange={(e) => onSearch(e.target.value)}
        placeholder="Search by TCR #, INQ #, customer, material number or description..."
        aria-label="Search custom cable requests"
        className="h-9 w-full rounded-none border border-slate-200 bg-slate-50 px-3 text-xs text-slate-900 outline-none focus:ring-2 focus:ring-blue-500"
      />
    </div>
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
      {CUSTOM_CABLE_STATUS_PILLS.map(({ id, label }) => (
        <button
          key={id}
          type="button"
          onClick={() => onPill(id)}
          aria-pressed={pill === id}
          className={`h-9 rounded-none border px-3 text-xs font-bold tabular-nums transition-colors ${
            pill === id
              ? 'border-blue-600 bg-blue-600 text-white shadow-sm'
              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          {label}
          {counts ? ` (${counts[id]})` : ''}
        </button>
      ))}
    </div>
  </div>
);
