import React from 'react';

/** R13-2 (D9): a loading placeholder shaped like a Card, with a shimmer (off under reduced motion). */
export const SkeletonCard: React.FC<{ lines?: number; className?: string }> = ({ lines = 2, className = '' }) => (
  <div className={`pilot-card p-4 ${className}`} aria-hidden="true">
    <div className="pilot-skeleton h-4 w-2/3 mb-3" />
    {Array.from({ length: lines }).map((_, i) => (
      <div key={i} className="pilot-skeleton h-3 w-full mb-2 last:mb-0" />
    ))}
  </div>
);
