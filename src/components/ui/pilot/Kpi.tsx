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

/**
 * A small inline KPI chip — a compact number for a row of secondary metrics beside a KpiHero. With `onSelect` it is a
 * button (the selected chip is solid accent); with `onOpen` the number also has a "Show" button that opens its list.
 */
export const KpiChip: React.FC<{
  label: string;
  value: React.ReactNode;
  tone?: StatusTone;
  selected?: boolean;
  onSelect?: () => void;
  onOpen?: () => void;
  testId?: string;
}> = ({ label, value, selected, onSelect, onOpen, testId }) => {
  const body = (
    <>
      <span className="block text-[11px] font-semibold uppercase tracking-wide" style={{ color: selected ? 'inherit' : 'var(--pilot-fg-subtle)' }}>
        {label}
      </span>
      <span className="block text-[18px] font-bold">{value}</span>
    </>
  );
  return (
    <div className={`pilot-card min-w-[96px] ${selected ? 'pilot-card--solid' : ''}`} data-testid={testId}>
      {onSelect ? (
        <button type="button" aria-pressed={Boolean(selected)} onClick={onSelect} className="block w-full px-3 py-2 text-left" data-testid={testId ? `${testId}-select` : undefined}>
          {body}
        </button>
      ) : (
        <div className="px-3 py-2">{body}</div>
      )}
      {onOpen && (
        <button type="button" onClick={onOpen} className="block w-full px-3 pb-2 text-left text-[11px] font-semibold underline" data-testid={testId ? `${testId}-open` : undefined} aria-label={`Show the list: ${label}`}>
          Show
        </button>
      )}
    </div>
  );
};
