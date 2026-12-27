import React from 'react';
import { MARKET_REGIONS, type FlowStage, type MarketRegion } from '../../services/quotationFlowApiService';
import { SALES_STAGE_FILTERS } from './salesPathFilters';
import type { SalesPathList } from './useSalesPathList';

/** The list's first filter row: Mine / All, stage, region, search and Open by number. */
export const SalesPathFilterBar: React.FC<{ list: SalesPathList }> = ({ list }) => {
  const { filters, updateFilter } = list;
  return (
    <div className="eq-panel eq-panel-pad flex flex-wrap items-end gap-3 max-sm:[&>*]:w-full">
      <div className="eq-label">
        <span aria-hidden>Whose quotations</span>
        <div role="radiogroup" aria-label="Whose quotations" className="eq-seg self-start">
        {(['mine', 'all'] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={filters.scope === s}
            className={`min-h-[34px] rounded-btn px-4 text-[14px] font-semibold ${filters.scope === s ? 'bg-white text-brand-500 shadow' : 'text-muted hover:text-brand-500'}`}
            onClick={() => updateFilter({ scope: s })}
          >
            {s === 'mine' ? 'Mine' : 'All'}
          </button>
        ))}
        </div>
      </div>
      <label className="eq-label min-w-[200px] flex-1">
        <span>Search</span>
        <input
          className="eq-input w-full"
          placeholder="Number, customer or project"
          value={list.searchText}
          onChange={(e) => list.setSearchText(e.target.value)}
        />
      </label>
      <label className="eq-label">
        <span>Stage</span>
        <select className="eq-input" value={filters.status} onChange={(e) => updateFilter({ status: e.target.value as FlowStage | '', whereNow: undefined })}>
          {SALES_STAGE_FILTERS.map((o) => (
            <option key={o.value || 'any'} value={o.value}>{o.label}</option>
          ))}
        </select>
      </label>
      <label className="eq-label">
        <span>Region</span>
        <select className="eq-input" value={filters.region} onChange={(e) => updateFilter({ region: e.target.value as MarketRegion | 'NONE' | '' })}>
          <option value="">All regions</option>
          {MARKET_REGIONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
          <option value="NONE">No region</option>
        </select>
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void list.openByNumber();
        }}
        className="flex items-end gap-2 max-sm:[&>label]:flex-1"
      >
        <label className="eq-label">
          <span>Open by number</span>
          <input
            className="eq-input w-44 max-sm:w-full"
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
