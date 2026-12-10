import React from 'react';

/** Shown while a lazily loaded screen downloads. */
export const RouteFallback: React.FC = () => (
  <div role="status" aria-live="polite" className="flex items-center gap-2 p-6 text-xs text-slate-500">
    <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
    Loading…
  </div>
);
