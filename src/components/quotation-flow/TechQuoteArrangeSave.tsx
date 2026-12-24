import React from 'react';
import type { ContainerArrangeControl } from './useContainerArrangement';

/**
 * R13-8B: Save arrangement. An arrangement placed by hand is never the recommended plan, so it needs the engineer's reason; a stacked
 * one needs the engineer's confirmation (saved with who and when); a calculated plan put back over a saved manual arrangement needs
 * the engineer to say so. The server checks everything again and decides the state.
 */
export const TechQuoteArrangeSave: React.FC<{ control: ContainerArrangeControl; canEdit: boolean; savedManual: boolean }> = ({ control, canEdit, savedManual }) => {
  const needReason = !control.isCalculated;
  const calculatedOverManual = control.isCalculated && savedManual;
  const why: string[] = [];
  if (!control.changed) why.push('Nothing has changed since the saved plan.');
  if (control.check?.state === 'INVALID') why.push('A rule is broken: see the list above.');
  if (control.stacked && !control.confirmed) why.push('Confirm the stacking first.');
  if (needReason && control.rationale.trim().length < 10) why.push('Give the reason for arranging it by hand (at least 10 characters).');
  if (calculatedOverManual && !control.replaceManual) why.push('Tick the box to replace your saved arrangement with the calculated plan.');
  return (
    <section className="space-y-2 border border-[#ccdcec] bg-white p-3" data-testid="techquote-arrange-save-block">
      {control.stacked && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="eq-btn2 font-semibold" onClick={control.confirmStacking} disabled={!canEdit || control.confirmed || control.check?.state === 'INVALID'} data-testid="techquote-arrange-confirm-stacking">
            {control.confirmed ? 'Stacking confirmed by you' : 'Confirm stacking'}
          </button>
          <span className="text-[12px] text-slate-600">Drums stand two high in this arrangement. The confirmation, and any pair that could not be checked, is saved with it.</span>
        </div>
      )}
      {canEdit && needReason && (
        <label className="block text-[12px] font-semibold text-slate-700">
          Why you arranged it by hand (at least 10 characters)
          <textarea className="mt-1 w-full border border-[#ccdcec] p-2 text-[12px] font-normal" rows={2} value={control.rationale} onChange={(e) => control.setRationale(e.target.value)} data-testid="techquote-arrange-rationale" />
        </label>
      )}
      {canEdit && calculatedOverManual && (
        <label className="flex items-center gap-2 text-[12px] text-slate-700">
          <input type="checkbox" checked={control.replaceManual} onChange={(e) => control.setReplaceManual(e.target.checked)} data-testid="techquote-arrange-replace-manual" />
          Replace the arrangement I saved by hand with the calculated plan
        </label>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="eq-btn2 font-semibold" onClick={() => void control.save()} disabled={!control.canSave} data-testid="techquote-arrange-save">
            {control.saving ? 'Saving…' : 'Save arrangement'}
          </button>
          {!control.canSave && !control.saving && why.length > 0 && <span className="text-[12px] text-slate-600">{why[0]}</span>}
        </div>
      ) : (
        <p className="text-[12px] text-slate-600" data-testid="techquote-arrange-readonly">
          Only the engineer who holds the quotation, or a Technical Office manager, arranges and saves. You see the plan as it stands; moves are not checked or made from here.
        </p>
      )}
      {control.saveNotice && (
        <p className="text-[12px] font-semibold text-green-800" role="status" data-testid="techquote-arrange-saved">
          {control.saveNotice}
        </p>
      )}
      {control.saveError && (
        <p className="text-[12px] text-[#f05335]" role="alert" data-testid="techquote-arrange-save-error">
          {control.saveError}
        </p>
      )}
    </section>
  );
};
