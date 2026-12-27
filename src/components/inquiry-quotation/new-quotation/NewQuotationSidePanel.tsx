import React from 'react';
import { Badge } from '../../ui/Badge';
import { Card } from '../../ui/Card';
import type { ReadinessCheck } from './newQuotationModel';

/** What must be done before saving, each item ticked as it is met. */
export const ReadinessPanel: React.FC<{ checks: ReadinessCheck[] }> = ({ checks }) => {
  const done = checks.filter((c) => c.ok).length;
  return (
    <Card
      title="Ready to save"
      action={<Badge tone={done === checks.length ? 'success' : 'near'}>{done} of {checks.length}</Badge>}
      role="region"
      aria-label="Ready to save"
      data-testid="intake-ready"
    >
      <ul className="m-0 list-none divide-y divide-line p-0">
        {checks.map((c) => (
          <li key={c.text} className="flex items-start gap-2.5 py-2.5 text-sm first:pt-0 last:pb-0">
            <span
              aria-hidden="true"
              className={`grid h-5 w-5 flex-none place-items-center rounded-full text-[12px] font-bold ${c.ok ? 'bg-success-50 text-success-500' : 'bg-near-tint text-near'}`}
            >
              {c.ok ? '✓' : '!'}
            </span>
            <span className={`min-w-0 ${c.ok ? 'text-muted' : 'font-semibold text-ink'}`}>
              <span className="sr-only">{c.ok ? 'Done: ' : 'Missing: '}</span>
              {c.text}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
};
