import React from 'react';
import { TechQuoteLaggingToggle } from './TechQuoteLaggingToggle';
import type { TechQuotationPage } from './useTechQuotationPage';

/** R13-7B: the quotation's Lagging switch, in the page header (classic and pilot). Drums only; a cable or a drum can differ below it. */
export const TechQuoteLaggingSwitch: React.FC<{ page: Pick<TechQuotationPage, 'detail' | 'technical' | 'lagging'> }> = ({ page }) => {
  const { technical, lagging } = page;
  const view = technical.lagging;
  if (!view) return null;
  const on = view.mode === 'ON';
  return (
    <span className="inline-flex flex-wrap items-center gap-2" data-testid="techquote-lagging-switch">
      <TechQuoteLaggingToggle
        subject="the whole quotation"
        lagged={on}
        changedHere={false}
        disabled={!view.canChange || lagging.busy !== null}
        disabledReason={technical.lockedReason ?? 'The quotation is read-only.'}
        onToggle={() => void lagging.set({ level: 'QUOTATION' }, on ? 'OFF' : 'ON')}
        onReset={() => undefined}
        testId="techquote-lagging-quotation"
      />
      {lagging.error && (
        <span className="text-[12px] font-semibold text-accent-700" role="alert" data-testid="techquote-lagging-error">
          {lagging.error}
        </span>
      )}
    </span>
  );
};
