import React from 'react';
import { Check } from 'lucide-react';

export interface JourneyStep {
  title: string;
  subtitle?: string;
}

/**
 * Order journey bar (redesign: "ORDER JOURNEY" step cards).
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
    <section aria-label={title} className="bg-white border border-[#ccdcec] px-4 py-3.5 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="eq-h2">{title}</h2>
          {description ? <p className="eq-muted mt-0.5">{description}</p> : null}
        </div>
        <span className="eq-chip bg-[#eef4fa] text-[#003d7c] tabular-nums">
          {note || `Step ${Math.min(current, steps.length)} of ${steps.length}`}
        </span>
      </div>
      <ol className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr))]">
        {steps.map((step, i) => {
          const n = i + 1;
          const done = n < current;
          const now = n === current;
          const Box = onStepClick ? 'button' : 'div';
          return (
            <li key={step.title} className="min-w-0">
              <Box
                type={onStepClick ? 'button' : undefined}
                onClick={onStepClick ? () => onStepClick(i) : undefined}
                aria-current={now ? 'step' : undefined}
                className={`w-full h-full text-left px-3 py-2.5 flex flex-col gap-1.5 min-w-0 ${
                  done
                    ? 'bg-[#eef4fa] border border-[#99b9da]'
                    : now
                      ? 'bg-white border-2 border-[#f05335]'
                      : 'bg-white border border-[#ccdcec]'
                } ${onStepClick ? 'hover:bg-[#eef4fa] cursor-pointer' : ''}`}
              >
                <span className="flex items-center justify-between gap-1.5">
                  {done ? (
                    <span className="inline-flex h-6 w-6 items-center justify-center bg-[#0050a2] text-white">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </span>
                  ) : now ? (
                    <span className="inline-flex h-6 w-6 items-center justify-center bg-[#f05335] text-black text-[13px] font-bold">{n}</span>
                  ) : (
                    <span className="inline-flex h-6 w-6 items-center justify-center border border-[#99b9da] text-[#3373b5] text-[13px]">{n}</span>
                  )}
                  {done ? <span className="eq-chip bg-[#0050a2] text-white">Done</span> : now ? <span className="eq-chip bg-[#fcddd7] text-black">Now</span> : null}
                </span>
                <strong className="text-[13px] text-black leading-snug">{step.title}</strong>
                {step.subtitle ? <span className="eq-muted leading-snug">{step.subtitle}</span> : null}
              </Box>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
