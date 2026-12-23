import React from 'react';
import type { StudyOptionView } from '../../services/quotationFlowApiService';
import { StackWord } from './TechQuoteContainerUnits';
import type { ContainerStudyControl } from './useContainerStudy';

/**
 * R13-8A: stacking, calculated by the server from size and weight. Two layers at most. The engineer may look at the stacked plan and,
 * if it is the one wanted, confirms it by pressing Confirm stacking: the confirmation (and any NOT CHECKED pair) is saved with the
 * plan. Nothing here can override CANNOT STACK: the button is off while any pair of the plan cannot stack, and the server refuses it anyway.
 */
export const TechQuoteContainerStacking: React.FC<{ option: StudyOptionView; control: ContainerStudyControl; note: string; canEdit: boolean }> = ({ option, control, note, canEdit }) => {
  const stacked = option.stacked;
  const showing = control.stackedOn && stacked;
  const blocked = Boolean(showing && stacked!.pairs.some((p) => p.result === 'CANNOT_STACK'));
  const unchecked = showing ? stacked!.pairs.filter((p) => p.result === 'NOT_CHECKED') : [];
  return (
    <section className="space-y-2 border border-[#ccdcec] bg-white p-3" data-testid="techquote-container-stacking">
      <h3 className="text-[12px] font-bold uppercase text-[#002f60]">Stacking</h3>
      <p className="text-[12px] text-slate-600" data-testid="techquote-container-stacking-note">{note}</p>
      {!stacked ? (
        <p className="text-[12px] text-slate-700" data-testid="techquote-container-no-stacking">No drum of this plan can stand on another by calculation: it stays on one layer. The answer for each drum is in the table below.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="eq-btn2" aria-pressed={Boolean(showing)} onClick={() => control.setStackedOn(!showing)} data-testid="techquote-container-stack-toggle">
              {showing ? 'Back to one layer' : `Show it stacked two high (${stacked.mix})`}
            </button>
            {showing && canEdit && (
              <button
                type="button"
                className="eq-btn2 font-semibold"
                onClick={control.confirmStacking}
                disabled={blocked || control.confirmed}
                title={blocked ? 'A drum that cannot stand on another cannot be stacked: nobody can confirm it.' : undefined}
                data-testid="techquote-container-confirm-stacking"
              >
                {control.confirmed ? 'Stacking confirmed by you' : 'Confirm stacking'}
              </button>
            )}
          </div>
          {showing && (
            <ul className="space-y-1 text-[12px]" data-testid="techquote-container-pairs">
              {stacked.pairs.map((p) => (
                <li key={`${p.lowerId}-${p.upperId}`}>
                  <StackWord result={p.result} /> · {p.upperLabel} on {p.lowerLabel}
                  {p.reasons.length > 0 && <span className="text-[#f05335]"> — {p.reasons.join(' ')}</span>}
                  {p.missing.length > 0 && <span className="text-amber-700"> — not checked: {p.missing.join('; ')}</span>}
                </li>
              ))}
            </ul>
          )}
          {showing && unchecked.length > 0 && (
            <p className="text-[12px] text-amber-800" data-testid="techquote-container-notchecked">
              {unchecked.length} pair{unchecked.length === 1 ? '' : 's'} could not be checked. Confirming saves this with the plan, which stays preliminary.
            </p>
          )}
          {showing && !control.confirmed && <p className="text-[12px] text-slate-600">The stacked plan is saved only after you confirm it.</p>}
        </>
      )}
    </section>
  );
};
