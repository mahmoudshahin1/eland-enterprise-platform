import React from 'react';
import type { ConfiguratorSelections } from '../../domain/cableConfigurator/cableConfiguratorFields';
import { evaluateLengthPlan } from '../../domain/orderLengthPlan';

/** Quantity of one line as typed: total metres, and optionally drums × cutting length (rc8). */
export interface LineQty {
  totalM: string;
  drums: string;
  cutM: string;
}
export interface ReleasedPick extends LineQty {
  materialNumber: string;
  description: string;
}
export interface DesignPick extends LineQty {
  id: string;
  selections: ConfiguratorSelections;
  construction: string;
  requestAnyway: boolean;
}
/** Total length + optional drums × cutting for one line, with a live check (rc8). */
export function LineQtyEditor({
  value,
  label,
  onChange,
}: {
  value: LineQty;
  label: string;
  onChange: (key: keyof LineQty, v: string) => void;
}) {
  return (
    <div className="mt-1.5">
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,0.8fr)_minmax(0,1fr)] gap-1.5">
        {(
          [
            ['totalM', 'Total (m)'],
            ['drums', 'Drums'],
            ['cutM', 'Cutting (m)'],
          ] as const
        ).map(([k, l]) => (
          <label key={k} className="flex min-w-0 flex-col gap-1 text-[12px] text-muted">
            {l}
            <input
              className="eq-input w-full !h-9 !px-2 text-[13px] tabular-nums"
              inputMode={k === 'drums' ? 'numeric' : 'decimal'}
              value={value[k]}
              placeholder={k === 'totalM' ? '' : 'optional'}
              aria-label={`${l} ${label}`}
              onChange={(e) => onChange(k, e.target.value)}
            />
          </label>
        ))}
      </div>
      <QtyPlanText value={value} />
    </div>
  );
}

export function QtyPlanText({ value }: { value: LineQty }) {
  const plan = evaluateLengthPlan(value);
  const tone =
    plan.status === 'PLANNED'
      ? 'text-success-500'
      : plan.status === 'TOTAL_ONLY'
        ? 'text-muted'
        : 'text-warning-700 font-semibold';
  return (
    <p className={`mt-1 text-[12px] leading-snug ${tone}`} data-testid="qty-plan">
      {plan.status === 'PLANNED' ? '✓ ' : plan.status === 'TOTAL_ONLY' ? '' : '⚠ '}
      {plan.message}
    </p>
  );
}
