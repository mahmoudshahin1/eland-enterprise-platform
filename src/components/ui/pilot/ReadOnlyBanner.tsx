import React from 'react';

/** R13-2 (D9): marks a pilot screen or preview as read-only — the pilot look never widens what a user may do. */
export const ReadOnlyBanner: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
  <div className="pilot-card pilot-card--solid px-3 py-2 text-[13px] font-semibold pilot-accent-text" role="status">
    {children || 'Preview only — this screen reads data, it never changes it.'}
  </div>
);
