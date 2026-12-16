import React from 'react';

/** Item 16: the one loading card of the Technical Office screens (was a different plain line on each). */
export const TechnicalOfficeLoading: React.FC<{ text: string }> = ({ text }) => (
  <div role="status" aria-live="polite" className="eq-panel eq-panel-pad flex items-center gap-2 text-[14px] text-slate-600">
    <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-500" aria-hidden />
    {text}
  </div>
);
