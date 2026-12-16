import React from 'react';
import { requestKeyFacts } from './technicalOfficeWorkPresentation';

/**
 * Item 16: the key facts block — the cable asked for, quantity and length, who sent it and when, and the
 * deadline — shown first, above the fold, on the request page and the design workbench.
 */
export const TechnicalOfficeKeyFacts: React.FC<{ facts: Parameters<typeof requestKeyFacts>[0] }> = ({ facts }) => {
  const rows = requestKeyFacts(facts);
  return (
    <section aria-label="Key facts" data-testid="to-key-facts" className="eq-panel eq-panel-pad">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
        {rows.map((row) => (
          <div key={row.label} className="min-w-0">
            <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{row.label}</dt>
            <dd className="mt-0.5 break-words text-[14px] font-semibold text-slate-900">{row.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
};
