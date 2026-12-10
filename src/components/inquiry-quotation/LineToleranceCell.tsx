import React, { useEffect, useState } from 'react';
import type { CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { formatLineTolerance, resolveLineTolerance } from '../../domain/drumScheduleSummary';

interface LineToleranceCellProps {
  line: CommercialInquiryLineDto;
  editable: boolean;
  /** Saves the +/− tolerance (percent) of the line; rejects with the API error. */
  onCommit: (plusPercent: number, minusPercent: number) => Promise<void>;
}

const parsePercent = (raw: string): number | null => {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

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
    const p = parsePercent(plus);
    const m = parsePercent(minus);
    if (p == null && m == null) return;
    const nextPlus = p ?? m ?? 0;
    const nextMinus = m ?? nextPlus;
    if (nextPlus === saved.plusPercent && nextMinus === saved.minusPercent) return;
    setError(null);
    try {
      await onCommit(nextPlus, nextMinus);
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
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className={`w-12 rounded-none border px-1.5 py-1 text-xs font-semibold tabular-nums text-slate-800 focus:outline-none focus:ring-2 focus:ring-brand-500/30 ${
          value !== '' && parsePercent(value) == null ? 'border-red-300 bg-red-50' : 'border-slate-200 bg-white'
        }`}
      />
    </label>
  );

  return (
    <div className="min-w-[8rem]">
      <div className="flex items-center gap-1.5">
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
