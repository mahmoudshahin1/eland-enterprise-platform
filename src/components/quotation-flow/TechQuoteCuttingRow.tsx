import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, RotateCw } from 'lucide-react';
import type { DrumMasterRecord } from '../../types';
import { DrumSelectionWorkflowPanel, type DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import type { DrumScheduleRow } from '../common/DrumCuttingScheduleTable';
import { NoticeDialog } from '../ui/NoticeDialog';
import { flowErrorMessage, quotationFlowApi, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { formatMetres, lineTolerance } from './TechQuoteHelpers';
import { piecesOverProductionLimit } from '../../domain/linesReadyForCosting';
import { APPROVED_DRUM_SOURCE_WORDS, approvedDrumMisfit } from '../../domain/approvedCableDrum';
import {
  approvedPanelRows,
  blankPanelRow,
  drumRowsSignature,
  hasCompleteRow,
  hasHalfFilledRow,
  panelEngineering,
  panelRowsFromLine,
  panelRowsProblem,
  scheduleFromPanelRows,
} from './TechQuoteCuttingModel';

export interface TechQuoteCuttingRowProps {
  token: string;
  inquiryId: string;
  line: TechnicalLine;
  /** The Drum Master, loaded once by the grid for every open row. */
  drumMaster: DrumMasterRecord[];
  /** The holder of the quotation edits; everyone else sees the row read-only (the server refuses the write anyway). */
  canEdit: boolean;
  /** A change on this cable (another button of its row) is running: the row waits. */
  busy?: boolean;
  /** The server's words for why the row is read-only (the owner banner or the lock), or null. */
  readOnlyReason?: string | null;
  /** The server's new technical view after Save. */
  onUpdated: (next: TechnicalQuotation) => void;
  /** Tells the grid whether this row holds changes nobody saved. */
  onDirtyChange: (lineId: string, dirty: boolean) => void;
  /** Cancel or Close: the grid closes the row, asking first when it holds unsaved changes. */
  onRequestClose: () => void;
}

const positive = (value: string): number | null => {
  const n = Number(value);
  return value.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

/** What the server holds for this cable's cutting: the drums and the required length. A different key means another saved state. */
export const savedCuttingKey = (line: TechnicalLine): string => `${drumRowsSignature(panelRowsFromLine(line))}#${line.requestedLengthMeters ?? ''}`;

/**
 * Cutting lengths and drums of ONE cable, edited in a row under the cable on the Technical Office page (R13-6). It is the
 * old "Cutting & Drums" popup moved onto the screen: the same drum panel (lengths × drums, Auto / Manual, suggested drums with
 * fill, the Drum Master warnings), the required length, "Choose drums automatically", the check against the required length,
 * and Save / Cancel for this cable only. Nothing is saved until Save, and saving one cable leaves every other row alone.
 * The server decides what may be saved; a read-only holder sees the same row without the buttons.
 */
export const TechQuoteCuttingRow: React.FC<TechQuoteCuttingRowProps> = ({
  token,
  inquiryId,
  line,
  drumMaster,
  canEdit,
  busy: lineBusy = false,
  readOnlyReason = null,
  onUpdated,
  onDirtyChange,
  onRequestClose,
}) => {
  const [rows, setRows] = useState<DrumScheduleRow[]>([]);
  const [required, setRequired] = useState('');
  // The required length the drum panel works to: taken when the engineer leaves the box (or presses Enter),
  // so the automatic choice does not run on every key.
  const [committedRequired, setCommittedRequired] = useState('');
  const [panelKey, setPanelKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);
  // The panel's short layout is the popup's; the full one adds Auto / Manual selection and the list of suitable drums.
  const [allChoices, setAllChoices] = useState(true);
  const [mismatch, setMismatch] = useState<{ scheduledM: number; requiredM: number } | null>(null);
  const [choice, setChoice] = useState<'distribute' | 'total'>('distribute');
  const controlRef = useRef<DrumPlanControl | null>(null);
  const rowsRef = useRef<DrumScheduleRow[]>([]);
  const requiredRef = useRef('');
  // The drums the automatic choice made: saved as AUTO while they are left as they are.
  const automaticSignature = useRef<string | null>(null);
  const awaitingAutomatic = useRef(false);
  // The automatic choice made as the row opens is a proposal, not an edit: it does not count as unsaved.
  const absorbAutomatic = useRef(false);
  // What the row was started from (or last saved as): the row holds unsaved changes while it differs.
  const baseline = useRef({ signature: '', required: '' });
  // R13-14.6: the drum lines filled in from the cable's approved drum; said on screen while the rows are still those.
  const [suggested, setSuggested] = useState<string | null>(null);
  // Why the approved drum was passed over for the required length (the best fit is then chosen as before), or null.
  const [misfit, setMisfit] = useState<string | null>(null);
  // While the row started from the approved drum (or passed it over) and nobody saved it, the drum is checked again when what it was
  // checked with changes (the required length, the line's tolerance, the approved drum).
  const followsOffer = useRef(false);
  // The best fit the panel itself worked out last: lines that are exactly that are its choice, not the engineer's.
  const bestFit = useRef<string | null>(null);
  const appliedKey = useRef('');
  const dirtyRef = useRef(false);
  const reportRef = useRef({ lineId: line.id, report: onDirtyChange });
  reportRef.current = { lineId: line.id, report: onDirtyChange };

  const startFrom = (source: TechnicalLine) => {
    const saved = panelRowsFromLine(source);
    const length = source.requestedLengthMeters != null && source.requestedLengthMeters > 0 ? String(source.requestedLengthMeters) : '';
    // R13-14.6: nothing entered yet and the cable has an approved drum that holds the length: that is what the row starts with.
    const offer = !saved.length && canEdit ? source.approvedDrum ?? null : null;
    const why = offer ? approvedDrumMisfit(offer, positive(length), lineTolerance(source).plusPercent) : null;
    const approved = offer && !why ? approvedPanelRows(offer, positive(length), lineTolerance(source)) : null;
    setMisfit(why);
    followsOffer.current = Boolean(offer);
    bestFit.current = null;
    // Otherwise one empty drum line to start from (the panel then chooses the drums automatically).
    const start = saved.length || !canEdit ? saved : approved ?? [blankPanelRow(lineTolerance(source))];
    setSuggested(approved ? drumRowsSignature(approved) : null);
    setRows(start);
    rowsRef.current = start;
    setRequired(length);
    setCommittedRequired(length);
    requiredRef.current = length;
    automaticSignature.current = approved ? drumRowsSignature(approved) : source.drumSchedule?.source === 'AUTO' ? drumRowsSignature(saved) : null;
    // A cable with no drums yet: the panel chooses them automatically for the required length.
    awaitingAutomatic.current = canEdit && !approved && !hasCompleteRow(saved);
    absorbAutomatic.current = awaitingAutomatic.current;
    // The suggestion, like the automatic choice made as the row opens, is a proposal and not an edit.
    baseline.current = { signature: drumRowsSignature(approved ?? saved), required: length };
    appliedKey.current = savedCuttingKey(source);
    setError(null);
    setSavedNote(false);
    setMismatch(null);
    setPanelKey((k) => k + 1);
  };

  // Opening another cable (or a change of who may edit) starts again; a saved change to the same cable does not reset the editor.
  useEffect(() => {
    startFrom(line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, canEdit]);

  // Someone else saved this cable's cutting while the row was open and unchanged: show what is saved now.
  const savedKey = savedCuttingKey(line);
  useEffect(() => {
    if (savedKey === appliedKey.current || dirtyRef.current) return;
    startFrom(line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  const dirty = canEdit && (drumRowsSignature(rows) !== baseline.current.signature || required.trim() !== baseline.current.required.trim());
  dirtyRef.current = dirty;
  useEffect(() => {
    reportRef.current.report(reportRef.current.lineId, dirty);
  }, [dirty, line.id]);
  useEffect(
    () => () => {
      reportRef.current.report(reportRef.current.lineId, false);
    },
    []
  );

  const tolerance = useMemo(() => lineTolerance(line), [line]);
  const engineering = panelEngineering(line);
  const requiredM = positive(required);
  const tooLong = piecesOverProductionLimit(rows.map((r) => Number(r.cuttingLengthM)), line.productionLimitM);

  const changeRows = (next: DrumScheduleRow[]) => {
    rowsRef.current = next;
    setRows(next);
    if (awaitingAutomatic.current && hasCompleteRow(next)) {
      awaitingAutomatic.current = false;
      automaticSignature.current = drumRowsSignature(next);
      if (absorbAutomatic.current) {
        absorbAutomatic.current = false;
        baseline.current = { ...baseline.current, signature: automaticSignature.current };
      }
    }
  };

  /** Fills the drum lines from the cable's approved drum for this length; the panel opens on them. */
  const applyApproved = (length: number | null) => {
    if (!line.approvedDrum) return;
    const next = approvedPanelRows(line.approvedDrum, length, tolerance);
    const signature = drumRowsSignature(next);
    awaitingAutomatic.current = false;
    absorbAutomatic.current = false;
    automaticSignature.current = signature;
    setSuggested(signature);
    rowsRef.current = next;
    setRows(next);
    setPanelKey((k) => k + 1);
  };

  /** Leaves the drum lines to the automatic choice (the best fit): a fresh panel opens in automatic mode and optimizes the required length, as in Eland. */
  const startAutomaticChoice = () => {
    awaitingAutomatic.current = true;
    absorbAutomatic.current = false;
    setSuggested(null);
    const blank = [blankPanelRow(tolerance)];
    rowsRef.current = blank;
    setRows(blank);
    setPanelKey((k) => k + 1);
  };

  const misfitFor = (length: number | null) => (line.approvedDrum ? approvedDrumMisfit(line.approvedDrum, length, tolerance.plusPercent) : null);

  /**
   * R13-14.6: checks the offered drum again for this required length. Lines the engineer chose or typed are never refilled; suggested
   * lines and the automatic choice get the approved drum when it holds the length, and suggested lines it cannot hold go to the best fit.
   */
  const recheckOffer = (length: number | null) => {
    if (!followsOffer.current) return;
    const current = rowsRef.current;
    const signature = drumRowsSignature(current);
    const wasSuggested = signature === suggested;
    const why = misfitFor(length);
    if (!wasSuggested && hasCompleteRow(current) && signature !== automaticSignature.current && signature !== bestFit.current) {
      // The engineer's drums: only a message that is already shown follows.
      setMisfit((shown) => shown && why);
      return;
    }
    setMisfit(why);
    if (hasHalfFilledRow(current)) return;
    // Lines nobody edited stay a proposal after they are filled again, not an unsaved change.
    const unedited = signature === baseline.current.signature;
    if (line.approvedDrum && !why) {
      applyApproved(length);
      if (unedited) baseline.current = { ...baseline.current, signature: drumRowsSignature(rowsRef.current) };
    } else if (wasSuggested) {
      startAutomaticChoice();
      if (unedited) {
        baseline.current = { ...baseline.current, signature: '' };
        absorbAutomatic.current = true;
      }
    }
  };

  // A new line tolerance, or a changed approved drum (or what it holds), is a reason to check again, as a new required length is.
  const offerKey = `${tolerance.plusPercent} ${JSON.stringify(line.approvedDrum ?? null)}`;
  const checkedOffer = useRef(offerKey);
  useEffect(() => {
    if (checkedOffer.current === offerKey) return;
    checkedOffer.current = offerKey;
    recheckOffer(positive(requiredRef.current));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerKey]);

  const changeRequired = (value: string, commit = false) => {
    requiredRef.current = value;
    setRequired(value);
    if (!commit) return;
    setCommittedRequired(value);
    if (value !== committedRequired && line.approvedDrum) recheckOffer(positive(value));
  };

  const chooseAutomatically = () => {
    if (!requiredM) {
      setError('Enter the required length first.');
      return;
    }
    setError(null);
    setSavedNote(false);
    setCommittedRequired(required);
    // R13-14.6: the cable's approved drum ranks before the best fit when it holds the length ("Show all drum choices" still offers every drum).
    const why = misfitFor(requiredM);
    setMisfit(why);
    followsOffer.current = Boolean(line.approvedDrum);
    if (line.approvedDrum && !why) applyApproved(requiredM);
    else startAutomaticChoice();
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
      // What was just saved is the new starting point: the row stays open and holds nothing unsaved.
      baseline.current = { signature: drumRowsSignature(rowsRef.current), required: String(length) };
      followsOffer.current = false;
      const savedLine = next.lines.find((l) => l.id === line.id);
      if (savedLine) appliedKey.current = savedCuttingKey(savedLine);
      changeRequired(String(length), true);
      setSavedNote(true);
      onUpdated(next);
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
  const frozen = !canEdit || busy || lineBusy;

  return (
    <section
      onKeyDown={(e) => {
        // Escape leaves as Cancel does: the grid asks first when something is unsaved.
        if (e.key === 'Escape' && !e.defaultPrevented) onRequestClose();
      }}
      className="space-y-3 bg-white text-xs" data-testid="techquote-cutting-row" data-line-id={line.id} aria-label={`Cutting and drums of line ${line.lineNumber}`}>
      {/* The window's header shows the title; screen readers and this section keep it too. */}
      <h4 className="sr-only">Cutting Length and Drum Selection · line {line.lineNumber}</h4>

      {(dirty || savedNote) && (
        <div>
          {dirty && (
            <span className="rounded-chip bg-near-tint px-2.5 py-0.5 text-[12px] font-semibold text-near" role="status" data-testid="techquote-cutting-unsaved">
              • Unsaved changes
            </span>
          )}
          {!dirty && savedNote && (
            <span className="rounded-chip bg-success-50 px-2.5 py-0.5 text-[12px] font-semibold text-success-600" role="status" data-testid="techquote-cutting-saved">
              Saved
            </span>
          )}
        </div>
      )}

      {!canEdit && (
        <p className="border border-line bg-brand-surface px-3 py-2 text-[12px] font-semibold text-ink" role="status" data-testid="techquote-cutting-readonly">
          {readOnlyReason ?? 'Read only: you cannot change the cutting lengths of this quotation.'}
        </p>
      )}

      {tooLong.length > 0 && (
        <p className="border border-accent-500 bg-white px-3 py-2 text-[12px] font-semibold text-accent-700" role="alert" data-testid="techquote-cutting-too-long">
          {tooLong.map(formatMetres).join(', ')}: longer than production makes of this cable in one piece ({formatMetres(line.productionLimitM)}). Split it on more drums before you release.
        </p>
      )}

      {misfit && (
        <p className="border border-accent-500 bg-white px-3 py-2 text-[12px] font-semibold text-accent-700" role="alert" data-testid="techquote-cutting-approved-drum-misfit">
          {misfit}
        </p>
      )}

      {suggested !== null && !misfit && line.approvedDrum && drumRowsSignature(rows) === suggested && (
        <p className="border border-line bg-brand-surface px-3 py-2 text-[12px] font-semibold text-brand-700" role="note" data-testid="techquote-cutting-approved-drum">
          Suggested {APPROVED_DRUM_SOURCE_WORDS}: {line.approvedDrum.drumCode}, {formatMetres(line.approvedDrum.lengthM)} per drum. Change it freely.
        </p>
      )}

      {/* The panel fills this grid; the required length is the first field of its row and stays mounted when the panel starts again. */}
      <div className="grid grid-cols-3 gap-4 md:grid-cols-[repeat(3,minmax(0,272px))_1fr] [&>div.contents>*]:order-3 [&>div.contents>*]:col-span-3 md:[&>div.contents>*]:col-span-4 [&>div.contents>*]:min-w-0">
        <label className="!order-2 !col-span-1 !col-start-1 block text-[13px]">
            <span className="font-semibold text-ink">Required length (m)</span>
            <input
              type="number"
              min={0}
              inputMode="decimal"
              value={required}
              disabled={frozen}
              onChange={(e) => {
                setSavedNote(false);
                changeRequired(e.target.value);
              }}
              onBlur={(e) => changeRequired(e.target.value, true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') changeRequired((e.target as HTMLInputElement).value, true);
              }}
              className="eq-input mt-1.5 w-full tabular-nums disabled:bg-slate-50"
              data-testid="techquote-cutting-required"
              aria-label={`Required length (m) for the cutting of line ${line.lineNumber}`}
            />
          </label>
      <DrumSelectionWorkflowPanel
        key={panelKey}
        cableCode={line.materialNumber || 'Custom cable'}
        cableDescription={line.description || ''}
        cableDiameterMm={engineering.diameterMm}
        approxWeightKgKm={engineering.weightKgPerKm}
        drums={drumMaster}
        jwtToken={token}
        rows={rows}
        cableTolerancePercent={String(tolerance.plusPercent)}
        onCableToleranceChange={() => undefined}
        onRowsChange={(next) => {
          setSavedNote(false);
          changeRows(next);
        }}
        onPlanValidityChange={(_valid, plan) => {
          if (plan?.selectionMethod !== 'AUTOMATIC') return;
          const worked = drumRowsSignature(plan.lines.map((l) => ({ drumCode: l.drumCode, noOfDrums: l.numberOfDrums, cuttingLengthM: l.cuttingLengthM })));
          // The panel reports its last plan again after edits, so only lines that are that plan count.
          if (worked && worked === drumRowsSignature(rowsRef.current)) bestFit.current = worked;
        }}
        error={null}
        readOnly={frozen}
        compact={!allChoices}
        design={{ lineNumber: line.lineNumber }}
        controlRef={controlRef}
        initialTotalRequiredM={positive(committedRequired)}
        maxPieceM={line.productionLimitM ?? null}
        onTotalRequiredCommit={(totalM) => changeRequired(String(totalM), true)}
        tolerance={tolerance}
        automaticTolerancePercent={tolerance.plusPercent}
      />
      </div>

      {(line.productionLimitM != null || engineering.note) && (
        <div className="flex flex-wrap items-center gap-4">
          {line.productionLimitM != null && (
            <p className="text-[12px] text-muted" data-testid="techquote-cutting-production-limit">
              The longest piece made: {formatMetres(line.productionLimitM)}
            </p>
          )}
        {engineering.note && (
          <p className="pb-2 text-[12px] text-accent-700" role="note" data-testid="techquote-cutting-engineering-note">
            {engineering.note}
          </p>
        )}
        </div>
      )}

      <p className="text-[12px] text-slate-500" data-testid="techquote-cutting-help">
        The automatic choice picks drums that hold each length plus the line's + tolerance (+{tolerance.plusPercent} %), then applies the line tolerance (+{tolerance.plusPercent} % / −{tolerance.minusPercent} %) to them.
      </p>

      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-800" role="alert" data-testid="techquote-cutting-error">
          {error}
        </p>
      )}

      {/* The buttons stay in view while the drums scroll, as the design's window foot does. */}
      <div className="sticky -bottom-5 z-10 flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white py-3">
        <span className="text-[12px] text-slate-500">Required {formatMetres(requiredM)} · tolerance +{tolerance.plusPercent} % / −{tolerance.minusPercent} %</span>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <>
              <button type="button" className="eq-btn inline-flex items-center gap-1" onClick={onSave} disabled={frozen} data-testid="techquote-save-cutting">
                <Check className="h-4 w-4" aria-hidden /> {busy ? 'Saving…' : 'Save'}
              </button>
              <button
                type="button"
                className="eq-btn2 inline-flex items-center gap-1"
                onClick={chooseAutomatically}
                disabled={frozen || !engineering.diameterMm || !engineering.weightKgPerKm}
                title="Choose the drums from the Drum Master for the required length (replaces the drum lines)"
                data-testid="techquote-suggest"
              >
                <RotateCw className="h-4 w-4" aria-hidden /> Choose drums automatically
              </button>
            </>
          )}
          <button
            type="button"
            className="eq-btn2"
            aria-pressed={allChoices}
            onClick={() => setAllChoices((v) => !v)}
            title="Show Automatic and Manual drum selection and the list of suitable drums"
            data-testid="techquote-cutting-choices"
          >
            {allChoices ? 'Hide drum choices' : 'Show all drum choices'}
          </button>
          <button type="button" className="eq-btn2" onClick={onRequestClose} disabled={busy} data-testid="techquote-cutting-cancel">
            {canEdit ? 'Cancel' : 'Close'}
          </button>
        </div>
      </div>

      {mismatch && (
        <NoticeDialog
          open
          tone="warning"
          plain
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
            { id: 'ok', label: 'OK, fix it and save', variant: 'primary' },
            { id: 'back', label: 'Keep editing', variant: 'secondary' },
          ]}
          onAction={(id) => void resolveMismatch(id)}
          onClose={() => setMismatch(null)}
        />
      )}
    </section>
  );
};
