import React from 'react';
import { Check } from 'lucide-react';
import type { ContainerStudyView } from '../../services/quotationFlowApiService';
import { StateBadge } from './TechQuoteContainerCards';
import type { ContainerStudyControl } from './useContainerStudy';

/** R13-8A: what is missing, the reason for a plan that is not the recommended one, the Save plan button and what was saved. */
export const TechQuoteContainerSave: React.FC<{ view: ContainerStudyView; control: ContainerStudyControl; canEdit: boolean }> = ({ view, control, canEdit }) => {
  const plan = control.plan;
  if (!plan) return null;
  const needsConfirm = Boolean(plan.stacked && !control.confirmed);
  const needsReason = control.rationaleNeeded && control.rationale.trim().length < 10;
  const disabled = control.saving || needsConfirm || needsReason;
  return (
    <section className="space-y-2 border border-line bg-white p-3" data-testid="techquote-container-save">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-[12px] font-bold text-ink">This plan</h3>
        <StateBadge state={plan.state} />
        <span className="text-[12px] text-slate-600">
          {plan.mix}
          {plan.stacked ? ', stacked two high' : ', one layer'}
        </span>
      </div>
      {plan.missingData.length > 0 && (
        <details data-testid="techquote-container-missing">
          <summary className="cursor-pointer text-[12px] font-semibold text-amber-800">
            {plan.state === 'FINAL' ? `Missing data (${plan.missingData.length})` : `Preliminary: ${plan.missingData.length} data point${plan.missingData.length === 1 ? '' : 's'} not verified`}
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[12px] text-slate-700">
            {plan.missingData.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </details>
      )}
      {view.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-amber-800" data-testid="techquote-container-notes">
          {view.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {canEdit && control.rationaleNeeded && (
        <label className="block text-[12px] font-semibold text-slate-700">
          Why this plan, and not the recommended one (at least 10 characters)
          <textarea
            className="mt-1 w-full border border-line p-2 text-[12px] font-normal"
            rows={2}
            value={control.rationale}
            onChange={(e) => control.setRationale(e.target.value)}
            data-testid="techquote-container-rationale"
          />
        </label>
      )}
      {canEdit ? (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="eq-btn inline-flex items-center gap-1.5" onClick={() => void control.save()} disabled={disabled} data-testid="techquote-container-save-plan">
            <Check className="h-4 w-4" aria-hidden /> {control.saving ? 'Saving…' : 'Save plan'}
          </button>
          {needsConfirm && <span className="text-[12px] text-slate-600">Confirm the stacking first.</span>}
          {!needsConfirm && needsReason && <span className="text-[12px] text-slate-600">Give the reason for this plan first.</span>}
        </div>
      ) : (
        <p className="text-[12px] text-slate-600" data-testid="techquote-container-readonly">Only the engineer who holds the quotation, or a Technical Office manager, saves a plan.</p>
      )}
      {control.saveNotice && <p className="text-[12px] font-semibold text-green-800" role="status" data-testid="techquote-container-saved">{control.saveNotice}</p>}
      {control.saveError && (
        <div className="text-[12px] text-accent-700" role="alert" data-testid="techquote-container-save-error">
          <p>{control.saveError}</p>
          {control.saveMissing.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {control.saveMissing.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
