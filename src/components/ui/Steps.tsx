import React from 'react';
import { Check } from 'lucide-react';

export interface StepItem {
  title: string;
  /** Who has it, or the date it was done. */
  note?: React.ReactNode;
  state: 'done' | 'now' | 'todo';
}

/**
 * The steps of a quotation, a request or an order on one line: done in blue, now in orange, the rest plain. In a narrow
 * card the same steps stand under each other (a container query, so it follows the card and not the screen).
 */
export const Steps: React.FC<{ items: StepItem[]; label?: string; onPick?: (index: number) => void; /** With onPick: the step whose details are open below. */ openIndex?: number | null; testId?: string; className?: string }> = ({ items, label = 'Steps', onPick, openIndex, testId, className = '' }) => (
  <div className={`eq-steps ${className}`.trim()} data-testid={testId}>
    <ol aria-label={label}>
      {items.map((step, i) => (
        <li key={`${i}-${step.title}`} className="eq-step" data-state={step.state} aria-current={step.state === 'now' ? 'step' : undefined}>
          <i aria-hidden>{step.state === 'done' && <Check strokeWidth={3} />}</i>
          {onPick ? (
            <button type="button" className="rounded-btn text-start hover:underline" aria-expanded={openIndex === undefined ? undefined : openIndex === i} onClick={() => onPick(i)}>
              {step.title}
            </button>
          ) : (
            <b>{step.title}</b>
          )}
          {step.state !== 'todo' && <span className="sr-only">{step.state === 'done' ? ' (done)' : ' (now)'}</span>}
          {step.note != null && step.note !== '' && <small className="text-[12px]">{step.note}</small>}
        </li>
      ))}
    </ol>
  </div>
);
