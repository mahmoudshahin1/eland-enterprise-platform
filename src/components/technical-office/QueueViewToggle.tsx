import React, { useState } from 'react';
import { LayoutGrid, List } from 'lucide-react';

export type QueueView = 'table' | 'cards';

/**
 * Item 11: the one list/card toggle of the app. Every list-or-card screen opens on the table
 * (list) on every visit, for every role. Cards stay available, but the choice is not stored:
 * no localStorage, no URL parameter, so a reload or a new visit is back on the table.
 */
export const DEFAULT_QUEUE_VIEW: QueueView = 'table';

export function useQueueView(): [QueueView, (v: QueueView) => void] {
  const [view, setView] = useState<QueueView>(DEFAULT_QUEUE_VIEW);
  return [view, setView];
}

export const QueueViewToggle: React.FC<{ value: QueueView; onChange: (v: QueueView) => void; label?: string }> = ({
  value,
  onChange,
  label = 'View',
}) => {
  const base = 'inline-flex h-8 items-center gap-1.5 rounded-btn px-3 text-[13px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500';
  const on = 'bg-tint text-brand-500';
  const off = 'text-muted hover:text-brand-500';
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-btn border border-line-strong bg-white p-[3px]">
      <button type="button" aria-pressed={value === 'table'} onClick={() => onChange('table')} className={`${base} ${value === 'table' ? on : off}`}>
        <List className="h-3.5 w-3.5" aria-hidden />
        Table
      </button>
      <button type="button" aria-pressed={value === 'cards'} onClick={() => onChange('cards')} className={`${base} ${value === 'cards' ? on : off}`}>
        <LayoutGrid className="h-3.5 w-3.5" aria-hidden />
        Cards
      </button>
    </div>
  );
};
