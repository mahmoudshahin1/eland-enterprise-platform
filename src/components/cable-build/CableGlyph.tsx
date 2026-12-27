import React from 'react';

/** The design's cable line icon: a sheath with three cores. */
export const CableGlyph: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 11a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM8.3 17a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2zM15.7 17a2.6 2.6 0 100-5.2 2.6 2.6 0 000 5.2z" />
  </svg>
);
