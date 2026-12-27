import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Move3d, RotateCcw, Undo2, X } from 'lucide-react';
import { canUseWebGL } from '../inquiry-quotation/container3d/ContainerPlan2D';
import { CONTAINER_TYPE_CODES, type ContainerTypeCode } from '../../domain/stackingSafety/safetyTypes';
import type { ContainerStudyView, StudyPlanView } from '../../services/quotationFlowApiService';
import { TechQuoteArrangeSave } from './TechQuoteArrangeSave';
import { TechQuoteArrangeUnits } from './TechQuoteArrangeUnits';
import { useContainerArrangement } from './useContainerArrangement';

// The 3D scene (three.js) loads only when the engineer opens this panel in a browser that can draw it.
const TechQuoteArrangeScene = lazy(() => import('./TechQuoteArrangeScene'));

export interface TechQuoteContainerArrangeProps {
  token: string;
  inquiryId: string;
  view: ContainerStudyView;
  /** The plan on screen: what "Reset to calculated" goes back to. */
  plan: StudyPlanView;
  canEdit: boolean;
  adoptView: (v: ContainerStudyView) => void;
  onSaved: () => Promise<void> | void;
  onClose: () => void;
}

const STARTED: Record<'SAVED_MANUAL' | 'CALCULATED' | 'CALCULATED_SAVED_OUT_OF_DATE', string> = {
  SAVED_MANUAL: 'You start from the arrangement you saved by hand. The calculated plan never replaces it by itself.',
  CALCULATED: 'You start from the calculated plan, with each drum and pallet where the packing engine put it.',
  CALCULATED_SAVED_OUT_OF_DATE: 'The arrangement you saved by hand is out of date (the drums changed), so you start from the calculated plan. It stays saved until you save a new one.',
};

/**
 * R13-8B: arranging the containers by hand, inside the 3D scene and by fields and keys. Moving a drum or a pallet is checked here
 * (walls, floor space, two layers) and by the server (payload, stacking, size); a refused move snaps back and says why. Undo and
 * Reset to calculated are always there; Save arrangement keeps who saved it and when. The recommended plan is never changed by this.
 */
