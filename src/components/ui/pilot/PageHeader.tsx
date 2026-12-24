import React from 'react';

/** R13-2 (D9): a pilot screen's title, one line under it, and optional actions at the right. */
export const PageHeader: React.FC<{ title: string; subtitle?: string; actions?: React.ReactNode }> = ({ title, subtitle, actions }) => (
  <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
    <div>
      <h1 className="text-[20px] font-bold" style={{ color: 'var(--pilot-fg)' }}>
        {title}
      </h1>
      {subtitle && (
        <p className="text-[13px] mt-0.5" style={{ color: 'var(--pilot-fg-subtle)' }}>
          {subtitle}
        </p>
      )}
    </div>
    {actions && <div className="flex items-center gap-2">{actions}</div>}
  </div>
);
