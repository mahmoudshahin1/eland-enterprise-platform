import React from 'react';

/** One fact in a key-facts block: a short label and its value; `tone` marks a fact that needs attention. */
export interface KeyFact {
  label: string;
  value: React.ReactNode;
  /** A smaller line under the value, such as "3 working days left". */
  hint?: React.ReactNode;
  tone?: 'normal' | 'attention' | 'late';
  testId?: string;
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
export const KeyFacts: React.FC<{ facts: KeyFact[]; label?: string; testId?: string; className?: string }> = ({
  facts,
  label = 'Key facts',
  testId,
  className = '',
}) => (
  <section aria-label={label} data-testid={testId} className={className}>
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-4">
      {facts.map((fact) => (
        <div key={fact.label} className="min-w-0" data-testid={fact.testId}>
          <dt className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{fact.label}</dt>
          <dd className="mt-0.5 break-words text-[14px] font-semibold text-slate-900">{fact.value}</dd>
          {fact.hint && <dd className={`text-[12px] ${HINT_TONE[fact.tone ?? 'normal']}`}>{fact.hint}</dd>}
        </div>
      ))}
    </dl>
  </section>
);
