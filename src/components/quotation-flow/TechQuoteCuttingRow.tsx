import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { DrumMasterRecord } from '../../types';
import { DrumSelectionWorkflowPanel, type DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import type { DrumScheduleRow } from '../common/DrumCuttingScheduleTable';
import { CuttingDrumFooter, DrumMismatchDialog, DrumPlanHeader } from '../common/CuttingDrumWindow';
import { flowErrorMessage, quotationFlowApi, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { formatMetres, lineTolerance } from './TechQuoteHelpers';
import { formatLineTolerance } from '../../domain/drumScheduleSummary';
import { piecesOverProductionLimit } from '../../domain/linesReadyForCosting';
import { APPROVED_DRUM_SOURCE_WORDS, approvedDrumMisfit } from '../../domain/approvedCableDrum';
import {
  approvedPanelRows,
  blankPanelRow,
  drumRowsSignature,
  drumToleranceSignature,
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
 * and Done / Cancel for this cable only. It looks and works as the customer's cutting window does. Nothing is saved until Done, and saving one cable leaves every other row alone.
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
  // `tolerances` is that of the saved drum lines ('' while nothing is saved).
  const baseline = useRef({ signature: '', required: '', tolerances: '' });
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
    baseline.current = { signature: drumRowsSignature(approved ?? saved), required: length, tolerances: drumToleranceSignature(saved) };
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

  // The line's tolerance put on the saved drum lines ("Apply line tolerance") changes nothing but their tolerance: still a change to save.
  const tolerancesChanged =
    baseline.current.tolerances !== '' && drumRowsSignature(rows) === baseline.current.signature && drumToleranceSignature(rows) !== baseline.current.tolerances;
  const dirty = canEdit && (drumRowsSignature(rows) !== baseline.current.signature || required.trim() !== baseline.current.required.trim() || tolerancesChanged);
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
    // A length typed by hand with no drum yet is the engineer's line, not the automatic choice still working: it says "choose a drum".
    const typed = rowsRef.current.some((r) => Number(r.cuttingLengthM) > 0);
    if (awaitingAutomatic.current && !typed && !hasCompleteRow(rowsRef.current) && engineering.diameterMm > 0 && engineering.weightKgPerKm > 0) {
      setError('The drums are still being chosen automatically. Press Done again in a moment, or set a drum by hand.');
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
      baseline.current = { signature: drumRowsSignature(rowsRef.current), required: String(length), tolerances: drumToleranceSignature(rowsRef.current) };
      followsOffer.current = false;
      const savedLine = next.lines.find((l) => l.id === line.id);
      if (savedLine) appliedKey.current = savedCuttingKey(savedLine);
      changeRequired(String(length), true);
      setSavedNote(true);
      onUpdated(next);
      // Done closes the window once it is saved. The grid is told first, so it does not ask about unsaved changes.
      reportRef.current.report(reportRef.current.lineId, false);
      onRequestClose();
    } catch (e) {
      setError(flowErrorMessage(e, 'The drums were not saved.'));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Done: the drums are checked against the required length first, as in the customer's window. Saved drums left as they are
   * close without a write; anything else on screen (an edit, or a proposal nobody saved yet) is saved.
   */
  const onDone = () => {
    const st = controlRef.current?.state();
    if (st && st.requiredM != null && st.scheduledM > 0 && st.mismatch) {
      setChoice('distribute');
      setMismatch({ scheduledM: st.scheduledM, requiredM: st.requiredM });
      return;
    }
    const nothingNew =
      !dirtyRef.current &&
      (`${drumRowsSignature(rowsRef.current)}#${positive(requiredRef.current) ?? ''}` === appliedKey.current ||
        (!awaitingAutomatic.current && !hasCompleteRow(rowsRef.current)));
    if (nothingNew) {
      onRequestClose();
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

  const frozen = !canEdit || busy || lineBusy;
  // Drums on screen that the page chose and nobody saved: nothing is on the line until Done.
  const onScreen = drumRowsSignature(rows);
  const unsavedSuggestion =
    canEdit &&
    !savedNote &&
    !hasCompleteRow(panelRowsFromLine(line)) &&
    hasCompleteRow(rows) &&
    [baseline.current.signature, suggested, automaticSignature.current, bestFit.current].includes(onScreen);

  return (
    <section
      onKeyDown={(e) => {
        // Escape leaves as Cancel does: the grid asks first when something is unsaved.
        if (e.key === 'Escape' && !e.defaultPrevented) onRequestClose();
      }}
      className="space-y-4" data-testid="techquote-cutting-row" data-line-id={line.id} aria-label={`Cutting and drums of line ${line.lineNumber}`}>
      {/* The window's header shows the title; this section keeps it too, with the line it belongs to. */}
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

      <DrumPlanHeader
        cableCode={line.materialNumber || 'Custom cable'}
        cableDescription={line.description || ''}
        required={
          <label className="inline-flex items-center gap-1.5 border border-blue-200 bg-white px-2.5 py-px text-[12px] text-slate-600">
            Required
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
              className="!h-6 !min-h-0 w-20 rounded-field border border-slate-300 bg-white !px-1.5 !py-0 text-[12px] font-semibold tabular-nums text-blue-700 disabled:border-transparent disabled:bg-transparent"
              data-testid="techquote-cutting-required"
              aria-label={`Required length (m) for the cutting of line ${line.lineNumber}`}
            />
            m
          </label>
        }
        tolerance={formatLineTolerance(tolerance)}
        onAddDrumLine={() => controlRef.current?.addDrumLine()}
        addDisabled={frozen}
      />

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
        compact
        headerless
        // Saved drum lines are shown as saved: opening never re-writes their tolerance (the panel offers to apply the line's).
        initialLifecycleStatus={line.drumSchedule?.rows?.length ? 'CONFIRMED' : null}
        controlRef={controlRef}
        initialTotalRequiredM={positive(committedRequired)}
        maxPieceM={line.productionLimitM ?? null}
        onTotalRequiredCommit={(totalM) => changeRequired(String(totalM), true)}
        tolerance={tolerance}
        automaticTolerancePercent={tolerance.plusPercent}
      />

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
        Line tolerance +{tolerance.plusPercent} % / −{tolerance.minusPercent} %. The automatic choice picks drums that hold each length plus the line's + tolerance (+{tolerance.plusPercent} %), then applies the line tolerance (+{tolerance.plusPercent} % / −{tolerance.minusPercent} %) to them.
      </p>

      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-800" role="alert" data-testid="techquote-cutting-error">
          {error}
        </p>
      )}

      {unsavedSuggestion && (
        <p className="border border-line bg-brand-surface px-3 py-2 text-[12px] font-semibold text-brand-700" role="status" data-testid="techquote-cutting-not-saved">
          These drums are suggested and not saved yet. Done saves them.
        </p>
      )}

      <CuttingDrumFooter>
        {canEdit ? (
          <>
            <button
              type="button"
              className="mr-auto inline-flex items-center gap-1 text-[13px] font-semibold text-brand-500 hover:underline disabled:opacity-50"
              onClick={chooseAutomatically}
              disabled={frozen || !engineering.diameterMm || !engineering.weightKgPerKm}
              title="Choose the drums from the Drum Master for the required length (replaces the drum lines)"
              data-testid="techquote-suggest"
            >
              <RotateCw className="h-3.5 w-3.5" aria-hidden /> Choose drums automatically
            </button>
            <button type="button" className="eq-btn2" onClick={onRequestClose} disabled={busy} data-testid="techquote-cutting-cancel">
              Cancel
            </button>
            <button type="button" className="eq-btn" onClick={onDone} disabled={frozen} data-testid="techquote-save-cutting">
              {busy ? 'Saving…' : 'Done'}
            </button>
          </>
        ) : (
          <button type="button" className="eq-btn" onClick={onRequestClose} data-testid="techquote-cutting-cancel">
            Close
          </button>
        )}
      </CuttingDrumFooter>

      {mismatch && (
        <DrumMismatchDialog
          wording="required"
          requiredM={mismatch.requiredM}
          scheduledM={mismatch.scheduledM}
          choice={choice}
          onChoiceChange={setChoice}
          onAction={(id) => void resolveMismatch(id)}
          onClose={() => setMismatch(null)}
        />
      )}
    </section>
  );
};
