import React, { useEffect, useState } from 'react';
import { LayoutGrid, List } from 'lucide-react';

export type QueueView = 'table' | 'cards';
const STORAGE_KEY = 'eland.to.queueView';

/** Per-viewer view preference; storage may be unavailable, so every access is guarded. */
export function useQueueView(): [QueueView, (v: QueueView) => void] {
  const [view, setView] = useState<QueueView>('table');
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (stored === 'cards' || stored === 'table') setView(stored);
    } catch {
      /* storage unavailable: keep the default */
    }
  }, []);
  const update = (next: QueueView) => {
    setView(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };
  return [view, update];
}

export const QueueViewToggle: React.FC<{ value: QueueView; onChange: (v: QueueView) => void }> = ({ value, onChange }) => {
  const base = 'inline-flex h-9 items-center gap-1 px-2.5 text-xs font-bold border';
  const on = 'border-brand-600 bg-brand-600 text-white';
  const off = 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50';
  return (
    <div role="group" aria-label="Queue view" className="inline-flex">
      <button type="button" aria-pressed={value === 'table'} onClick={() => onChange('table')} className={`${base} rounded-none ${value === 'table' ? on : off}`}>
        <List className="h-3.5 w-3.5" />
        Table
      </button>
      <button type="button" aria-pressed={value === 'cards'} onClick={() => onChange('cards')} className={`${base} -ml-px rounded-none ${value === 'cards' ? on : off}`}>
        <LayoutGrid className="h-3.5 w-3.5" />
        Cards
      </button>
    </div>
  );
};
