/**
 * Filters of the quotation lists. The department boxes keep the short bar (region, priority, search).
 * The Technical Office lists (item 1) show one compact row: Search, the list's own controls and
 * Refresh; every other filter sits behind "More filters". When the people lists could not be read,
 * the panel says so with a Retry, instead of silently showing only "All".
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Search, SlidersHorizontal } from 'lucide-react';
import { TO_STATUS_LABEL, type FlowToStatus } from '../../domain/quotationFlow';
import {
  MARKET_REGIONS,
  flowErrorMessage,
  quotationFlowApi,
  type MarketRegion,
  type QuotationPriority,
  type TechnicalOfficeFilterOptions,
} from '../../services/quotationFlowApiService';
import { EMPTY_FILTER, filterIsSet, type FlowFilterValue } from './ToFlowModel';

const SELECT = 'border border-line bg-white px-2 py-1.5 text-[13px] text-slate-800';
const LABEL = 'text-[12px] text-muted';

/**
 * A filter as the design draws it: a pill that reads the filter's name (or the choice made) with a chevron,
 * as wide as its words. The real select lies over it, so it opens and is read as before.
 */
export const PillSelect: React.FC<React.SelectHTMLAttributes<HTMLSelectElement> & { options: Array<{ value: string; label: string }>; name: string }> = ({
  options,
  name,
  className: _className,
  ...props
}) => {
  const chosen = options.find((o) => o.value === props.value);
  return (
    <label className={`eq-btn2 relative inline-flex items-center gap-1.5 focus-within:ring-2 focus-within:ring-brand-500 ${props.disabled ? 'opacity-60' : ''}`} title={props.title}>
      <span className="sr-only">{name}</span>
      <span aria-hidden className="whitespace-nowrap">{props.value ? chosen?.label ?? name : name}</span>
      <ChevronDown className="h-3.5 w-3.5" aria-hidden />
      <select {...props} className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed">
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
};

export interface ExtendedFilters {
  statuses: string[];
  options: TechnicalOfficeFilterOptions | null;
  /** The people lists could not be read: shown in the panel with a Retry. */
  optionsError?: string | null;
  onRetryOptions?: () => void;
  /** "Late only" in the panel (off where a card already lists the late ones). */
  showLateOnly?: boolean;
  /** Sales-only filters (agent, Ref No, attachments) do not apply to VIP requests: say so. */
  salesOnlyNote?: string;
  /** Region and Engineer in the compact row instead of the More filters panel (the manager's Incoming page). */
  rowFields?: boolean;
}

/** The Sales agent and Engineer lists of the Technical Office filters, with the error and a retry (item 1). */
export function useTechnicalOfficeFilterOptions(token: string) {
  const [options, setOptions] = useState<TechnicalOfficeFilterOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!token) return;
    setError(null);
    quotationFlowApi
      .technicalOfficeFilterOptions(token)
      .then(setOptions)
      .catch((e) => setError(flowErrorMessage(e, 'Please try again.')));
  }, [token]);
  useEffect(load, [load]);
  return { options, error, retry: load };
}

/** How many filters of the "More filters" panel are set (search is in the row). */
export function moreFiltersCount(f: FlowFilterValue, rowFields = false): number {
  const inPanel = rowFields ? [f.priority, f.status, f.salesUserId] : [f.region, f.priority, f.status, f.salesUserId, f.engineerId];
  return [...inPanel, f.customer, f.refNo, f.dateFrom, f.dateTo, f.hasAttachments, f.lateOnly].filter(Boolean).length;
}

