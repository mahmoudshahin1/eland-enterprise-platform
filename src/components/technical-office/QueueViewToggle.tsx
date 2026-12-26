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
  const base = 'inline-flex h-9 items-center gap-1 px-2.5 text-xs font-bold border';
  const on = 'border-brand-600 bg-brand-600 text-white';
  const off = 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
  return (
    <div role="group" aria-label={label} className="inline-flex">
      <button type="button" aria-pressed={value === 'table'} onClick={() => onChange('table')} className={`${base} rounded-field focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 ${value === 'table' ? on : off}`}>
        <List className="h-3.5 w-3.5" />
        Table
      </button>
      <button type="button" aria-pressed={value === 'cards'} onClick={() => onChange('cards')} className={`${base} -ml-px rounded-field focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500 ${value === 'cards' ? on : off}`}>
        <LayoutGrid className="h-3.5 w-3.5" />
        Cards
      </button>
    </div>
  );
};