export const TechQuoteContainerArrange: React.FC<TechQuoteContainerArrangeProps> = ({ token, inquiryId, view, plan, canEdit, adoptView, onSaved, onClose }) => {
  const control = useContainerArrangement({ token, inquiryId, view, plan, adoptView, onSaved, enabled: canEdit });
  const webgl = useMemo(() => canUseWebGL(), []);
  const [newType, setNewType] = useState<ContainerTypeCode>('40HQ');
  const { arrangement, check } = control;
  const state = check?.state ?? null;
  const loads = check?.containers ?? [];
  const savedManual = Boolean(view.saved && view.saved.source === 'MANUAL');
  const usableTypes = CONTAINER_TYPE_CODES.filter((t) => view.containerFloors[t]?.usable);
  const floor = view.containerFloors[arrangement.containers[control.activeContainer]?.typeCode];

  return (
    <section className="space-y-3 border-2 border-brand-500 bg-white p-4" data-testid="techquote-arrange">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="inline-flex items-center gap-1 text-[13px] font-bold text-ink">
            <Move3d className="h-4 w-4" /> Arrange by hand
          </h3>
          {state && (
            <span
              className={`border px-2 py-0.5 text-[12px] font-semibold ${state === 'INVALID' ? 'border-accent-500 bg-orange-50 text-accent-700' : state === 'FINAL' ? 'border-green-700 bg-green-50 text-green-800' : 'border-amber-600 bg-amber-50 text-amber-800'}`}
              data-testid="techquote-arrange-state"
            >
              {state === 'INVALID' ? 'A rule is broken' : state === 'FINAL' ? 'Final: verified' : 'Preliminary: not verified'}
            </span>
          )}
          {control.busy && <span className="text-[12px] text-slate-500">Checking…</span>}
        </div>
        <button type="button" className="inline-flex items-center gap-1 text-[12px] text-brand-500 underline" onClick={onClose} data-testid="techquote-arrange-close">
          <X className="h-3.5 w-3.5" /> Close
        </button>
      </div>
      <p className="text-[12px] text-slate-600" data-testid="techquote-arrange-started">
        {STARTED[control.startedFrom]}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={control.undo} disabled={!control.canUndo || control.busy} data-testid="techquote-arrange-undo">
          <Undo2 className="h-3.5 w-3.5" /> Undo
        </button>
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={control.reset} disabled={control.isCalculated || control.busy} data-testid="techquote-arrange-reset">
          <RotateCcw className="h-3.5 w-3.5" /> Reset to calculated
        </button>
        {canEdit && (
          <span className="ml-2 inline-flex items-center gap-1">
            <label className="text-[12px] text-slate-700">
              <span className="sr-only">Type of the new container</span>
              <select className="border border-line p-1 text-[12px]" value={newType} onChange={(e) => setNewType(e.target.value as ContainerTypeCode)} aria-label="Type of the new container" data-testid="techquote-arrange-new-type">
                {usableTypes.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="eq-btn2" onClick={() => control.addContainerOf(newType)} disabled={control.busy} data-testid="techquote-arrange-add-container">
              Add container
            </button>
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Containers">
        {arrangement.containers.map((c, i) => {
          const figures = loads[i];
          return (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={control.activeContainer === i}
              className={`border px-2 py-1 text-[12px] ${control.activeContainer === i ? 'border-brand-500 bg-brand-500 font-semibold text-white' : 'border-line bg-white text-slate-700'}`}
              onClick={() => control.setActiveContainer(i)}
              data-testid={`techquote-arrange-container-${i + 1}`}
            >
              Container {i + 1} ({c.typeCode}) · {c.units.length} unit{c.units.length === 1 ? '' : 's'}
              {figures?.weightLoadPct != null ? ` · ${figures.weightLoadPct}% of payload` : ''}
            </button>
          );
        })}
      </div>

      {arrangement.containers.some((c) => c.units.length === 0) && (
        <p className="text-[12px] text-slate-500" data-testid="techquote-arrange-empty-note">
          A container with nothing in it is left out when you save.
        </p>
      )}

      {control.refusal && (
        <div className="border border-accent-500 bg-orange-50 p-2 text-[12px] text-accent-700" role="alert" data-testid="techquote-arrange-refusal">
          <p className="font-semibold">That move was refused. It is back where it was.</p>
          <p>{control.refusal.message}</p>
          <button type="button" className="mt-1 underline" onClick={control.clearRefusal} data-testid="techquote-arrange-refusal-dismiss">
            Dismiss
          </button>
        </div>
      )}

      {/* The design: the unit list beside the 3D view. */}
      <div className={webgl ? 'grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px] [&>*]:min-w-0' : 'space-y-3'}>
      {webgl ? (
        <div data-testid="techquote-arrange-3d">
          <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the 3D view…</p>}>
            <TechQuoteArrangeScene control={control} floor={floor} canEdit={canEdit} />
          </Suspense>
        </div>
      ) : (
        <p className="text-[12px] text-slate-500" data-testid="techquote-arrange-no3d">
          This browser cannot draw the 3D view. Move drums and pallets with the lists and fields below.
        </p>
      )}

      <TechQuoteArrangeUnits control={control} canEdit={canEdit} />

      </div>

      {check && (check.violations.length > 0 || check.missingData.length > 0) && (
        <div className="space-y-1 text-[12px]" data-testid="techquote-arrange-findings">
          {check.violations.length > 0 && (
            <ul className="list-disc pl-5 text-accent-700" data-testid="techquote-arrange-violations">
              {check.violations.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          )}
          {check.missingData.length > 0 && (
            <details data-testid="techquote-arrange-missing">
              <summary className="cursor-pointer font-semibold text-amber-800">Missing data ({check.missingData.length}): it keeps the plan preliminary</summary>
              <ul className="mt-1 list-disc pl-5 text-slate-700">
                {check.missingData.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      {check && check.pairs.length > 0 && (
        <ul className="space-y-0.5 text-[12px]" data-testid="techquote-arrange-pairs">
          {check.pairs.map((p) => (
            <li key={`${p.lowerId}-${p.upperId}`}>
              {p.result === 'CAN_STACK' ? 'Can stack' : p.result === 'CANNOT_STACK' ? 'Cannot stack' : 'Not checked'} · {p.upperLabel} on {p.lowerLabel}
              {p.reasons.length > 0 && <span className="text-accent-700"> — {p.reasons.join(' ')}</span>}
              {p.missing.length > 0 && <span className="text-amber-700"> — {p.missing.join('; ')}</span>}
            </li>
          ))}
        </ul>
      )}

      <TechQuoteArrangeSave control={control} canEdit={canEdit} savedManual={savedManual} />
    </section>
  );
};
