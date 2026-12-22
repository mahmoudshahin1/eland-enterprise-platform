import React from 'react';

export interface PeriodOption<T extends string> {
  value: T;
  label: string;
}

/** R13-2 (D9): a small segmented switch (e.g. Week / Month) — one value selected, a plain button per option. */
export function PeriodSwitch<T extends string>({ options, value, onChange }: { options: PeriodOption<T>[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="pilot-card inline-flex p-0.5 gap-0.5" role="tablist">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(opt.value)}
            className={`px-3 py-1 text-[13px] font-semibold rounded-[8px] ${active ? 'pilot-accent-bg text-white' : ''}`}
            style={active ? undefined : { color: 'var(--pilot-fg-subtle)' }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
