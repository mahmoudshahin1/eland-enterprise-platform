import React from 'react';
import type { StatusTone } from './StatusPill';

/** R13-2 (D9): the headline number of a pilot screen — a large value, a label, and an optional trend note. */
export const KpiHero: React.FC<{ label: string; value: React.ReactNode; trend?: { direction: 'up' | 'down' | 'flat'; label: string } }> = ({ label, value, trend }) => (
  <div className="pilot-card pilot-card--solid p-5">
    <p className="text-[13px] font-semibold" style={{ color: 'var(--pilot-fg-subtle)' }}>
      {label}
    </p>
    <p className="text-[32px] font-extrabold leading-tight pilot-accent-text">{value}</p>
    {trend && (
      <p className="text-[12px] mt-1" style={{ color: 'var(--pilot-fg-subtle)' }}>
        {trend.direction === 'up' ? '▲' : trend.direction === 'down' ? '▼' : '—'} {trend.label}
      </p>
    )}
  </div>
);

/** A small inline KPI chip — a compact number for a row of secondary metrics beside a KpiHero. */
export const KpiChip: React.FC<{ label: string; value: React.ReactNode; tone?: StatusTone }> = ({ label, value }) => (
  <div className="pilot-card px-3 py-2 min-w-[96px]">
    <p className="text-[11px] font-semibold uppercase tracking-wide" style={{ color: 'var(--pilot-fg-subtle)' }}>
      {label}
    </p>
    <p className="text-[18px] font-bold">{value}</p>
  </div>
);
