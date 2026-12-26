import React, { useId } from 'react';
import { Field, Input, Select } from '../../ui';

/** R13-7A: the small building blocks the packing and safety screens share. */

export const TextInput: React.FC<{ label: string; value: string; onChange: (v: string) => void; required?: boolean; hint?: string; inputMode?: 'decimal' | 'numeric' }> = ({ label, value, onChange, required, hint, inputMode }) => {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id} required={required}>
      <Input id={id} aria-label={label} value={value} inputMode={inputMode} required={required} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
};

export const SelectInput: React.FC<{ label: string; value: string; onChange: (v: string) => void; required?: boolean; hint?: string; children: React.ReactNode }> = ({ label, value, onChange, required, hint, children }) => {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id} required={required}>
      <Select id={id} aria-label={label} value={value} required={required} onChange={(e) => onChange(e.target.value)}>
        {children}
      </Select>
    </Field>
  );
};

export const CheckInput: React.FC<{ label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }> = ({ label, checked, onChange, testId }) => (
  <label className="inline-flex min-h-[36px] items-center gap-2 text-[14px] text-ink">
    <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={label} data-testid={testId} />
    {label}
  </label>
);

/** "" -> null, otherwise the typed text (the server checks it is a number). */
export const textOrNull = (v: string): string | null => (v.trim() === '' ? null : v.trim());

export const str = (v: number | string | null | undefined): string => (v === null || v === undefined ? '' : String(v));

export function dateOnly(iso: string | null | undefined): string {
  return iso ? iso.slice(0, 10) : '';
}
