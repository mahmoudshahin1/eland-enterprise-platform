import React from 'react';

/**
 * R13-7B: the one small checkbox-style toggle labelled "Lagging" (quotation header, cable row, drum row). It shows what the
 * server resolved for that level. An explicit choice that differs from what the level would inherit is marked "changed here"
 * and can be reset to inherit. Nothing here works the rule out.
 */
export interface LaggingToggleProps {
  /** What it is for, in words ("quotation", "cable 2", "drum D1 at 500 m"), for the accessible name. */
  subject: string;
  lagged: boolean;
  changedHere: boolean;
  disabled: boolean;
  /** Why it cannot be changed (shown as the tooltip). */
  disabledReason?: string | null;
  onToggle: () => void;
  onReset: () => void;
  testId: string;
  /** Smaller, for a drum chip. */
  compact?: boolean;
}

export const TechQuoteLaggingToggle: React.FC<LaggingToggleProps> = ({ subject, lagged, changedHere, disabled, disabledReason, onToggle, onReset, testId, compact }) => (
  <span className={`inline-flex items-center gap-1 ${compact ? 'text-[11px]' : 'text-[12px]'}`} data-testid={`${testId}-box`}>
    <label className="inline-flex cursor-pointer items-center gap-1 font-semibold text-slate-700" title={disabled ? disabledReason ?? undefined : `Lagging for ${subject}`}>
      <input type="checkbox" checked={lagged} disabled={disabled} onChange={onToggle} aria-label={`Lagging for ${subject}`} data-testid={testId} />
      Lagging
    </label>
    {changedHere && (
      <>
        <span className="border border-[#f05335] px-1 text-[10px] font-bold uppercase text-[#f05335]" data-testid={`${testId}-changed`} title="Set here; it differs from what it inherits">
          changed here
        </span>
        {!disabled && (
          <button type="button" className="text-[10px] text-[#0050a2] underline" onClick={onReset} aria-label={`Reset lagging for ${subject}`} data-testid={`${testId}-reset`}>
            reset
          </button>
        )}
      </>
    )}
  </span>
);
