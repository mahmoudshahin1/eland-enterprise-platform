import React from 'react';
import type { ReadinessCheck } from './newQuotationModel';

/** What must be done before saving, each item ticked as it is met. */
export const ReadinessPanel: React.FC<{ checks: ReadinessCheck[] }> = ({ checks }) => {
  const done = checks.filter((c) => c.ok).length;
  return (
    <section className="eq-card p-4 space-y-2.5" aria-labelledby="intake-ready-title" data-testid="intake-ready">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="intake-ready-title" className="eq-h2 text-brand-500">Ready to save</h2>
        <span className="text-[12px] tabular-nums text-slate-500">{done} of {checks.length}</span>
      </div>
      <ul className="m-0 list-none space-y-2 p-0">
        {checks.map((c) => (
          <li key={c.text} className="flex items-start gap-2 text-sm">
            <span
              aria-hidden="true"
              className={`flex h-[18px] w-[18px] flex-none items-center justify-center text-xs text-white ${
                c.ok ? 'bg-brand-500' : 'border border-accent-500 bg-white text-accent-700'
              }`}
            >
              {c.ok ? '✓' : '!'}
            </span>
            <span className={c.ok ? 'text-slate-600' : 'text-ink'}>
              <span className="sr-only">{c.ok ? 'Done: ' : 'Missing: '}</span>
              {c.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};
