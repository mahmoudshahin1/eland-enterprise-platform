import React, { useId } from 'react';

/** One group of a form that has several: its name at the start, its fields beside it (final design). */
export const FormGroup: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-x-7 gap-y-3 border-t border-line pt-[18px] first:border-t-0 first:pt-0 sm:grid-cols-[210px_minmax(0,1fr)]">
      <div>
        <h3 id={id} className="text-[14.5px] font-bold text-ink">{title}</h3>
        {hint && <p className="eq-muted mt-0.5">{hint}</p>}
      </div>
      <div className="min-w-0 space-y-3">{children}</div>
    </section>
  );
};
