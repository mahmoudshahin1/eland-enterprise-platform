import React from 'react';
import { MARKET_REGIONS, type FlowStage, type MarketRegion } from '../../services/quotationFlowApiService';
import { SALES_STAGE_FILTERS } from './salesPathFilters';
import type { SalesPathList } from './useSalesPathList';

export const salesFieldCls = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px]';

/** The list's first filter row: Mine / All, stage, region, search and Open by number. */
export const SalesPathFilterBar: React.FC<{ list: SalesPathList }> = ({ list }) => {
  const { filters, updateFilter } = list;
  return (
    <div className="flex flex-wrap items-end gap-3 border-b border-[#ccdcec] p-3">
      <div role="radiogroup" aria-label="Whose quotations" className="flex border border-[#ccdcec]">
        {(['mine', 'all'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={filters.scope === s}
            className={`px-3 py-1.5 text-[13px] ${filters.scope === s ? 'bg-[#0050a2] font-semibold text-white' : 'bg-white text-[#002f60] hover:bg-[#f2f6fb]'}`}
            onClick={() => updateFilter({ scope: s })}
          >
            {s === 'mine' ? 'Mine' : 'All'}
          </button>
        ))}
      </div>
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block">Stage</span>
        <select className={salesFieldCls} value={filters.status} onChange={(e) => updateFilter({ status: e.target.value as FlowStage | '', whereNow: undefined })}>
          {SALES_STAGE_FILTERS.map((o) => (
            <option key={o.value || 'any'} value={o.value}>{o.label}</option>
          ))}
        </select>
      </label>
      <label className="text-[12px] text-slate-600">
        <span className="mb-1 block">Region</span>
        <select className={salesFieldCls} value={filters.region} onChange={(e) => updateFilter({ region: e.target.value as MarketRegion | 'NONE' | '' })}>
          <option value="">All regions</option>
          {MARKET_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
          <option value="NONE">No region</option>
        </select>
      </label>
      <label className="min-w-[200px] flex-1 text-[12px] text-slate-600">
        <span className="mb-1 block">Search</span>
        <input
          className={`${salesFieldCls} w-full`}
          placeholder="Number, customer or project"
          value={list.searchText}
          onChange={(e) => list.setSearchText(e.target.value)}
        />
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void list.openByNumber();
        }}
        className="flex items-end gap-2 border-l border-[#ccdcec] pl-3"
      >
        <label className="text-[12px] text-slate-600">
          <span className="mb-1 block">Open by number</span>
          <input
            className={`${salesFieldCls} w-44`}
            placeholder="Quotation number"
            value={list.openNumber}
            onChange={(e) => list.setOpenNumber(e.target.value)}
            aria-label="Quotation number to open"
          />
        </label>
        <button type="submit" className="eq-btn2" disabled={!list.openNumber.trim() || list.openBusy}>Open</button>
      </form>
    </div>
  );
};
