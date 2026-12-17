import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ruler, Sparkles, X } from 'lucide-react';
import { useDrumMasterList } from '../common/DrumMasterSelect';
import { DrumSelectionWorkflowPanel, type DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import type { DrumScheduleRow } from '../common/DrumCuttingScheduleTable';
import { CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE } from '../inquiry-quotation/InquiryCuttingDrumSelectionModal';
import { NoticeDialog } from '../ui/NoticeDialog';
import { flowErrorMessage, quotationFlowApi, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { formatMetres, lineTolerance } from './TechQuoteHelpers';
import {
  blankPanelRow,
  drumRowsSignature,
  hasCompleteRow,
  panelEngineering,
  panelRowsFromLine,
  panelRowsProblem,
  scheduleFromPanelRows,
} from './TechQuoteCuttingModel';

export { TechQuoteCuttingProgress } from './TechQuoteCuttingProgress';

export interface TechQuoteCuttingDialogProps {
  token: string;
  inquiryId: string;
  line: TechnicalLine | null;
  canEdit: boolean;
  onClose: () => void;
  /** The server's new technical view after Save. */
  onUpdated: (next: TechnicalQuotation) => void;
}

const positive = (value: string): number | null => {
  const n = Number(value);
  return value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Cutting & Drums for one cable, with the Eland (VIP) drum panel: the same drum table, summary and
 * automatic choice of drums from the Drum Master. A cable with no drums gets its drums chosen
 * automatically when it opens; "Choose drums automatically" does it again. Nothing is saved until Save,
 * which keeps the drums on the Technical Office line (the panel itself saves nothing).
 */
export const TechQuoteCuttingDialog: React.FC<TechQuoteCuttingDialogProps> = ({ token, inquiryId, line, canEdit, onClose, onUpdated }) => {
  const drums = useDrumMasterList(Boolean(line));
  const [rows, setRows] = useState<DrumScheduleRow[]>([]);
  const [required, setRequired] = useState('');
  // The required length the drum panel works to: taken when the engineer leaves the box (or presses Enter),
  // so the automatic choice does not run on every key.
  const [committedRequired, setCommittedRequired] = useState('');
  const [panelKey, setPanelKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<{ scheduledM: number; requiredM: number } | null>(null);
  const [choice, setChoice] = useState<'distribute' | 'total'>('distribute');
  const controlRef = useRef<DrumPlanControl | null>(null);
  const rowsRef = useRef<DrumScheduleRow[]>([]);
  const requiredRef = useRef('');
  // The drums the automatic choice made: saved as AUTO while they are left as they are.
  const automaticSignature = useRef<string | null>(null);
  const awaitingAutomatic = useRef(false);

  const lineId = line?.id ?? null;
  useEffect(() => {
    if (!line) return;
    const saved = panelRowsFromLine(line);
    // One empty drum line to start from (the panel then chooses the drums automatically).
    const start = saved.length || !canEdit ? saved : [blankPanelRow(lineTolerance(line))];
    const length = line.requestedLengthMeters != null && line.requestedLengthMeters > 0 ? String(line.requestedLengthMeters) : '';
    setRows(start);
    rowsRef.current = start;
    setRequired(length);
    setCommittedRequired(length);
    requiredRef.current = length;
    automaticSignature.current = line.drumSchedule?.source === 'AUTO' ? drumRowsSignature(saved) : null;
    // A cable with no drums yet: the panel chooses them automatically for the required length.
    awaitingAutomatic.current = canEdit && !hasCompleteRow(saved);
    setError(null);
    setMismatch(null);
    setPanelKey((k) => k + 1);
    // Opening another cable starts again; a saved change to the same cable does not reset the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineId]);

  const tolerance = useMemo(() => (line ? lineTolerance(line) : { plusPercent: 1, minusPercent: 1 }), [line]);
  if (!line) return null;
  const engineering = panelEngineering(line);
  const requiredM = positive(required);

  const changeRows = (next: DrumScheduleRow[]) => {
    rowsRef.current = next;
    setRows(next);
    if (awaitingAutomatic.current && hasCompleteRow(next)) {
      awaitingAutomatic.current = false;
      automaticSignature.current = drumRowsSignature(next);
    }
  };

  const changeRequired = (value: string, commit = false) => {
    requiredRef.current = value;
    setRequired(value);
    if (commit) setCommittedRequired(value);
  };

  const chooseAutomatically = () => {
    if (!requiredM) {
      setError('Enter the required length first.');
      return;
    }
    setError(null);
    setCommittedRequired(required);
    awaitingAutomatic.current = true;
    const blank = [blankPanelRow(tolerance)];
    rowsRef.current = blank;
    setRows(blank);
    // A fresh panel opens in automatic mode and optimizes the required length, as in Eland.
    setPanelKey((k) => k + 1);
  };

  const save = async () => {
    const length = positive(requiredRef.current);
    if (!length) {
      setError('Enter the required length first.');
      return;
    }
    if (awaitingAutomatic.current && !hasCompleteRow(rowsRef.current) && engineering.diameterMm > 0 && engineering.weightKgPerKm > 0) {
      setError('The drums are still being chosen automatically. Press Save again in a moment, or set a drum by hand.');
      return;
    }
    const problem = panelRowsProblem(rowsRef.current);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const drumSchedule = scheduleFromPanelRows(rowsRef.current, tolerance, automaticSignature.current);
      const next = await quotationFlowApi.updateLine(token, inquiryId, line.id, drumSchedule ? { drumSchedule, requestedLengthMeters: length } : { requestedLengthMeters: length });
      onUpdated(next);
      onClose();
    } catch (e) {
      setError(flowErrorMessage(e, 'The drums were not saved.'));
    } finally {
      setBusy(false);
    }
  };

  /** Save checks the drums against the required length first, as Done does in Eland. */
  const onSave = () => {
    const st = controlRef.current?.state();
    if (st && st.requiredM != null && st.scheduledM > 0 && st.mismatch) {
      setChoice('distribute');
      setMismatch({ scheduledM: st.scheduledM, requiredM: st.requiredM });
      return;
    }
    void save();
  };

  const resolveMismatch = async (action: string) => {
    setMismatch(null);
    if (action === 'back') return;
    const ctl = controlRef.current;
    if (!ctl) return;
    if (choice === 'total') await ctl.setTotalToScheduled();
    else ctl.distributeRest();
    // Let the panel hand back the new rows or total before saving them.
    await new Promise((r) => window.setTimeout(r, 0));
    void save();
  };

  const diff = mismatch ? mismatch.requiredM - mismatch.scheduledM : 0;
  const short = diff > 0;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-brand-900/70 p-4" data-testid="techquote-cutting-dialog">
      <div role="dialog" aria-modal="true" aria-labelledby="techquote-cutting-title" className="max-h-[92vh] w-full max-w-[1440px] overflow-y-auto border border-slate-200 bg-white text-xs">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="shrink-0 bg-brand-500 p-1.5 text-white">
              <Ruler className="h-4 w-4" />
            </div>
            <h3 id="techquote-cutting-title" className="font-display text-sm font-bold text-slate-900">
              {CUTTING_LENGTH_AND_DRUM_SELECTION_TITLE} <span className="font-normal text-slate-500">· line {line.lineNumber}</span>
            </h3>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-700" aria-label="Close cutting length and drum selection">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-end gap-4">
            <label className="block w-48 text-xs">
              <span className="text-[11px] font-medium text-slate-500">Required length (m)</span>
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={required}
                disabled={!canEdit || busy}
                onChange={(e) => changeRequired(e.target.value)}
                onBlur={(e) => changeRequired(e.target.value, true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') changeRequired((e.target as HTMLInputElement).value, true);
                }}
                className="mt-1 h-9 w-full border border-slate-300 bg-white px-3 text-[13px] font-semibold tabular-nums text-slate-900 disabled:bg-slate-50"
                data-testid="techquote-cutting-required"
              />
            </label>
            <p className="pb-2 text-[12px] text-slate-600">
              Ø {engineering.diameterMm ? `${engineering.diameterMm} mm` : '—'} · {engineering.weightKgPerKm ? `${engineering.weightKgPerKm} kg/km` : '—'}
            </p>
            {engineering.note && (
              <p className="pb-2 text-[12px] text-[#f05335]" role="note" data-testid="techquote-cutting-engineering-note">
                {engineering.note}
              </p>
            )}
          </div>

          <DrumSelectionWorkflowPanel
            key={panelKey}
            cableCode={line.materialNumber || 'Custom cable'}
            cableDescription={line.description || ''}
            cableDiameterMm={engineering.diameterMm}
            approxWeightKgKm={engineering.weightKgPerKm}
            drums={drums}
            jwtToken={token}
            rows={rows}
            cableTolerancePercent={String(tolerance.plusPercent)}
            onCableToleranceChange={() => undefined}
            onRowsChange={changeRows}
            onPlanValidityChange={() => undefined}
            error={null}
            readOnly={!canEdit || busy}
            compact
            controlRef={controlRef}
            initialTotalRequiredM={positive(committedRequired)}
            onTotalRequiredCommit={(totalM) => changeRequired(String(totalM), true)}
            tolerance={tolerance}
            automaticTolerancePercent={tolerance.plusPercent}
          />

          <p className="text-[12px] text-slate-500" data-testid="techquote-cutting-help">
            The automatic choice picks drums that hold each length plus the line's + tolerance (+{tolerance.plusPercent} %), then applies the line tolerance (+{tolerance.plusPercent} % / −{tolerance.minusPercent} %) to them.
          </p>

          {error && (
            <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-800" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
            <span className="text-[12px] text-slate-500">Required {formatMetres(requiredM)} · tolerance +{tolerance.plusPercent} % / −{tolerance.minusPercent} %</span>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
                {canEdit ? 'Cancel' : 'Close'}
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    className="eq-btn2 inline-flex items-center gap-1"
                    onClick={chooseAutomatically}
                    disabled={busy || !engineering.diameterMm || !engineering.weightKgPerKm}
                    title="Choose the drums from the Drum Master for the required length (replaces the drum lines)"
                    data-testid="techquote-suggest"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Choose drums automatically
                  </button>
                  <button type="button" className="eq-btn" onClick={onSave} disabled={busy} data-testid="techquote-save-cutting">
                    {busy ? 'Saving…' : 'Save'}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      {mismatch && (
        <NoticeDialog
          open
          tone="warning"
          testId="drum-mismatch"
          title={short ? `${formatMetres(diff)} of cable is not on a drum yet` : `The drums hold ${formatMetres(-diff)} more than the required length`}
          message={
            <>
              The cable needs <b>{formatMetres(mismatch.requiredM)}</b>, but the drums carry <b>{formatMetres(mismatch.scheduledM)}</b>. Choose how to fix it:
            </>
          }
          choices={[
            {
              id: 'distribute',
              label: short ? `Put the remaining ${formatMetres(diff)} on drums` : `Take ${formatMetres(-diff)} off the drums`,
              hint: short
                ? 'Adds drums with the same drum and cutting length as the last line (a shorter drum for any remainder).'
                : 'Removes or shortens drums from the end. The required length stays as it is.',
            },
            { id: 'total', label: `Change the required length to ${formatMetres(mismatch.scheduledM)}`, hint: 'Keeps the drums as they are.' },
          ]}
          selectedChoice={choice}
          onChoiceChange={(id) => setChoice(id as 'distribute' | 'total')}
          actions={[
            { id: 'back', label: 'Keep editing', variant: 'secondary' },
            { id: 'ok', label: 'OK, fix it and save', variant: 'primary' },
          ]}
          onAction={(id) => void resolveMismatch(id)}
          onClose={() => setMismatch(null)}
        />
      )}
    </div>
  );
};
