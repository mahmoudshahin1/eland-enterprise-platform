import React from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';

export const CONTROL = 'h-9 w-full rounded-none border border-slate-300 bg-white px-2 text-[13px] tabular-nums';
export const SAVE_BTN =
  'h-9 rounded-none border border-brand-600 bg-brand-600 px-3 text-[12px] font-bold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
export const GHOST_BTN =
  'h-9 rounded-none border border-slate-300 bg-white px-3 text-[12px] font-bold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

/** Fractions are stored (0.02 = 2 %) and edited as percentages. */
export const toPercent = (fraction: number | null | undefined): string =>
  fraction === null || fraction === undefined ? '' : String(Number((fraction * 100).toFixed(6)));
export const fromPercent = (text: string): number => Number((Number(text) / 100).toFixed(8));
export const isNumber = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text));

export const Th: React.FC<{ children?: React.ReactNode; right?: boolean }> = ({ children, right }) => (
  <th className={`whitespace-nowrap px-2 py-2 text-[11px] font-bold uppercase tracking-wide text-slate-500 ${right ? 'text-right' : 'text-left'}`}>{children}</th>
);

export const Cell: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <td className={`px-2 py-1.5 align-middle text-[13px] text-slate-800 ${className}`}>{children}</td>
);

export const TableFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="overflow-x-auto rounded-none border border-slate-200 bg-white">
    <table className="w-full min-w-[640px] border-collapse">{children}</table>
  </div>
);

export const Feedback: React.FC<{ error: string | null; notice: string | null }> = ({ error, notice }) => (
  <>
    {error && (
      <p role="alert" className="flex items-start gap-1.5 rounded-none border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {error}
      </p>
    )}
    {notice && !error && (
      <p role="status" className="flex items-start gap-1.5 rounded-none border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {notice}
      </p>
    )}
  </>
);

export const CurrencySelect: React.FC<{
  value: string;
  currencies: readonly string[];
  onChange: (value: string) => void;
  allowEmpty?: boolean;
  label: string;
}> = ({ value, currencies, onChange, allowEmpty, label }) => (
  <select aria-label={label} className={CONTROL} value={value} onChange={(e) => onChange(e.target.value)}>
    {allowEmpty && <option value="">—</option>}
    {value && !currencies.includes(value) && <option value={value}>{value}</option>}
    {currencies.map((c) => (
      <option key={c} value={c}>
        {c}
      </option>
    ))}
  </select>
);
