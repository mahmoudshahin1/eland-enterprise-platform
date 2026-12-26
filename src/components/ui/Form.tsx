import React from 'react';

/**
 * Design-system form controls: Field wrapper, Input, Select, Textarea.
 * Consistent border/radius/typography with the UI Kit. Field renders a label,
 * optional required marker, and hint/error text.
 */
export interface FieldProps {
  label: React.ReactNode;
  required?: boolean;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}

export const Field: React.FC<FieldProps> = ({
  label,
  required,
  hint,
  error,
  htmlFor,
  className = '',
  children,
}) => (
  <div className={`block space-y-1.5 ${className}`}>
    <label htmlFor={htmlFor} className="text-[13px] font-semibold text-ink">
      {label}
      {required && <span className="text-error-500"> *</span>}
    </label>
    {children}
    {error ? (
      <p className="text-[13px] text-error-600">{error}</p>
    ) : hint ? (
      <p className="text-[13px] text-muted">{hint}</p>
    ) : null}
  </div>
);

const controlBase = 'eq-input w-full disabled:bg-brand-surface disabled:opacity-70 placeholder:font-normal placeholder:text-slate-400';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className = '', ...props }, ref) {
    return <input ref={ref} className={`${controlBase} ${className}`} {...props} />;
  },
);

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className = '', ...props }, ref) {
    return <select ref={ref} className={`${controlBase} ${className}`} {...props} />;
  },
);

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(function Textarea({ className = '', ...props }, ref) {
  return <textarea ref={ref} className={`${controlBase} ${className}`} {...props} />;
});
