import React from 'react';

/**
 * Item 10.5: the one loading piece. A card on its own (the default) or, with `inline`, a plain line
 * inside a panel, table cell or card that already has its own frame. Screens do not build their own.
 */
export type LoadingStateProps = {
  text: string;
  /** Inside a panel that already has a frame: no card of its own. */
  inline?: boolean;
  className?: string;
};

export const LoadingState: React.FC<LoadingStateProps> = ({ text, inline = false, className = '' }) => (
  <div
    role="status"
    aria-live="polite"
    className={`${inline ? '' : 'eq-panel eq-panel-pad '}flex items-center gap-2 text-[14px] text-slate-600 ${className}`.trim()}
  >
    <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand-200 border-t-brand-500" aria-hidden />
    {text}
  </div>
);
