import React from 'react';

/** One fact in a key-facts block: a short label and its value; `tone` marks a fact that needs attention. */
export interface KeyFact {
  label: string;
  value: React.ReactNode;
  /** A smaller line under the value, such as "3 working days left". */
  hint?: React.ReactNode;
  tone?: 'normal' | 'attention' | 'late';
  testId?: string;
  /** A small icon beside the fact (the `cards` variant). */
  icon?: React.ComponentType<{ className?: string }>;
}

const HINT_TONE: Record<NonNullable<KeyFact['tone']>, string> = {
  normal: 'text-slate-500',
  attention: 'text-amber-700',
  late: 'text-red-700',
};

/**
 * Design-system key facts: a labelled grid of the facts a reader needs first, above the fold. The same look
 * as the Technical Office request's key facts block.
 */
export const KeyFacts: React.FC<{
  facts: KeyFact[];
  label?: string;
  testId?: string;
  className?: string;
  /** Each fact in its own small card with its icon, as on the record pages of the design. */
  cards?: boolean;
}> = ({
  facts,
  label = 'Key facts',
  testId,
  className = '',
  cards = false,
}) => (
  <section aria-label={label} data-testid={testId} className={className}>
    <dl className={cards ? 'flex flex-wrap gap-3' : 'grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4'}>
      {facts.map((fact) => (
        <div
          key={fact.label}
          className={cards ? 'relative min-w-[11rem] flex-1 rounded-panel border border-line bg-white py-2.5 pl-[58px] pr-4 shadow-card' : 'min-w-0'}
          data-testid={fact.testId}
        >
          {cards && fact.icon && (
            <span className="absolute left-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-field bg-tint text-brand-500" aria-hidden>
              <fact.icon className="h-[18px] w-[18px]" />
            </span>
          )}
          <dt className="text-[12px] font-medium text-muted">{fact.label}</dt>
          <dd className="mt-0.5 break-words text-[14px] font-semibold text-ink">{fact.value}</dd>
          {fact.hint && <dd className={`text-[12px] ${HINT_TONE[fact.tone ?? 'normal']}`}>{fact.hint}</dd>}
        </div>
      ))}
    </dl>
  </section>
);
