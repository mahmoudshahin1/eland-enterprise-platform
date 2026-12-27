import React, { useEffect, useState } from 'react';

/** A text or number cell that saves on Enter or when it loses focus; Escape puts the old value back. */
export const InlineEdit: React.FC<{
  value: string;
  label: string;
  type?: 'text' | 'number';
  disabled?: boolean;
  onSave: (value: string) => void;
  className?: string;
}> = ({ value, label, type = 'text', disabled, onSave, className }) => {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft.trim() === value.trim()) return;
    if (type === 'number') {
      const n = Number(draft);
      if (!Number.isFinite(n) || n <= 0) {
        setDraft(value);
        return;
      }
    }
    onSave(draft);
  };
  return (
    <input
      type={type}
      aria-label={label}
      title={label}
      className={`h-[38px] w-full rounded-field border border-line-strong bg-white px-2.5 text-[15px] focus:border-brand-500 focus:outline-none disabled:bg-slate-50 ${className ?? ''}`}
      value={draft}
      disabled={disabled}
      min={type === 'number' ? 0 : undefined}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(value);
      }}
    />
  );
};
