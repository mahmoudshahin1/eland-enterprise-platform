import React, { useEffect, useRef, useState } from 'react';
import { Ruler, X } from 'lucide-react';
import { CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { loadAuthoritativeCableCatalog } from '../../services/masterDataApiService';
import type { DrumMasterRecord } from '../../types';
import type { DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import { NoticeDialog } from '../ui/NoticeDialog';
import {
  InquiryDrumPlanWorkflow,
  resolveLineCableEngineeringWithEstimate as resolveLineCableEngineering,
} from './InquiryDrumPlanWorkflow';

export const CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE = 'Cutting Length and Drum Selection';

export interface InquiryCuttingDrumSelectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  inquiryId: string;
  line: CommercialInquiryLineDto;
  drums: DrumMasterRecord[];
  jwtToken?: string | null;
  onConfirmed?: () => void;
  readOnly?: boolean;
}

export const InquiryCuttingDrumSelectionModal: React.FC<InquiryCuttingDrumSelectionModalProps> = ({
  isOpen,
  onClose,
  inquiryId,
  line,
  drums,
  jwtToken,
  onConfirmed,
  readOnly = false,
}) => {
  const [engineering, setEngineering] = useState(() => resolveLineCableEngineering(line));
  const controlRef = useRef<DrumPlanControl | null>(null);
  const [mismatch, setMismatch] = useState<{ scheduledM: number; requiredM: number } | null>(null);
  const [choice, setChoice] = useState<'distribute' | 'total'>('distribute');
  const [resolving, setResolving] = useState(false);

  const fmtM = (m: number) => `${Math.round(m).toLocaleString('en-US')} m`;

  /** rc8: Done checks the schedule against the required total before closing. */
  const onDone = () => {
    const st = controlRef.current?.state();
    if (!readOnly && st && st.requiredM != null && st.scheduledM > 0 && st.mismatch) {
      setChoice('distribute');
      setMismatch({ scheduledM: st.scheduledM, requiredM: st.requiredM });
      return;
    }
    onClose();
  };

  const resolveMismatch = async (action: string) => {
    if (action === 'back') {
      setMismatch(null);
      return;
    }
    const ctl = controlRef.current;
    if (!ctl) return;
    setResolving(true);
    try {
      if (choice === 'total') await ctl.setTotalToScheduled();
      else ctl.distributeRest();
      // Give the panel a moment to save and confirm the corrected plan before the window closes.
      let confirmed = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => window.setTimeout(r, 200));
        const st = controlRef.current?.state();
        if (!st) break;
        if (!st.mismatch && st.confirmed) {
          confirmed = true;
          break;
        }
      }
      setMismatch(null);
      // A plan that still cannot be confirmed (e.g. the drum is too small for this cutting length) stays open, so the
      // panel's own message tells the user what to change.
      if (confirmed) onClose();
    } finally {
      setResolving(false);
    }
  };

  useEffect(() => {
    setEngineering(resolveLineCableEngineering(line));
    const materialNumber = line.materialNumber?.trim();
    if (!materialNumber) return;
    let ignore = false;
    void loadAuthoritativeCableCatalog(jwtToken)
      .then((catalog) => {
        if (ignore) return;
        const match = catalog.data.find((row) => row.cableCode === materialNumber);
        if (!match) return;
        const diameter = Number(match.outerDiameterMm);
        const weight = Number(match.approxWeightKgKm);
        // A catalog gap must not erase values the line already carries.
        setEngineering((prev) => ({
          cableDiameterMm: Number.isFinite(diameter) && diameter > 0 ? diameter : prev.cableDiameterMm,
          approxWeightKgKm: Number.isFinite(weight) && weight > 0 ? weight : prev.approxWeightKgKm,
        }));
      })
      .catch(() => undefined);
    return () => {
      ignore = true;
    };
    // Re-run when the cable changes, not on every saved edit of the line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, line.materialNumber, jwtToken]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-brand-900/70 p-4 animate-fade-in">
      <div role="dialog" aria-modal="true" aria-label={CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE} className="bg-white rounded-panel border border-slate-200 w-full max-w-[1440px] text-[13px] max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b border-slate-100">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-field bg-brand-500 text-white shrink-0">
              <Ruler className="h-4 w-4" />
            </div>
            <h3 className="font-semibold text-sm text-slate-900 font-display">
              {CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-btn text-muted hover:text-slate-700"
            aria-label="Close cutting length and drum selection"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
        <InquiryDrumPlanWorkflow
          inquiryId={inquiryId}
          line={line}
          drums={drums}
          jwtToken={jwtToken}
          cableDiameterMm={engineering.cableDiameterMm}
          approxWeightKgKm={engineering.approxWeightKgKm}
          readOnly={readOnly}
          controlRef={controlRef}
          onConfirmed={() => {
            onConfirmed?.();
          }}
        />

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onDone}
            data-testid="drum-selection-done"
            className="eq-btn"
          >
            Done
          </button>
        </div>
        </div>
      </div>
      {mismatch ? (() => {
        const diff = mismatch.requiredM - mismatch.scheduledM;
        const short = diff > 0;
        return (
          <NoticeDialog
            open
            tone="warning"
            testId="drum-mismatch"
            title={short ? `${fmtM(diff)} of cable is not on a drum yet` : `The drums hold ${fmtM(-diff)} more than the order`}
            message={
              <>
                The order needs <b>{fmtM(mismatch.requiredM)}</b>, but the drums you scheduled carry{' '}
                <b>{fmtM(mismatch.scheduledM)}</b>. Choose how to fix it:
              </>
            }
            choices={[
              {
                id: 'distribute',
                label: short ? `Put the remaining ${fmtM(diff)} on drums` : `Take ${fmtM(-diff)} off the drums`,
                hint: short
                  ? 'Adds drums using the same drum type and cutting length as your last row (a shorter drum for any remainder).'
                  : 'Removes or shortens drums from the end of the schedule. The order total stays as it is.',
              },
              {
                id: 'total',
                label: `Change the order total to ${fmtM(mismatch.scheduledM)}`,
                hint: 'Keeps your drums exactly as they are and updates the required length of this line.',
              },
            ]}
            selectedChoice={choice}
            onChoiceChange={(id) => setChoice(id as 'distribute' | 'total')}
            actions={[
              { id: 'back', label: 'Keep editing', variant: 'secondary' },
              { id: 'ok', label: resolving ? 'Fixing…' : 'OK, fix it', variant: 'primary' },
            ]}
            busy={resolving}
            onAction={(id) => void resolveMismatch(id)}
            onClose={() => setMismatch(null)}
          />
        );
      })() : null}
    </div>
  );
};
