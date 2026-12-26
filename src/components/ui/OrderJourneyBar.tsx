import React from 'react';
import { Steps } from './Steps';

export interface JourneyStep {
  title: string;
  subtitle?: string;
}

/**
 * Order journey bar (the shared Steps drawing, ui/Steps.tsx).
 * Steps before `current` are Done, `current` is Now (orange), later steps are plain. `current` is 1-based.
 */
export function OrderJourneyBar({
  title = 'Order journey',
  description,
  steps,
  current,
  note,
  onStepClick,
}: {
  title?: string;
  description?: string;
  steps: JourneyStep[];
  current: number;
  note?: string;
  onStepClick?: (index: number) => void;
}) {
  return (
    <section aria-label={title} className="eq-panel eq-panel-pad flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="eq-h2">{title}</h2>
          {description ? <p className="eq-muted mt-0.5">{description}</p> : null}
        </div>
        <span className="eq-chip tabular-nums">{note || `Step ${Math.min(current, steps.length)} of ${steps.length}`}</span>
      </div>
      <Steps
        label={title}
        onPick={onStepClick}
        items={steps.map((step, i) => ({ title: step.title, note: step.subtitle, state: i + 1 < current ? 'done' : i + 1 === current ? 'now' : 'todo' }))}
      />
    </section>
  );
}
