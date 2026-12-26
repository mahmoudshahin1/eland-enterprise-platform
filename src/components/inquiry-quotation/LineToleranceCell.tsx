import React, { useEffect, useState } from 'react';
import type { CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { formatLineTolerance, resolveLineTolerance } from '../../domain/drumScheduleSummary';

interface LineToleranceCellProps {
  /** Only the line's id, number and tolerance are read (the Technical Office page passes its own line). */
  line: Pick<CommercialInquiryLineDto, 'id' | 'lineNumber' | 'cableTolerancePercent' | 'configurationPayload'>;
  editable: boolean;
  /** Saves the +/− tolerance (percent) of the line, or clears it with nulls; rejects with the API error. */
  onCommit: (plusPercent: number | null, minusPercent: number | null) => Promise<void>;
}

const parsePercent = (raw: string): number | null => {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

/**
 * What a blur in the tolerance cell does: nothing, clear the line tolerance (both boxes emptied,
 * Phase 6), or save + / − (a missing side takes the other one).
 */
export function lineToleranceCommitAction(
  plusRaw: string,
  minusRaw: string,
  saved: { plusPercent: number | null; minusPercent: number | null }
): { kind: 'none' } | { kind: 'clear' } | { kind: 'save'; plusPercent: number; minusPercent: number } {
  const p = parsePercent(plusRaw);
  const m = parsePercent(minusRaw);
  if (p == null && m == null) {
    if (plusRaw.trim() !== '' || minusRaw.trim() !== '') return { kind: 'none' }; // an invalid entry, not a clear
    if (saved.plusPercent == null && saved.minusPercent == null) return { kind: 'none' };
    return { kind: 'clear' };
  }
  const nextPlus = p ?? m ?? 0;
  const nextMinus = m ?? nextPlus;
  if (nextPlus === saved.plusPercent && nextMinus === saved.minusPercent) return { kind: 'none' };
  return { kind: 'save', plusPercent: nextPlus, minusPercent: nextMinus };
}

/** Cables & Requirements: the line's cable tolerance as + / − percent, passed on to Cutting & Drums. */
export const LineToleranceCell: React.FC<LineToleranceCellProps> = ({ line, editable, onCommit }) => {
  const saved = resolveLineTolerance(line);
  const [plus, setPlus] = useState(saved.plusPercent != null ? String(saved.plusPercent) : '');
  const [minus, setMinus] = useState(saved.minusPercent != null ? String(saved.minusPercent) : '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPlus(saved.plusPercent != null ? String(saved.plusPercent) : '');
    setMinus(saved.minusPercent != null ? String(saved.minusPercent) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, saved.plusPercent, saved.minusPercent]);

  if (!editable) return <span className="tabular-nums">{formatLineTolerance(saved)}</span>;

  const commit = async () => {
    const action = lineToleranceCommitAction(plus, minus, saved);
    if (action.kind === 'none') return;
    setError(null);
    try {
      if (action.kind === 'clear') await onCommit(null, null);
      else await onCommit(action.plusPercent, action.minusPercent);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the tolerance.');
    }
  };

  const input = (value: string, set: (v: string) => void, sign: '+' | '−') => (
    <label className="inline-flex items-center gap-0.5">
      <span className="text-[11px] font-bold text-slate-500">{sign}</span>
      <input
        type="number"
        min="0"
        max="100"
        step="any"
        inputMode="decimal"
        aria-label={`Tolerance ${sign === '+' ? 'plus' : 'minus'} percent for line ${line.lineNumber}`}
        value={value}
        onChange={(e) => set(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className={`w-12 rounded-field border px-1.5 py-1 text-xs font-semibold tabular-nums text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${
          value !== '' && parsePercent(value) == null ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'
        }`}
      />
    </label>
  );

  return (
    <div className="min-w-[8rem]">
      <div
        className="flex items-center gap-1.5"
        // Saves once focus leaves the whole cell, so moving from + to − (or emptying both to clear)
        // does not save an in-between value.
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void commit();
        }}
      >
        {input(plus, setPlus, '+')}
        {input(minus, setMinus, '−')}
        <span className="text-[11px] text-slate-400">%</span>
      </div>
      {error && (
        <p role="alert" className="mt-1 max-w-[12rem] text-[10px] font-semibold text-red-700">
          {error}
        </p>
      )}
    </div>
  );
};
