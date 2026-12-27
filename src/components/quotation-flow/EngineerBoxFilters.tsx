import React, { useEffect, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { TO_STATUS_LABEL, type FlowToStatus } from '../../domain/quotationFlow';
import { MARKET_REGIONS, type MarketRegion, type QuotationPriority } from '../../services/quotationFlowApiService';
import { Button } from '../ui/Button';
import { Field, Input, Select } from '../ui/Form';
import { moreFiltersCount, type ExtendedFilters } from './ToFlowFilters';
import { EMPTY_FILTER, type FlowFilterValue } from './ToFlowModel';

type Props = { value: FlowFilterValue; onChange: (next: FlowFilterValue) => void; extended: ExtendedFilters };

/** The typed fields of the box's filters: they apply on Search or Apply, not on every letter. */
function useTyped({ value, onChange }: Pick<Props, 'value' | 'onChange'>) {
  const [text, setText] = useState({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' });
  useEffect(() => setText({ search: value.search, customer: value.customer || '', refNo: value.refNo || '' }), [value.search, value.customer, value.refNo]);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onChange({ ...value, search: text.search.trim(), customer: text.customer.trim(), refNo: text.refNo.trim() });
  };
  const clear = () => {
    setText({ search: '', customer: '', refNo: '' });
    onChange(EMPTY_FILTER);
  };
  return { text, setText, submit, clear };
}

const statusOptions = (statuses: string[]) =>
  statuses.map((st) => (
    <option key={st} value={st}>{TO_STATUS_LABEL[st as FlowToStatus] ?? st}</option>
  ));

/** The search row on top of the list: search, the list's status choice (My work), Search and Clear. */
export const EngineerBoxSearch: React.FC<Props & { withStatus?: boolean }> = ({ value, onChange, extended, withStatus }) => {
  const { text, setText, submit, clear } = useTyped({ value, onChange });
  return (
    <form className="flex flex-wrap items-center gap-2" role="search" onSubmit={submit} data-testid="to-filters">
      <label className="relative w-full max-w-[350px]">
        <span className="sr-only">Search</span>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
        <input
          type="search"
          className="eq-input w-full !rounded-btn !border-transparent !bg-brand-50 !pl-11 focus:!border-brand-500"
          placeholder="Number, customer, project, reference"
          value={text.search}
          onChange={(e) => setText({ ...text, search: e.target.value })}
        />
      </label>
      {withStatus && extended.statuses.length > 0 && (
        <label>
          <span className="sr-only">Status</span>
          <select className="eq-input !rounded-btn" value={value.status && extended.statuses.includes(value.status) ? value.status : ''} onChange={(e) => onChange({ ...value, status: e.target.value })}>
            <option value="">All</option>
            {statusOptions(extended.statuses)}
          </select>
        </label>
      )}
      <div className="flex items-center gap-2 md:ml-auto">
        <button type="submit" className="eq-btn2 !font-medium !text-ink">
          <Search className="h-4 w-4" aria-hidden /> Search
        </button>
        <button type="button" className="eq-btn2 !font-medium !text-ink" onClick={clear}>
          Clear
        </button>
      </div>
    </form>
  );
};

/** The folded "More filters" card under the list. */
export const EngineerBoxMoreFilters: React.FC<Props> = ({ value, onChange, extended }) => {
  const [open, setOpen] = useState(false);
  const { text, setText, submit, clear } = useTyped({ value, onChange });
  const set = (patch: Partial<FlowFilterValue>) => onChange({ ...value, ...patch });
  const more = moreFiltersCount(value);
  const person = (label: string, key: 'salesUserId' | 'engineerId', list: Array<{ id: string; name: string }>, extra?: React.ReactNode) => (
    <Field label={label} htmlFor={`to-f-${key}`}>
      <Select id={`to-f-${key}`} value={value[key] || ''} onChange={(e) => set({ [key]: e.target.value })}>
        <option value="">All</option>
        {extra}
        {list.map((p) => (
          <option key={p.id} value={p.id}>{p.name}</option>
        ))}
      </Select>
    </Field>
  );
  return (
    <section className="eq-panel p-0">
      <button type="button" className="flex w-full items-center gap-3 px-5 py-3.5 text-left" aria-expanded={open} aria-controls="to-more-filters" onClick={() => setOpen(!open)}>
        <ChevronRight className={`h-4 w-4 text-brand-500 ${open ? 'rotate-90' : ''}`} aria-hidden />
        <span>
          <span className="block font-semibold text-ink">More filters{more > 0 ? ` (${more})` : ''}</span>
          <span className="block text-[13px] text-muted">Region, priority, people, customer, dates</span>
        </span>
      </button>
      {open && (
        <form id="to-more-filters" className="grid grid-cols-1 gap-3 border-t border-line px-5 py-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="to-more-filters" onSubmit={submit}>
          {extended.optionsError && (
            <p role="alert" className="col-span-full text-[13px] text-error-600">
              The Sales agent and Engineer lists could not be loaded: {extended.optionsError}{' '}
              {extended.onRetryOptions && (
                <button type="button" className="font-semibold underline" onClick={extended.onRetryOptions}>
                  Retry
                </button>
              )}
            </p>
          )}
          <Field label="Region" htmlFor="to-f-region">
            <Select id="to-f-region" value={value.region} onChange={(e) => set({ region: e.target.value as MarketRegion | '' })}>
              <option value="">All regions</option>
              {MARKET_REGIONS.map((r) => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Priority" htmlFor="to-f-priority">
            <Select id="to-f-priority" value={value.priority} onChange={(e) => set({ priority: e.target.value as QuotationPriority | '' })}>
              <option value="">All</option>
              <option value="URGENT">Urgent</option>
              <option value="NORMAL">Normal</option>
            </Select>
          </Field>
          {extended.statuses.length > 0 && (
            <Field label="Status" htmlFor="to-f-status">
              <Select id="to-f-status" value={value.status && extended.statuses.includes(value.status) ? value.status : ''} onChange={(e) => set({ status: e.target.value })}>
                <option value="">All</option>
                {statusOptions(extended.statuses)}
              </Select>
            </Field>
          )}
          {person('Sales agent', 'salesUserId', extended.options?.salesAgents || [])}
          {person('Engineer', 'engineerId', extended.options?.engineers || [], <option value="none">Nobody (in the box)</option>)}
          <Field label="Customer" htmlFor="to-f-customer">
            <Input id="to-f-customer" value={text.customer} onChange={(e) => setText({ ...text, customer: e.target.value })} />
          </Field>
          <Field label="Ref No" htmlFor="to-f-ref">
            <Input id="to-f-ref" value={text.refNo} onChange={(e) => setText({ ...text, refNo: e.target.value })} />
          </Field>
          <Field label="From" htmlFor="to-f-from">
            <Input id="to-f-from" type="date" value={value.dateFrom || ''} max={value.dateTo || undefined} onChange={(e) => set({ dateFrom: e.target.value })} />
          </Field>
          <Field label="To" htmlFor="to-f-to">
            <Input id="to-f-to" type="date" value={value.dateTo || ''} min={value.dateFrom || undefined} onChange={(e) => set({ dateTo: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 text-[14px] text-ink">
            <input type="checkbox" checked={Boolean(value.hasAttachments)} onChange={(e) => set({ hasAttachments: e.target.checked })} /> Has attachments
          </label>
          {extended.showLateOnly !== false && (
            <label className="flex items-center gap-2 text-[14px] text-ink">
              <input type="checkbox" checked={Boolean(value.lateOnly)} onChange={(e) => set({ lateOnly: e.target.checked })} /> Late only
            </label>
          )}
          <div className="col-span-full flex gap-2">
            <Button type="submit">Apply</Button>
            <Button type="button" variant="secondary" onClick={clear}>Clear</Button>
          </div>
        </form>
      )}
    </section>
  );
};
