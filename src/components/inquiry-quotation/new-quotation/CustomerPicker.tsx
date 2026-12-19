import React, { useEffect, useId, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { REGION_LABEL } from '../../../services/quotationFlowApiService';
import type { CustomerSearchState } from './useNewQuotation';

interface Props {
  customer: IntakeCustomerOption | null;
  query: string;
  onQuery: (q: string) => void;
  options: IntakeCustomerOption[];
  searchState: CustomerSearchState;
  onRetry: () => void;
  onPick: (c: IntakeCustomerOption) => void;
  onClear: () => void;
  /** The field is required (New Quotation); a filter leaves it optional. Default true. */
  required?: boolean;
}

const isVip = (c: IntakeCustomerOption) => c.defaultInquiryProcessCode === 'VIP_FAST_TRACK';

/** One customer in the list: name, then code, country and region on a quieter line. */
const OptionText: React.FC<{ c: IntakeCustomerOption }> = ({ c }) => (
  <>
    <span className="block font-semibold text-black">{c.name}</span>
    <span className="block text-[12px] text-[#3373b5]">
      {[c.code, c.countryCode, c.defaultMarketRegion ? REGION_LABEL[c.defaultMarketRegion] : null, isVip(c) ? 'VIP' : null]
        .filter(Boolean)
        .join(' · ')}
    </span>
  </>
);

/**
 * Customer search for New Quotation, built as an ARIA combobox: the list opens when the field is used and
 * closes after a pick; Up/Down move through the customers, Enter picks, Escape closes. It says when it is
 * loading, when nothing matches and when the search failed.
 */
export const CustomerPicker: React.FC<Props> = ({ customer, query, onQuery, options, searchState, onRetry, onPick, onClear, required = true }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusSearchNext = useRef(false);
  const listId = useId();
  const optionId = (i: number) => `${listId}-opt-${i}`;

  // A new result list starts with nothing highlighted.
  useEffect(() => setActive(-1), [options]);
  // After "Change", the search field takes the focus so the next customer can be typed at once.
  useEffect(() => {
    if (!customer && focusSearchNext.current) {
      focusSearchNext.current = false;
      inputRef.current?.focus();
    }
  }, [customer]);

  if (customer) {
    return (
      <div className="flex items-start gap-2 border border-[#0050a2] bg-[#f4f8fc] px-3 py-2 text-sm" data-testid="intake-customer-chosen">
        <div className="min-w-0 flex-1">
          <OptionText c={customer} />
        </div>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0050a2] hover:underline"
          onClick={() => {
            focusSearchNext.current = true;
            onClear();
          }}
        >
          <X className="h-3.5 w-3.5" aria-hidden /> Change
        </button>
      </div>
    );
  }

  const pick = (c: IntakeCustomerOption) => {
    setOpen(false);
    setActive(-1);
    onPick(c);
  };
  const showList = open && options.length > 0;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      if (options.length === 0) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (i < 0 ? (step === 1 ? 0 : options.length - 1) : (i + step + options.length) % options.length));
    } else if (e.key === 'Enter') {
      const chosen = active >= 0 ? options[active] : options.length === 1 ? options[0] : undefined;
      if (open && chosen) {
        e.preventDefault();
        pick(chosen);
      }
    } else if (e.key === 'Escape') {
      if (open) e.preventDefault();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div
      className="relative"
      onBlur={(e) => {
        // Keep the list open while focus moves inside it (the Try again button).
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#3373b5]" aria-hidden />
      <input
        ref={inputRef}
        role="combobox"
        aria-label="Search customer"
        aria-required={required}
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
        className="eq-input w-full pl-8"
        placeholder="Search name or code"
        value={query}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          onQuery(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <div className="absolute left-0 right-0 top-full z-20 max-h-72 overflow-auto border border-[#99b9da] bg-white shadow-[var(--shadow-raised)]">
          {searchState === 'loading' && options.length === 0 && <p className="m-0 px-3 py-2 text-sm text-[#3373b5]">Searching…</p>}
          {searchState === 'error' && (
            <p className="m-0 flex items-center gap-2 px-3 py-2 text-sm" role="alert">
              The customer list could not be loaded.
              <button type="button" className="font-semibold text-[#0050a2] underline" onMouseDown={(e) => e.preventDefault()} onClick={onRetry}>
                Try again
              </button>
            </p>
          )}
          {searchState === 'ready' && options.length === 0 && (
            <p className="m-0 px-3 py-2 text-sm text-slate-600" role="status">
              {query.trim() ? `No active customer matches "${query.trim()}".` : 'No active customers yet. Add one in Customer Master.'}
            </p>
          )}
          {options.length > 0 && (
            <ul className="m-0 list-none p-0" role="listbox" id={listId} aria-label="Customers">
              {options.map((o, i) => (
                <li
                  key={o.id}
                  id={optionId(i)}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(o)}
                  className={`cursor-pointer border-b border-[#eef4fa] px-3 py-2 text-left text-sm ${i === active ? 'bg-[#eef4fa]' : 'hover:bg-[#eef4fa]'}`}
                >
                  <OptionText c={o} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};
