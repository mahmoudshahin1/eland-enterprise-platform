import React from 'react';

/** R13-7A: the small building blocks the packing and safety screens share. */

export const inputClass = 'w-full border border-[#ccdcec] bg-white px-2 py-1 text-[12px] font-normal';

export const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode }> = ({ label, hint, children }) => (
  <label className="block text-[11px] font-semibold text-slate-600">
    {label}
    <div className="mt-1">{children}</div>
    {hint && <span className="mt-0.5 block text-[10px] font-normal text-slate-500">{hint}</span>}
  </label>
);

export const TextInput: React.FC<{ label: string; value: string; onChange: (v: string) => void; disabled?: boolean; hint?: string; inputMode?: 'decimal' | 'numeric' }> = ({ label, value, onChange, disabled, hint, inputMode }) => (
  <Field label={label} hint={hint}>
    <input className={inputClass} aria-label={label} value={value} disabled={disabled} inputMode={inputMode} onChange={(e) => onChange(e.target.value)} />
  </Field>
);

export const Badge: React.FC<{ tone: 'ok' | 'wait' | 'off'; children: React.ReactNode }> = ({ tone, children }) => (
  <span
    className={`inline-block border px-1.5 py-0.5 text-[10px] font-bold uppercase ${
      tone === 'ok' ? 'border-green-700 text-green-700' : tone === 'wait' ? 'border-[#f05335] text-[#f05335]' : 'border-slate-400 text-slate-500'
    }`}
  >
    {children}
  </span>
);

export const Notice: React.FC<{ tone?: 'error' | 'info'; children: React.ReactNode }> = ({ tone = 'info', children }) => (
  <p className={`text-[12px] ${tone === 'error' ? 'font-semibold text-[#f05335]' : 'text-slate-600'}`} role={tone === 'error' ? 'alert' : undefined}>
    {children}
  </p>
);

/** "" -> null, otherwise the typed text (the server checks it is a number). */
export const textOrNull = (v: string): string | null => (v.trim() === '' ? null : v.trim());

export const str = (v: number | string | null | undefined): string => (v === null || v === undefined ? '' : String(v));

export function dateOnly(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : '';
}
