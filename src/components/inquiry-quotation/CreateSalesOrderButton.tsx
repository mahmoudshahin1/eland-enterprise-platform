import React from 'react';
import { ClipboardCheck, Loader2 } from 'lucide-react';

interface CreateSalesOrderButtonProps {
  label: string;
  busy: boolean;
  error: string | null;
  onClick: () => void;
  /** 'header' is the slim primary action next to the grand total; 'panel' is the larger one in the Quotation tab. */
  variant?: 'header' | 'panel';
}

export const CreateSalesOrderButton: React.FC<CreateSalesOrderButtonProps> = ({ label, busy, error, onClick, variant = 'header' }) => (
  <div className="flex flex-col items-end gap-1">
    <button
      type="button"
      disabled={busy}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-none bg-brand-600 font-bold text-white hover:bg-brand-700 disabled:opacity-60 ${
        variant === 'header' ? 'h-9 px-4 text-xs' : 'h-10 px-5 text-sm'
      }`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ClipboardCheck className="h-4 w-4" />}
      <span>{busy ? 'Creating…' : label}</span>
    </button>
    {error ? (
      <p role="alert" className="max-w-xs text-end text-[11px] text-red-700">
        {error}
      </p>
    ) : null}
  </div>
);
