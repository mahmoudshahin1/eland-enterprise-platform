import React from 'react';
import { Steps } from './Steps';

export interface JourneyStep {
  title: string;
  subtitle?: string;
  /** One word for the compact row. */
  short?: string;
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
  compact = false,
  sayBelow = false,
}: {
  title?: string;
  description?: string;
  steps: JourneyStep[];
  current: number;
  note?: string;
  onStepClick?: (index: number) => void;
  /** One slim row of numbered segments: no heading, no subtitles. */
  compact?: boolean;
  /** Where the order stands is said under the steps ("Now with Finance. Step 6 of 7"), with no chip at the top. */
  sayBelow?: boolean;
}) {
  if (compact) {
    return (
      <nav aria-label={title} data-testid="journey-compact">
        <ol className="flex gap-1">
          {steps.map((step, i) => {
            const state = i + 1 < current ? 'done' : i + 1 === current ? 'now' : 'todo';
            return (
              <li key={step.title} className="min-w-0 flex-auto" data-state={state} aria-current={state === 'now' ? 'step' : undefined}>
                <button
                  type="button"
                  title={step.title}
                  aria-label={`${i + 1}. ${step.title}${state === 'done' ? ' (done)' : state === 'now' ? ' (now)' : ''}`}
                  onClick={() => onStepClick?.(i)}
                  className={`flex w-full flex-col items-center justify-center rounded-btn border px-0.5 py-1 text-[12px] font-semibold leading-tight sm:flex-row sm:gap-1.5 sm:text-[13px] ${
                    state === 'now' ? 'border-tint bg-tint text-ink' : 'border-line bg-white text-muted hover:border-brand-500'
                  }`}
                >
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border tabular-nums text-[12px] ${
                      state === 'now' ? 'border-brand-500 bg-brand-500 text-white' : state === 'done' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-line'
                    }`}
                  >
                    {i + 1}
                  </span>
                  <span className="max-w-full truncate">{step.short || step.title}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>
    );
  }
  const step = `Step ${Math.min(current, steps.length)} of ${steps.length}`;
  return (
    <section aria-label={title} className="eq-panel eq-panel-pad flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="eq-h2">{title}</h2>
          {description && !sayBelow ? <p className="eq-muted mt-0.5">{description}</p> : null}
        </div>
        {!sayBelow && <span className="eq-chip tabular-nums">{note || step}</span>}
      </div>
      <Steps
        label={title}
        onPick={onStepClick}
        items={steps.map((step, i) => ({ title: step.title, note: step.subtitle, state: i + 1 < current ? 'done' : i + 1 === current ? 'now' : 'todo' }))}
      />
      {sayBelow && (
        <p className="text-[14.5px] text-ink">
          {description} {current <= steps.length ? step : ''}
          {note ? <span className="block text-returned">{note}</span> : null}
        </p>
      )}
    </section>
  );
}
