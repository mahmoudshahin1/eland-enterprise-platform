import React, { useEffect, useRef, useState } from 'react';
import { CommercialInquiryLineDto } from '../../services/commercialInquiryApiService';
import { loadAuthoritativeCableCatalog } from '../../services/masterDataApiService';
import type { DrumMasterRecord } from '../../types';
import type { DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import { CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE, CuttingDrumFooter, CuttingDrumWindow, DrumMismatchDialog } from '../common/CuttingDrumWindow';
import {
  InquiryDrumPlanWorkflow,
  resolveLineCableEngineeringWithEstimate as resolveLineCableEngineering,
} from './InquiryDrumPlanWorkflow';

export { CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE };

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
    <>
      <CuttingDrumWindow onClose={onClose}>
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

        <CuttingDrumFooter>
          <button type="button" onClick={onDone} data-testid="drum-selection-done" className="eq-btn">
            Done
          </button>
        </CuttingDrumFooter>
      </CuttingDrumWindow>
      {mismatch && (
        <DrumMismatchDialog
          wording="order"
          requiredM={mismatch.requiredM}
          scheduledM={mismatch.scheduledM}
          choice={choice}
          onChoiceChange={setChoice}
          busy={resolving}
          onAction={(id) => void resolveMismatch(id)}
          onClose={() => setMismatch(null)}
        />
      )}
    </>
  );
};