export const ToFlowFilters: React.FC<{
  value: FlowFilterValue;
  onChange: (next: FlowFilterValue) => void;
  showPriority?: boolean;
  trailing?: React.ReactNode;
  /** Controls placed in the compact row after Search (for example the Sales / VIP switch). */
  inline?: React.ReactNode;
  extended?: ExtendedFilters;
  /** Open the More filters panel at first (tests, or when a filter came in the link). */
  startOpen?: boolean;
  /** With `extended.rowFields`: the list card's title, and the list itself (drawn under the filter chips). */
  heading?: React.ReactNode;
  children?: React.ReactNode;
  /** With `extended.rowFields`: the filters in a card of their own with their names above them (a list a link filtered). */
  labelled?: boolean;
}> = ({ value, onChange, showPriority = true, trailing, inline, extended, startOpen = false, heading, children, labelled }) => {
  const [text, setText] = useState({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' });
  const [open, setOpen] = useState(startOpen);
  useEffect(() => setText({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' }), [value.search, value.customer, value.refNo]);
  const set = (patch: Partial<FlowFilterValue>) => onChange({ ...value, ...patch });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    set({ search: text.search.trim(), customer: text.customer.trim(), refNo: text.refNo.trim() });
  };
  const clear = () => {
    setText({ search: '', customer: '', refNo: '' });
    onChange(EMPTY_FILTER);
  };
  const searchBox = (
    <label className={`${LABEL} ${extended?.rowFields ? 'relative' : ''}`}>
      <span className={extended ? 'sr-only' : 'mb-0.5 block'}>Search</span>
      {extended?.rowFields && <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />}
      <input
        type="search"
        className={`${SELECT} ${extended?.rowFields ? 'w-80 !pl-10' : 'w-64'}`}
        placeholder="Number, customer, project, reference"
        value={text.search}
        onChange={(e) => setText({ ...text, search: e.target.value })}
      />
    </label>
  );
  const regionSelect = (
    <label className={LABEL}>
      <span className="mb-0.5 block">Region</span>
      <select className={SELECT} value={value.region} onChange={(e) => set({ region: e.target.value as MarketRegion | '' })}>
        <option value="">All regions</option>
        {MARKET_REGIONS.map((r) => (
          <option key={r.value} value={r.value}>{r.label}</option>
        ))}
      </select>
    </label>
  );
  const prioritySelect = showPriority ? (
    <label className={LABEL}>
      <span className="mb-0.5 block">Priority</span>
      <select className={SELECT} value={value.priority} onChange={(e) => set({ priority: e.target.value as QuotationPriority | '' })}>
        <option value="">All</option>
        <option value="URGENT">Urgent</option>
        <option value="NORMAL">Normal</option>
      </select>
    </label>
  ) : null;

  if (!extended) {
    return (
      <form className="flex flex-wrap items-end gap-2" role="search" onSubmit={submit}>
        {regionSelect}
        {prioritySelect}
        {searchBox}
        <button type="submit" className="eq-btn2">
          <Search className="h-3.5 w-3.5" aria-hidden /> Search
        </button>
        {filterIsSet(value) && (
          <button type="button" className="eq-btn2" onClick={clear}>
            Clear
          </button>
        )}
        {trailing ? <div className="ml-auto flex items-end gap-2">{trailing}</div> : null}
      </form>
    );
  }

  const rowFields = Boolean(extended.rowFields);
  const more = moreFiltersCount(value, rowFields);
  const engineerOptions = [
    { value: '', label: rowFields ? 'Engineer' : 'All' },
    { value: 'none', label: 'Nobody (in the box)' },
    ...(extended.options?.engineers || []).map((p) => ({ value: p.id, label: p.name })),
  ];
  const regionOptions = [{ value: '', label: 'Region' }, ...MARKET_REGIONS];
  const onEngineer = (e: React.ChangeEvent<HTMLSelectElement>) => set({ engineerId: e.target.value });
  const onRegion = (e: React.ChangeEvent<HTMLSelectElement>) => set({ region: e.target.value as MarketRegion | '' });
  // In the row the two are pills; a list a dashboard card filtered keeps fields with their names above them.
  const engineerSelect = rowFields && !labelled ? (
    <PillSelect name="Engineer" value={value.engineerId || ''} onChange={onEngineer} options={engineerOptions} />
  ) : (
    <label className={LABEL}>
      <span className={rowFields ? 'sr-only' : 'mb-0.5 block'}>Engineer</span>
      <select className={`${SELECT} max-w-[12rem]`} value={value.engineerId || ''} onChange={onEngineer}>
        {engineerOptions.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
  const regionInRow = !labelled ? (
    <PillSelect name="Region" value={value.region} onChange={onRegion} options={regionOptions} />
  ) : (
    <label className={LABEL}>
      <span className="sr-only">Region</span>
      <select className={SELECT} value={value.region} onChange={onRegion}>
        {regionOptions.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
  const statusValue = value.status && extended.statuses.includes(value.status) ? value.status : '';
  const panelFields = (
    <>
          {extended.optionsError && (
            <p role="alert" className="w-full text-[12px] text-red-700">
              The Sales agent and Engineer lists could not be loaded: {extended.optionsError}{' '}
              {extended.onRetryOptions && (
                <button type="button" className="font-semibold underline" onClick={extended.onRetryOptions}>
                  Retry
                </button>
              )}
            </p>
          )}
          {!rowFields && regionSelect}
          {prioritySelect}
          {extended.statuses.length > 0 && (
            <label className={LABEL}>
              <span className="mb-0.5 block">Status</span>
              <select className={SELECT} value={statusValue} onChange={(e) => set({ status: e.target.value })}>
                <option value="">All</option>
                {extended.statuses.map((st) => (
                  <option key={st} value={st}>{TO_STATUS_LABEL[st as FlowToStatus] ?? st}</option>
                ))}
              </select>
            </label>
          )}
          <label className={LABEL}>
            <span className="mb-0.5 block">Sales agent</span>
            <select className={`${SELECT} max-w-[12rem]`} value={value.salesUserId || ''} onChange={(e) => set({ salesUserId: e.target.value })}>
              <option value="">All</option>
              {(extended.options?.salesAgents || []).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          {!rowFields && engineerSelect}
          <label className={LABEL}>
            <span className="mb-0.5 block">Customer</span>
            <input className={`${SELECT} w-40`} value={text.customer} onChange={(e) => setText({ ...text, customer: e.target.value })} />
          </label>
          <label className={LABEL}>
            <span className="mb-0.5 block">Ref No</span>
            <input className={`${SELECT} w-32`} value={text.refNo} onChange={(e) => setText({ ...text, refNo: e.target.value })} />
          </label>
          <label className={LABEL}>
            <span className="mb-0.5 block">From</span>
            <input type="date" className={SELECT} value={value.dateFrom || ''} max={value.dateTo || undefined} onChange={(e) => set({ dateFrom: e.target.value })} />
          </label>
          <label className={LABEL}>
            <span className="mb-0.5 block">To</span>
            <input type="date" className={SELECT} value={value.dateTo || ''} min={value.dateFrom || undefined} onChange={(e) => set({ dateTo: e.target.value })} />
          </label>
          <div className="flex flex-col gap-1 pb-0.5 text-[13px] text-slate-800">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={Boolean(value.hasAttachments)} onChange={(e) => set({ hasAttachments: e.target.checked })} /> Has attachments
            </label>
            {extended.showLateOnly !== false && (
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={Boolean(value.lateOnly)} onChange={(e) => set({ lateOnly: e.target.checked })} /> Late only
              </label>
            )}
          </div>
          <button type="submit" className="eq-btn2">
            Apply
          </button>
          {extended.salesOnlyNote && <p className="w-full text-[12px] text-slate-600">{extended.salesOnlyNote}</p>}
    </>
  );
  const clearButton = filterIsSet(value) && (
    <button type="button" className="eq-btn2" onClick={clear}>
      Clear
    </button>
  );
  const toggleMore = () => setOpen(!open);
  const sliders = <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />;

  // The manager's Incoming page: a "More filters" card above the list card, whose top holds the filter chips.
  const filterForm = (
    // The order of the design: Status, Due, Region, Engineer, then the Sales / VIP switch.
            <form className={`eq-filterbar flex flex-wrap gap-2 [&>[role=group]]:order-1 ${labelled ? 'items-end [&_label>span]:not-sr-only [&_label>span]:mb-1 [&_label>span]:block [&_label>svg]:top-auto [&_label>svg]:bottom-2.5 [&_label>svg]:translate-y-0' : 'items-center'}`} role="search" onSubmit={submit} data-testid="to-filters">
              {searchBox}
              {inline}
              {regionInRow}
              {engineerSelect}
              <div className="order-2 ml-auto flex items-center gap-2">
                <button type="submit" className="eq-btn2">
                  <Search className="h-3.5 w-3.5" aria-hidden /> Search
                </button>
                {clearButton || (
                  <button type="button" className="eq-btn2" onClick={clear}>
                    Clear
                  </button>
                )}
                {trailing}
              </div>
            </form>
  );
  if (rowFields) {
    return (
      <>
        <section className="eq-panel p-0">
          <button type="button" className="flex w-full items-center gap-3 px-5 py-3.5 text-left" aria-expanded={open} aria-controls="to-more-filters" onClick={toggleMore}>
            <ChevronRight className={`h-4 w-4 text-brand-500 ${open ? 'rotate-90' : ''}`} aria-hidden />
            <span>
              <span className="block font-semibold text-ink">More filters{more > 0 ? ` (${more})` : ''}</span>
              <span className="block text-[13px] text-muted">Priority, Sales agent, Customer, Ref No, dates and files</span>
            </span>
          </button>
          {open && (
            <form id="to-more-filters" className="flex flex-wrap items-end gap-3 border-t border-line px-5 py-4" data-testid="to-more-filters" onSubmit={submit}>
              {panelFields}
            </form>
          )}
        </section>
        {labelled && <section className="eq-panel px-5 py-4">{filterForm}</section>}
        <section className="eq-panel p-0" aria-label="Incoming quotations and requests">
          <div className="space-y-3 px-4 pt-4">
            {heading}
            {!labelled && filterForm}
          </div>
          {children}
        </section>
      </>
    );
  }

  return (
    <form className="space-y-2" role="search" onSubmit={submit} data-testid="to-filters">
      <div className="flex flex-wrap items-center gap-2">
        {searchBox}
        <button type="submit" className="eq-btn2">
          {<Search className="h-3.5 w-3.5" aria-hidden />} Search
        </button>
        <button type="button" className="eq-btn2" aria-expanded={open} aria-controls="to-more-filters" onClick={toggleMore}>
          {sliders} More filters{more > 0 ? ` (${more})` : ''}
        </button>
        {inline}
        {clearButton}
        {trailing ? <div className="ml-auto flex items-center gap-2">{trailing}</div> : null}
      </div>
      {open && (
        <div id="to-more-filters" className="flex flex-wrap items-end gap-2 border border-line bg-brand-surface p-3" data-testid="to-more-filters">
          {panelFields}
        </div>
      )}
    </form>
  );
};
