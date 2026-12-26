import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RawMaterialMasterRecord } from '../../types';

interface Props {
  /** Selected raw material code (what is stored on the BOM line). */
  value: string;
  onChange: (code: string) => void;
  /** Raw material master, loaded once by the parent form. */
  options: readonly RawMaterialMasterRecord[];
  ariaLabel: string;
  disabled?: boolean;
}

const MAX_RESULTS = 50;
const labelOf = (m: RawMaterialMasterRecord) => `${m.rawMaterialCode} — ${m.description}`;

/**
 * Searchable raw material picker. Typing filters the master by code or description; Up/Down move, Enter selects,
 * Esc closes. The stored value is always the code, never the typed text.
 */
export const RawMaterialCombobox: React.FC<Props> = ({ value, onChange, options, ariaLabel, disabled }) => {
  const selected = useMemo(() => options.find((o) => o.rawMaterialCode.toUpperCase() === value.toUpperCase()), [options, value]);
  const [query, setQuery] = useState<string | null>(null); // null = show the selection, string = user is typing
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const terms = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const hits = terms.length
      ? options.filter((o) => terms.every((t) => `${o.rawMaterialCode} ${o.description}`.toLowerCase().includes(t)))
      : options;
    return hits.slice(0, MAX_RESULTS);
  }, [options, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery(null);
      }
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const choose = (m: RawMaterialMasterRecord) => {
    onChange(m.rawMaterialCode);
    setQuery(null);
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && open && results[active]) {
      e.preventDefault();
      choose(results[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery(null);
    }
  };

  const shown = query ?? (selected ? labelOf(selected) : value);

  return (
    <div ref={root} className="relative">
      <input
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        disabled={disabled}
        value={shown}
        placeholder="Search raw material code or description"
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        className="h-9 w-full rounded-field border border-slate-300 bg-white px-2 text-xs"
      />
      {open && (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-panel border border-slate-200 bg-white py-1 shadow-lg">
          {results.length === 0 && <li className="px-2 py-1.5 text-[11px] text-slate-500">No raw material matches.</li>}
          {results.map((m, i) => (
            <li
              key={m.rawMaterialCode}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(m);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-2 py-1.5 text-[11px] ${i === active ? 'bg-blue-50 text-blue-900' : 'text-slate-700'}`}
            >
              <span className="font-mono font-bold">{m.rawMaterialCode}</span> — {m.description}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
