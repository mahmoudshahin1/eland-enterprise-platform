import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import type { ReadinessCheck } from './newQuotationModel';

/** What must be done before saving, each item ticked as it is met. */
export const ReadinessPanel: React.FC<{ checks: ReadinessCheck[] }> = ({ checks }) => {
  const required = checks.filter((c) => !c.warning);
  const done = required.filter((c) => c.ok).length;
  return (
    <section className="eq-card p-4 space-y-2.5" aria-labelledby="intake-ready-title" data-testid="intake-ready">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="intake-ready-title" className="eq-h2 text-brand-500">Ready to save</h2>
        <span className="text-[12px] tabular-nums text-slate-500">{done} of {required.length}</span>
      </div>
      <ul className="m-0 list-none space-y-2 p-0">
        {checks.map((c) => (
          <li key={c.text} className="flex items-start gap-2 text-sm" data-testid={c.warning ? 'intake-ready-warning' : undefined}>
            <span
              aria-hidden="true"
              className={`flex h-[18px] w-[18px] flex-none items-center justify-center text-xs text-white ${
                c.ok ? 'bg-brand-500' : c.warning ? 'border border-amber-600 bg-white text-amber-700' : 'border border-accent-500 bg-white text-accent-700'
              }`}
            >
              {c.ok ? '✓' : '!'}
            </span>
            <span className={c.ok ? 'text-slate-600' : 'text-ink'}>
              <span className="sr-only">{c.ok ? 'Done: ' : c.warning ? 'Warning: ' : 'Missing: '}</span>
              {c.text}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** Questions the agent could not answer from the BOQ, ready to copy into a reply to the customer. */
export const CustomerQuestionsPanel: React.FC<{ questions: string[] }> = ({ questions }) => {
  const [copied, setCopied] = useState(false);
  if (questions.length === 0) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(questions.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className="eq-card space-y-2 border-accent-500 p-4" aria-labelledby="intake-questions-title">
      <h2 id="intake-questions-title" className="eq-h2">Ask the customer</h2>
      {questions.map((q) => (
        <p key={q} className="m-0 text-sm">{q}</p>
      ))}
      <button type="button" onClick={() => void copy()} className="eq-btn2">
        {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
        {copied ? 'Copied' : 'Copy questions'}
      </button>
    </section>
  );
};

/** The agent's three outcomes in one short key. */
export const AgentKeyPanel: React.FC = () => (
  <section className="eq-card p-4 text-[13px] leading-relaxed" aria-labelledby="intake-key-title">
    <h2 id="intake-key-title" className="eq-h2 mb-1.5 text-brand-500">How the agent matches</h2>
    <dl className="m-0 space-y-1">
      <div><dt className="inline font-semibold">Exists</dt> <dd className="inline">a released cable matches every parameter given.</dd></div>
      <div><dt className="inline font-semibold">Close</dt> <dd className="inline">conductor, cores, size and voltage match; you pick.</dd></div>
      <div><dt className="inline font-semibold">New design</dt> <dd className="inline">no released cable matches; a design request goes to the Technical Office.</dd></div>
    </dl>
    <p className="m-0 mt-1.5 text-slate-600">Quantities are never guessed.</p>
  </section>
);
