import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CableGlyph } from '../cable-build/CableGlyph';
import { Activity, AlertTriangle, Calculator, CheckCircle2, ChevronDown, ChevronRight, Hand, Layers, Plus, Ruler, Scale, Weight, BarChart3, Cable, Check, Package, Truck } from 'lucide-react';
import { DashboardStatCard } from './DashboardStatCard';
import { Button } from '../ui/Button';
import {
  listDrumCandidatesViaApi,
  optimizeDrumPlanViaApi,
  validateDrumPlanViaApi,
  isDrumPlanApiAborted,
  isDrumPlanApiTimeout,
  type AuthoritativeDrumPlanDto,
  type DrumMasterEngineeringGapDto,
  type EvaluatedDrumCandidateDto,
} from '../../api/drumPlanApi';
import {
  applyAutomaticPlanToCuttingRequirements,
  cuttingLengthRequirementsFromSchedule,
  distinctPositiveCuttingLengths,
  formatSuitableDrumOptionLabel,
  patchDrumScheduleRow,
  removeOrResetDrumScheduleRow,
  planCoversCuttingLengthRequirements,
  resolveManualCandidateListUiState,
  resolveManualFocusRow,
  summarizeUnsuitableReasons,
  totalCableLengthFromDrumSchedule,
  type ManualCandidateFetchFailureKind,
} from '../../domain/drumOptimizationPresentation';
import type { DrumMasterRecord } from '../../types';
import { NOT_SUITABLE_SUFFIX } from './DrumMasterSelect';
import {
  checkScheduleAgainstTotal,
  drumMatchesDimensions,
  isDrumDimensionFilterEmpty,
  parsePositiveLengthM,
  scheduleRowsFromPlanLines,
  type DrumDimensionFilter,
} from '../../domain/totalLengthDrumPlan';
import { DrumCuttingScheduleTable, type DrumScheduleRow } from './DrumCuttingScheduleTable';
import { DrumDimensionTable, drumMaterialLabel } from './DrumDimensionTable';
import { resolveDrumDescription } from '../../services/drumMasterService';
import { drumPlanRowsSignature, evaluateAutoConfirmDrumPlan, evaluateDrumPlanConfirmReadiness, DRUM_PLAN_CONFIRMED_STATUS_LABEL, DRUM_PLAN_NOT_CONFIRMED_STATUS_LABEL } from '../../domain/drumPlanConfirmReadiness';
import { autoConfirmInquiryDrumPlanFromSchedule } from '../../services/confirmInquiryDrumPlanFromSchedule';
import {
  applyLineToleranceToDrumRows,
  formatLineTolerance,
  lineToleranceLocksDrumTolerance,
  summarizeDrumSchedule,
  type LineTolerance,
} from '../../domain/drumScheduleSummary';

/** In the design's cutting window the drum finder sits folded under the drum lines; elsewhere it is simply there. */
const Fold: React.FC<{ on: boolean; summary: string; children: React.ReactNode }> = ({ on, summary, children }) =>
  on ? (
    <details className="text-[13px]">
      <summary className="cursor-pointer py-1 font-semibold text-brand-500">{summary}</summary>
      <div className="mt-2">{children}</div>
    </details>
  ) : (
    <>{children}</>
  );

export type DrumSelectionMode = 'MANUAL' | 'AUTOMATIC';

/** Panel automatic path — HTTP only. Never runs the local optimization engine. */
export async function requestAutomaticDrumPlanFromPanel(input: {
  cable: { cableDiameterMm: number; approxWeightKgKm: number };
  rows: Array<{ cuttingLengthM?: number | string; noOfDrums?: number | string; numberOfDrums?: number | string }>;
  cableTolerancePercent: number;
  token?: string | null;
  signal?: AbortSignal | null;
}): Promise<AuthoritativeDrumPlanDto> {
  const requirements = cuttingLengthRequirementsFromSchedule(input.rows);
  if (!requirements.length) {
    throw new Error('Enter cutting length before automatic optimization.');
  }
  const api = await optimizeDrumPlanViaApi(
    {
      cable: input.cable,
      totalOrderLengthM: requirements[0].cuttingLengthM,
      requestedDrumCount: requirements[0].requestedDrumCount,
      requirements: requirements.map((requirement) => ({
        totalOrderLengthM: requirement.cuttingLengthM,
        requestedDrumCount: requirement.requestedDrumCount,
      })),
      cableTolerancePercent: input.cableTolerancePercent,
      drumTolerancePercent: 0,
    },
    { token: input.token, signal: input.signal }
  );
  return api.plan;
}


export interface DrumPlanControl {
  /** Scheduled metres, required metres (null when no total), confirmed flag. */
  state(): { scheduledM: number; requiredM: number | null; mismatch: boolean; confirmed: boolean; rowsCount: number };
  /** Make the required total equal to the scheduled length (then the plan confirms itself). */
  setTotalToScheduled(): Promise<void>;
  /** Add (or trim) drums so the schedule covers exactly the required total, reusing the last drum and cutting. */
  distributeRest(): void;
}

interface DrumSelectionWorkflowPanelProps {
  cableCode: string;
  cableDescription: string;
  cableDiameterMm: number;
  approxWeightKgKm: number;
  drums: DrumMasterRecord[];
  jwtToken?: string | null;
  rows: DrumScheduleRow[];
  cableTolerancePercent: string;
  onCableToleranceChange: (value: string) => void;
  onRowsChange: (rows: DrumScheduleRow[]) => void;
  onPlanValidityChange: (valid: boolean, plan: AuthoritativeDrumPlanDto | null) => void;
  error: string | null;
  inquiryId?: string | null;
  lineId?: string | null;
  initialLifecycleStatus?: string | null;
  onDrumPlanConfirmed?: () => void;
  /** Locks every drum edit. Editable inquiries leave this false, including after a plan is confirmed. */
  readOnly?: boolean;
  /** Last saved schedule. Used so a confirmed plan can be saved again after the rows change. */
  savedRows?: DrumScheduleRow[] | null;
  /**
   * The Technical Office window as the approved design draws it: five number cards, the fields in one row (the host
   * keeps the required length, first in that row), then the drum lines of this cable. `compact` still says whether the
   * drum choices show. The panel lays itself into the host's three-column grid, so the host's field stays mounted when
   * the panel starts again.
   */
  design?: { lineNumber: number };
  /** Inquiry modal layout: one total row, no suitable-drum cards, narrower inputs. */
  compact?: boolean;
  /** Pre-fills Total Required Length (m), e.g. with the current inquiry line length. */
  initialTotalRequiredM?: number | null;
  /** The longest piece production makes of the cable: the automatic choice gives no longer one. Left out: what the drums hold. */
  maxPieceM?: number | null;
  /**
   * Saves a changed Total Required Length (called on blur and before Confirm). It must only store the total:
   * the rows being edited here stay untouched.
   */
  onTotalRequiredCommit?: (totalM: number) => Promise<void> | void;
  /**
   * rc8: lets the host (Cutting Length & Drum Selection modal) read the schedule-vs-total state when the user
   * presses Done, and resolve a mismatch: set the total to the scheduled length, or distribute the rest.
   */
  controlRef?: React.MutableRefObject<DrumPlanControl | null>;
  /** Line tolerance entered in the Cables & Requirements table (read-only here). */
  tolerance?: LineTolerance | null;
  /**
   * + tolerance (%) the automatic drum choice must hold on top of each length (Technical Office: the line's +
   * tolerance, so a drum is never filled to its nominal capacity). Defaults to 0 (VIP keeps choosing as before).
   */
  automaticTolerancePercent?: number;
}

function drumSelectionDebug(message: string, payload?: Record<string, unknown>) {
  try {
    // Dev-only structured diagnostics — no customer PII.
    const meta = import.meta as ImportMeta & { env?: { DEV?: boolean } };
    if (meta.env?.DEV) {
      console.debug('[drum-selection]', message, payload ?? {});
    }
  } catch {
    /* ignore */
  }
}

export const DrumSelectionWorkflowPanel: React.FC<DrumSelectionWorkflowPanelProps> = ({
  cableCode,
  cableDescription,
  cableDiameterMm,
  approxWeightKgKm,
  drums,
  jwtToken,
  rows,
  cableTolerancePercent,
  onCableToleranceChange,
  onRowsChange: onRowsChangeProp,
  onPlanValidityChange,
  error,
  inquiryId = null,
  lineId = null,
  initialLifecycleStatus = null,
  onDrumPlanConfirmed,
  readOnly = false,
  savedRows = null,
  compact = false,
  design,
  initialTotalRequiredM = null,
  maxPieceM = null,
  onTotalRequiredCommit,
  controlRef,
  tolerance = null,
  automaticTolerancePercent = 0,
}) => {
  // Phase 6: the line tolerance set outside this modal is every drum line's +/− drum tolerance and
  // stays fixed here, so every schedule the panel emits carries it.
  const drumToleranceLocked = lineToleranceLocksDrumTolerance(tolerance);
  const onRowsChange = (next: DrumScheduleRow[]) => onRowsChangeProp(applyLineToleranceToDrumRows(next, tolerance));
  // Total Length First: a new line (no cutting lengths yet) opens in Automatic mode.
  // Lines that already have a schedule keep opening in Manual so nothing saved is replaced.
  const [mode, setMode] = useState<DrumSelectionMode>(() =>
    rows.some((r) => Number(r.cuttingLengthM) > 0) ? 'MANUAL' : 'AUTOMATIC'
  );
  const [targetTotalInput, setTargetTotalInput] = useState(() =>
    initialTotalRequiredM != null && initialTotalRequiredM > 0 ? String(initialTotalRequiredM) : ''
  );
  const committedTotalRef = useRef<number | null>(initialTotalRequiredM != null && initialTotalRequiredM > 0 ? initialTotalRequiredM : null);
  // The line total changed elsewhere (main table or a confirmed plan): follow it, keep the rows as they are.
  useEffect(() => {
    if (initialTotalRequiredM == null || !(initialTotalRequiredM > 0)) return;
    committedTotalRef.current = initialTotalRequiredM;
    setTargetTotalInput(String(initialTotalRequiredM));
  }, [initialTotalRequiredM]);
  const [dimensionFilter, setDimensionFilter] = useState<DrumDimensionFilter>({});
  const [showUnsuitable, setShowUnsuitable] = useState(false);
  const [showIncomplete, setShowIncomplete] = useState(false);
  const [expandedCode, setExpandedCode] = useState<string | null>(null);
  const [engineeringGap, setEngineeringGap] = useState<DrumMasterEngineeringGapDto | null>(null);
  const [candidatesByLength, setCandidatesByLength] = useState<
    Record<
      number,
      {
        suitable: EvaluatedDrumCandidateDto[];
        incomplete: EvaluatedDrumCandidateDto[];
        unsuitable: EvaluatedDrumCandidateDto[];
      }
    >
  >({});
  const [autoPlan, setAutoPlan] = useState<AuthoritativeDrumPlanDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [evaluationComplete, setEvaluationComplete] = useState(false);
  const [fetchFailureKind, setFetchFailureKind] = useState<ManualCandidateFetchFailureKind | null>(null);
  const [fetchFailureMessage, setFetchFailureMessage] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [manualRetryToken, setManualRetryToken] = useState(0);
  const [autoRetryToken, setAutoRetryToken] = useState(0);
  const [planLifecycle, setPlanLifecycle] = useState<string | null>(initialLifecycleStatus);
  const [ackedSignature, setAckedSignature] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [technicalPlanValid, setTechnicalPlanValid] = useState<boolean | null>(null);
  const [equalDrumsInput, setEqualDrumsInput] = useState('');

  const onPlanValidityChangeRef = useRef(onPlanValidityChange);
  const onRowsChangeRef = useRef(onRowsChange);
  const drumsRef = useRef(drums);
  const jwtTokenRef = useRef(jwtToken);
  const lastAutoConfirmAttemptKeyRef = useRef('');
  // When a total length is entered, the plan is only valid if the schedule adds up to it.
  const totalMismatchRef = useRef(false);
  const lastValidityRef = useRef<{ valid: boolean; plan: AuthoritativeDrumPlanDto | null } | null>(null);
  onPlanValidityChangeRef.current = (valid: boolean, plan: AuthoritativeDrumPlanDto | null) => {
    lastValidityRef.current = { valid, plan };
    onPlanValidityChange(valid && !totalMismatchRef.current, plan);
  };
  onRowsChangeRef.current = onRowsChange;
  drumsRef.current = drums;
  // Phase 6: an unconfirmed schedule saved before the line tolerance was set (or with another value)
  // takes it on open. A confirmed plan is never rewritten just by opening the modal: the user applies
  // the line tolerance with the button shown above the drum lines (toleranceMismatch).
  const toleranceKey = drumToleranceLocked ? `${tolerance?.plusPercent ?? ''}/${tolerance?.minusPercent ?? ''}` : '';
  const toleranceMismatch =
    !readOnly && drumToleranceLocked && rows.length > 0 && applyLineToleranceToDrumRows(rows, tolerance) !== rows;
  useEffect(() => {
    if (readOnly || !drumToleranceLocked || rows.length === 0) return;
    if (planLifecycle === 'CONFIRMED') return;
    const next = applyLineToleranceToDrumRows(rows, tolerance);
    if (next !== rows) onRowsChangeProp(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, toleranceKey, rows, planLifecycle]);
  jwtTokenRef.current = jwtToken;

  const primaryCutting = useMemo(() => {
    const first = rows.find((r) => Number(r.cuttingLengthM) > 0);
    return first ? Number(first.cuttingLengthM) : 0;
  }, [rows]);

  const cuttingLengths = useMemo(() => distinctPositiveCuttingLengths(rows), [rows]);
  const cuttingLengthsKey = cuttingLengths.join('|');
  const focusRow = useMemo(() => resolveManualFocusRow(rows), [rows]);
  const focusCutting = useMemo(() => {
    const n = Number(focusRow?.cuttingLengthM);
    return Number.isFinite(n) && n > 0 ? n : primaryCutting;
  }, [focusRow, primaryCutting]);
  const focusPack = candidatesByLength[focusCutting];
  const suitable = focusPack?.suitable ?? [];
  const visibleSuitable = suitable.filter((c) => drumMatchesDimensions(c.drum, dimensionFilter));
  const incomplete = focusPack?.incomplete ?? [];
  const unsuitable = focusPack?.unsuitable ?? [];
  const totalLengthM = useMemo(() => totalCableLengthFromDrumSchedule(rows), [rows]);
  const targetTotalM = parsePositiveLengthM(targetTotalInput);
  const totalCheck = useMemo(() => checkScheduleAgainstTotal(rows, targetTotalM), [rows, targetTotalM]);
  const totalMismatch = totalCheck.status === 'SHORT' || totalCheck.status === 'OVER';
  totalMismatchRef.current = totalMismatch;

  if (controlRef) {
    controlRef.current = {
      state: () => ({ scheduledM: totalLengthM, requiredM: targetTotalM, mismatch: totalMismatch, confirmed: planLifecycle === 'CONFIRMED' && !totalMismatch, rowsCount: rows.length }),
      setTotalToScheduled: async () => {
        if (!(totalLengthM > 0)) return;
        setTargetTotalInput(String(Math.round(totalLengthM)));
        committedTotalRef.current = null;
        if (onTotalRequiredCommit && !readOnly) await onTotalRequiredCommit(Math.round(totalLengthM));
        committedTotalRef.current = Math.round(totalLengthM);
      },
      distributeRest: () => {
        if (targetTotalM == null || readOnly) return;
        const valid = rows.filter((r) => Number(r.noOfDrums) > 0 && Number(r.cuttingLengthM) > 0);
        const last = valid[valid.length - 1];
        const diff = Math.round(targetTotalM - totalLengthM);
        if (!last || diff === 0) return;
        const cut = Number(last.cuttingLengthM);
        const tol = {
          drumTolerancePercent: last.drumTolerancePercent ?? '0',
          drumTolerancePositivePercent: last.drumTolerancePositivePercent ?? last.drumTolerancePercent ?? '0',
          drumToleranceNegativePercent: last.drumToleranceNegativePercent ?? last.drumTolerancePercent ?? '0',
        };
        let next = rows.slice();
        if (diff > 0) {
          const full = Math.floor(diff / cut);
          const rest = diff - full * cut;
          if (full > 0) next = next.map((r) => (r.id === last.id ? { ...r, noOfDrums: Number(r.noOfDrums) + full } : r));
          if (rest > 0) next.push({ id: makeRowId(), drumCode: last.drumCode, noOfDrums: 1, cuttingLengthM: rest, ...tol });
        } else {
          // Too much: remove whole drums from the end first, then shorten one drum.
          let over = -diff;
          for (let i = next.length - 1; i >= 0 && over > 0; i--) {
            const r = next[i];
            const c = Number(r.cuttingLengthM);
            const n = Number(r.noOfDrums);
            if (!(c > 0) || !(n > 0)) continue;
            const drop = Math.min(n, Math.floor(over / c));
            if (drop > 0) {
              over -= drop * c;
              next[i] = { ...r, noOfDrums: n - drop };
            }
            if (over > 0 && Number(next[i].noOfDrums) > 0) {
              const shortened = c - over;
              if (shortened > 0) {
                next[i] = { ...next[i], noOfDrums: Number(next[i].noOfDrums) - 1 };
                next.splice(i + 1, 0, { id: makeRowId(), drumCode: r.drumCode, noOfDrums: 1, cuttingLengthM: shortened, ...tol });
                over = 0;
              }
            }
          }
          next = next.filter((r) => Number(r.noOfDrums) > 0);
        }
        onRowsChange(next);
      },
    };
  }
  const capacityEvaluated =
    evaluationComplete && !busy && !fetchFailureKind && cableDiameterMm > 0 && approxWeightKgKm > 0;

  /** Stores the entered total when it differs from the last stored one; never touches the rows. */
  const commitTotalRequired = async () => {
    const value = parsePositiveLengthM(targetTotalInput);
    if (value == null || !onTotalRequiredCommit || readOnly) return;
    if (committedTotalRef.current != null && Math.abs(committedTotalRef.current - value) < 0.001) return;
    committedTotalRef.current = value;
    try {
      await onTotalRequiredCommit(value);
    } catch {
      committedTotalRef.current = null;
    }
  };
  const makeRowId = () => `pkg-${Date.now()}-${Math.round(Math.random() * 1e6)}`;

  // Automatic Optimization is the default: a line without a schedule is optimized for its required length on open.
  const seededDefaultRowRef = useRef(false);
  useEffect(() => {
    if (seededDefaultRowRef.current || readOnly) return;
    if (initialTotalRequiredM == null || !(initialTotalRequiredM > 0)) return;
    seededDefaultRowRef.current = true;
    if (rows.some((r) => Number(r.cuttingLengthM) > 0 && String(r.drumCode || '').trim())) return;
    setMode('AUTOMATIC');
    setAutoRetryToken((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTotalRequiredM, readOnly]);

  // Re-report validity when the total check flips (e.g. user edits the total or a row).
  useEffect(() => {
    const last = lastValidityRef.current;
    if (!last) return;
    onPlanValidityChange(last.valid && !totalMismatch, last.plan);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalMismatch]);

  const cableTol = 0;
  const autoTol = Number.isFinite(automaticTolerancePercent) && automaticTolerancePercent > 0 ? automaticTolerancePercent : 0;
  const cableToleranceReady = true;
  void cableTolerancePercent;
  void onCableToleranceChange;

  const cableInput = useMemo(
    () => ({
      cableDiameterMm,
      approxWeightKgKm,
    }),
    [cableDiameterMm, approxWeightKgKm]
  );

  const savedSignature = drumPlanRowsSignature(savedRows);
  const rowsSignature = drumPlanRowsSignature(rows);
  const baselineSignature = ackedSignature ?? savedSignature;
  const rowsNeedPersist = !readOnly && savedRows != null && rowsSignature !== baselineSignature;
  const confirmReadiness = useMemo(
    () =>
      evaluateDrumPlanConfirmReadiness({
        lifecycleStatus: planLifecycle,
        rows,
        inquiryId,
        lineId,
        allowReconfirm: rowsNeedPersist,
        savedRows,
      }),
    [planLifecycle, rows, inquiryId, lineId, rowsNeedPersist, savedRows]
  );
  const autoConfirmDecision = useMemo(
    () =>
      evaluateAutoConfirmDrumPlan({
        lifecycleStatus: planLifecycle,
        rows,
        inquiryId,
        lineId,
        technicalPlanValid,
        allowReconfirm: rowsNeedPersist,
        savedRows,
      }),
    [planLifecycle, rows, inquiryId, lineId, technicalPlanValid, rowsNeedPersist, savedRows]
  );
  const planConfirmed = (planLifecycle === 'CONFIRMED' && !rowsNeedPersist) || confirmReadiness.confirmed;
  // A saved plan is not CONFIRMED for the total the user now requires while the schedule does not match it.
  const displayConfirmed = planConfirmed && !totalMismatch;

  useEffect(() => {
    setPlanLifecycle(initialLifecycleStatus);
    setAckedSignature(null);
    lastAutoConfirmAttemptKeyRef.current = '';
  }, [initialLifecycleStatus, inquiryId, lineId]);

  const handleConfirmDrumPlan = async () => {
    if (readOnly || confirming) return;
    if (!jwtToken || !inquiryId || !lineId) {
      return;
    }
    if (!autoConfirmDecision.shouldAutoConfirm) {
      setConfirmError(autoConfirmDecision.issues[0]?.message || null);
      return;
    }
    if (totalMismatchRef.current) {
      setConfirmError('Drum schedule does not add up to the required total length.');
      return;
    }
    setConfirming(true);
    setConfirmError(null);
    try {
      await commitTotalRequired();
      const result = await autoConfirmInquiryDrumPlanFromSchedule({
        token: jwtToken,
        inquiryId,
        lineId,
        selectionMethod: mode,
        rows,
        cableTolerancePercent: cableTol,
        technicalPlanValid,
        lifecycleStatus: planLifecycle,
        allowReconfirm: rowsNeedPersist,
        savedRows,
      });
      if (!result.skipped && result.lifecycleStatus === 'CONFIRMED') {
        setPlanLifecycle(result.lifecycleStatus);
        setAckedSignature(drumPlanRowsSignature(rows));
        onDrumPlanConfirmed?.();
      } else if (result.skipped && result.lifecycleStatus === 'CONFIRMED') {
        setPlanLifecycle('CONFIRMED');
        setAckedSignature(drumPlanRowsSignature(rows));
      }
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : 'Drum plan could not be confirmed.');
    } finally {
      setConfirming(false);
    }
  };

  const handleConfirmDrumPlanRef = useRef(handleConfirmDrumPlan);
  handleConfirmDrumPlanRef.current = handleConfirmDrumPlan;
  const autoConfirmAttemptKey = [
    inquiryId || '',
    lineId || '',
    String(technicalPlanValid),
    String(autoConfirmDecision.shouldAutoConfirm),
    String(totalMismatch),
    rows
      .map((row) => `${row.drumCode || ''}:${row.cuttingLengthM}:${row.noOfDrums}`)
      .join('|'),
  ].join('/');

  useEffect(() => {
    if (readOnly || confirming) return;
    if (!jwtToken || !inquiryId || !lineId) return;
    if (!autoConfirmDecision.shouldAutoConfirm) return;
    if (totalMismatch) return;
    if (lastAutoConfirmAttemptKeyRef.current === autoConfirmAttemptKey) return;
    lastAutoConfirmAttemptKeyRef.current = autoConfirmAttemptKey;
    void handleConfirmDrumPlanRef.current();
  }, [
    autoConfirmAttemptKey,
    autoConfirmDecision.shouldAutoConfirm,
    confirming,
    inquiryId,
    jwtToken,
    lineId,
    readOnly,
    totalMismatch,
  ]);

  // Manual candidates: keyed only on stable inputs + explicit retry. Never depend on parent
  // callback identities (those caused indefinite recalculation / busy hang).
  useEffect(() => {
    if (mode !== 'MANUAL') return;

    if (!cuttingLengths.length || !cableToleranceReady) {
      setCandidatesByLength({});
      setEngineeringGap(null);
      setEvaluationComplete(false);
      setBusy(false);
      setFetchFailureKind(null);
      setFetchFailureMessage(null);
      setTechnicalPlanValid(null);
      return;
    }

    const ac = new AbortController();
    let ignore = false;
    setBusy(true);
    setEvaluationComplete(false);
    setFetchFailureKind(null);
    setFetchFailureMessage(null);
    setLocalError(null);

    drumSelectionDebug('manual-candidates:start', {
      cableDiameterMm: cableInput.cableDiameterMm,
      approxWeightKgKm: cableInput.approxWeightKgKm,
      cuttingLengthsM: cuttingLengths,
      cableTolerancePercent: cableTol,
      drumCount: drumsRef.current.length,
    });

    void (async () => {
      try {
        const packs = await Promise.all(
          cuttingLengths.map(async (cuttingLengthM) => {
            const api = await listDrumCandidatesViaApi(
              {
                cable: cableInput,
                cuttingLengthM,
                cableTolerancePercent: cableTol,
              },
              { token: jwtTokenRef.current, signal: ac.signal }
            );
            return { cuttingLengthM, api };
          })
        );
        if (ignore || ac.signal.aborted) return;
        const next: typeof candidatesByLength = {};
        for (const pack of packs) {
          next[pack.cuttingLengthM] = {
            suitable: pack.api.suitable,
            incomplete: pack.api.incomplete || [],
            unsuitable: pack.api.unsuitable,
          };
        }
        setCandidatesByLength(next);
        setEngineeringGap(packs[0]?.api.engineeringGap || null);
        setFetchFailureKind(null);
        setFetchFailureMessage(null);
        drumSelectionDebug('manual-candidates:ok', {
          lengths: cuttingLengths,
          suitableByLength: Object.fromEntries(
            cuttingLengths.map((len) => [len, next[len]?.suitable.length || 0])
          ),
        });
      } catch (err) {
        if (ignore || isDrumPlanApiAborted(err) || ac.signal.aborted) return;
        setCandidatesByLength({});
        setEngineeringGap(null);
        if (isDrumPlanApiTimeout(err)) {
          setFetchFailureKind('timeout');
          setFetchFailureMessage(
            err instanceof Error ? err.message : 'Drum calculation timed out. Retry to continue.'
          );
          drumSelectionDebug('manual-candidates:timeout', {});
        } else {
          setFetchFailureKind('error');
          setFetchFailureMessage(
            err instanceof Error ? err.message : 'Drum candidate evaluation failed.'
          );
          drumSelectionDebug('manual-candidates:failed', {
            message: err instanceof Error ? err.message : 'unknown',
          });
        }
      } finally {
        if (!ignore) {
          setBusy(false);
          setEvaluationComplete(true);
        }
      }
    })();

    return () => {
      ignore = true;
      ac.abort();
    };
  }, [
    mode,
    cuttingLengths,
    cuttingLengthsKey,
    cableToleranceReady,
    cableTol,
    cableInput,
    manualRetryToken,
  ]);

  // Every drum line needs a drum: fill empty lines with the best-ranked suitable drum for their length.
  useEffect(() => {
    if (mode !== 'MANUAL' || readOnly || !evaluationComplete || busy || fetchFailureKind) return;
    let changed = false;
    const next = rows.map((row) => {
      if (row.drumCode) return row;
      const cuttingM = Number(row.cuttingLengthM);
      if (!(cuttingM > 0)) return row;
      const pack = candidatesByLength[cuttingM];
      const best = pack?.suitable.find((c) => drumMatchesDimensions(c.drum, dimensionFilter)) ?? pack?.suitable[0];
      if (!best) return row;
      changed = true;
      return { ...row, drumCode: best.drum.drumCode };
    });
    if (changed) onRowsChangeRef.current(next);
  }, [mode, readOnly, evaluationComplete, busy, fetchFailureKind, candidatesByLength, rows, dimensionFilter]);

  // Manual plan validation — refs for parent callbacks to avoid effect loops.
  useEffect(() => {
    if (mode !== 'MANUAL') return;

    if (!cableToleranceReady) {
      onPlanValidityChangeRef.current(false, null);
      setTechnicalPlanValid(null);
      return;
    }

    const parsed = rows
      .map((r) => ({
        drumCode: String(r.drumCode || '').trim(),
        numberOfDrums: Number(r.noOfDrums),
        cuttingLengthM: Number(r.cuttingLengthM),
        drumTolerancePercent: Number(r.drumTolerancePositivePercent ?? r.drumTolerancePercent),
        drumTolerancePositivePercent: Number(r.drumTolerancePositivePercent ?? r.drumTolerancePercent),
        drumToleranceNegativePercent: Number(r.drumToleranceNegativePercent ?? r.drumTolerancePercent),
      }))
      .filter(
        (r) =>
          r.drumCode &&
          Number.isFinite(r.numberOfDrums) &&
          r.numberOfDrums > 0 &&
          Number.isFinite(r.cuttingLengthM) &&
          r.cuttingLengthM > 0 &&
          Number.isFinite(r.drumTolerancePositivePercent) &&
          r.drumTolerancePositivePercent >= 0 &&
          Number.isFinite(r.drumToleranceNegativePercent) &&
          r.drumToleranceNegativePercent >= 0
      );

    if (!parsed.length) {
      onPlanValidityChangeRef.current(false, null);
      setTechnicalPlanValid(null);
      return;
    }

    const ac = new AbortController();
    let ignore = false;
    setTechnicalPlanValid(null);

    void (async () => {
      try {
        let plan: AuthoritativeDrumPlanDto;
        try {
          const api = await validateDrumPlanViaApi(
            {
              cable: cableInput,
              cableTolerancePercent: cableTol,
              rows: parsed.map((row) => ({
                drumCode: row.drumCode,
                numberOfDrums: row.numberOfDrums,
                cuttingLengthM: row.cuttingLengthM,
                drumTolerancePercent: row.drumTolerancePercent,
              })),
            },
            { token: jwtTokenRef.current, signal: ac.signal }
          );
          plan = api.plan;
        } catch (err) {
          if (isDrumPlanApiAborted(err) || ac.signal.aborted) return;
          if (!ignore) {
            onPlanValidityChangeRef.current(false, null);
            setTechnicalPlanValid(false);
          }
          return;
        }
        if (ignore || ac.signal.aborted) return;
        setTechnicalPlanValid(plan.isValid);
        if (plan.isValid) setLocalError(null);
        onPlanValidityChangeRef.current(plan.isValid, plan);
      } catch {
        if (!ignore) {
          onPlanValidityChangeRef.current(false, null);
          setTechnicalPlanValid(false);
        }
      }
    })();

    return () => {
      ignore = true;
      ac.abort();
    };
  }, [mode, rows, cableToleranceReady, cableTol, cableInput]);

  const runAutomatic = useCallback(async (signal?: AbortSignal) => {
    // Total Length First: optimize the entered total (no requested drum count) and
    // replace the schedule with the resulting drum lines.
    if (targetTotalM != null) {
      setBusy(true);
      setLocalError(null);
      setFetchFailureKind(null);
      setFetchFailureMessage(null);
      try {
        let plan: AuthoritativeDrumPlanDto;
        try {
          plan = (
            await optimizeDrumPlanViaApi(
              {
                cable: cableInput,
                totalOrderLengthM: targetTotalM,
                cableTolerancePercent: autoTol,
                drumTolerancePercent: 0,
                ...(maxPieceM != null && maxPieceM > 0 ? { maxPieceM } : {}),
              },
              { token: jwtTokenRef.current, signal }
            )
          ).plan;
        } catch (err) {
          if (isDrumPlanApiAborted(err) || signal?.aborted) return;
          const timeout = isDrumPlanApiTimeout(err);
          const message =
            err instanceof Error
              ? err.message
              : timeout
                ? 'Automatic optimization timed out. Retry to continue.'
                : 'Automatic optimization failed. Retry to continue.';
          setAutoPlan(null);
          setFetchFailureKind(timeout ? 'timeout' : 'error');
          setFetchFailureMessage(message);
          setLocalError(message);
          onPlanValidityChangeRef.current(false, null);
          setTechnicalPlanValid(false);
          return;
        }
        if (signal?.aborted) return;
        setAutoPlan(plan);
        const covered =
          plan.isValid &&
          checkScheduleAgainstTotal(
            plan.lines.map((l) => ({ noOfDrums: l.numberOfDrums, cuttingLengthM: l.cuttingLengthM })),
            targetTotalM
          ).status === 'MATCH';
        if (!covered) {
          onPlanValidityChangeRef.current(false, plan);
          setTechnicalPlanValid(false);
          setLocalError(
            plan.blockingReasons[0] || `Automatic optimization could not allocate ${targetTotalM.toLocaleString()} m to drums.`
          );
          return;
        }
        const stamp = Date.now().toString(36);
        onRowsChangeRef.current(scheduleRowsFromPlanLines(plan.lines, (i) => `auto-${stamp}-${i}`));
        onPlanValidityChangeRef.current(true, plan);
        setTechnicalPlanValid(true);
        setLocalError(null);
        drumSelectionDebug('automatic:total-length', { targetTotalM, lines: plan.lines.length });
      } finally {
        if (!signal?.aborted) setBusy(false);
      }
      return;
    }

    const requirements = cuttingLengthRequirementsFromSchedule(rows);
    if (!requirements.length || !cableToleranceReady) {
      setLocalError('Enter cutting length before automatic optimization.');
      onPlanValidityChangeRef.current(false, null);
      setTechnicalPlanValid(null);
      setAutoPlan(null);
      setBusy(false);
      return;
    }
    setBusy(true);
    setLocalError(null);
    setFetchFailureKind(null);
    setFetchFailureMessage(null);
    drumSelectionDebug('automatic:start', {
      requirements,
      physicalDrums: requirements.reduce((acc, req) => acc + req.requestedDrumCount, 0),
      cableDiameterMm: cableInput.cableDiameterMm,
      approxWeightKgKm: cableInput.approxWeightKgKm,
      cableTolerancePercent: autoTol,
      drumCount: drumsRef.current.length,
    });
    try {
      let plan: AuthoritativeDrumPlanDto;
      try {
        plan = await requestAutomaticDrumPlanFromPanel({
          cable: cableInput,
          rows,
          cableTolerancePercent: autoTol,
          token: jwtTokenRef.current,
          signal,
        });
      } catch (err) {
        if (isDrumPlanApiAborted(err) || signal?.aborted) return;
        const timeout = isDrumPlanApiTimeout(err);
        setAutoPlan(null);
        setFetchFailureKind(timeout ? 'timeout' : 'error');
        const message = err instanceof Error
          ? err.message
          : timeout
            ? 'Automatic optimization timed out. Retry to continue.'
            : 'Automatic optimization failed. Retry to continue.';
        setFetchFailureMessage(message);
        setLocalError(message);
        onPlanValidityChangeRef.current(false, null);
        setTechnicalPlanValid(false);
        drumSelectionDebug(timeout ? 'automatic:timeout' : 'automatic:failed', {
          message,
        });
        return;
      }
      if (signal?.aborted) return;
      if (!planCoversCuttingLengthRequirements(plan, rows)) {
        setAutoPlan(plan);
        onPlanValidityChangeRef.current(false, plan);
        setTechnicalPlanValid(false);
        setLocalError(
          plan.blockingReasons[0] ||
            'Automatic optimization did not cover every cutting-length requirement.'
        );
        drumSelectionDebug('automatic:incomplete-coverage', {
          isValid: plan.isValid,
          lines: plan.lines.length,
        });
        return;
      }
      setAutoPlan(plan);
      onRowsChangeRef.current(applyAutomaticPlanToCuttingRequirements(rows, plan));
      onPlanValidityChangeRef.current(plan.isValid, plan);
      setTechnicalPlanValid(plan.isValid);
      if (plan.isValid) setLocalError(null);
      if (!plan.isValid) {
        setLocalError(plan.blockingReasons[0] || 'Automatic optimization could not build a valid drum plan.');
      }
      drumSelectionDebug('automatic:done', {
        isValid: plan.isValid,
        lines: plan.lines.length,
        blocking: plan.blockingReasons[0] || null,
      });
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [rows, cableToleranceReady, autoTol, cableInput, targetTotalM, maxPieceM]);

  const runAutomaticRef = useRef(runAutomatic);
  runAutomaticRef.current = runAutomatic;

  // Auto runs only on explicit Automatic Optimization / Retry (autoRetryToken). Never on input churn.
  useEffect(() => {
    if (mode !== 'AUTOMATIC' || autoRetryToken === 0) return;
    const ac = new AbortController();
    void runAutomaticRef.current(ac.signal);
    return () => ac.abort();
  }, [mode, autoRetryToken]);

  const startAutomatic = () => {
    if (readOnly) return;
    setMode('AUTOMATIC');
    setAutoRetryToken((n) => n + 1);
  };

  const retryManual = () => setManualRetryToken((n) => n + 1);
  const retryAutomatic = () => setAutoRetryToken((n) => n + 1);

  const applyManualDrum = (code: string) => {
    if (readOnly) return;
    const target = resolveManualFocusRow(rows) || rows[0];
    const targetId = target?.id;
    const targetCutting =
      Number(target?.cuttingLengthM) > 0 ? target!.cuttingLengthM : focusCutting || '';
    if (!targetId) {
      onRowsChange([
        {
          id: `pkg-${Date.now()}`,
          drumCode: code,
          noOfDrums: 1,
          cuttingLengthM: targetCutting,
          drumTolerancePercent: '0',
          drumTolerancePositivePercent: '0',
          drumToleranceNegativePercent: '0',
        },
      ]);
      return;
    }
    onRowsChange(
      patchDrumScheduleRow<DrumScheduleRow>(rows, targetId, {
        drumCode: code,
        cuttingLengthM: Number(target.cuttingLengthM) > 0 ? target.cuttingLengthM : targetCutting,
        noOfDrums: target.noOfDrums || 1,
        drumTolerancePercent: target.drumTolerancePositivePercent ?? (target.drumTolerancePercent === '' ? '0' : target.drumTolerancePercent),
        drumTolerancePositivePercent: target.drumTolerancePositivePercent ?? (target.drumTolerancePercent === '' ? '0' : target.drumTolerancePercent),
        drumToleranceNegativePercent: target.drumToleranceNegativePercent ?? (target.drumTolerancePercent === '' ? '0' : target.drumTolerancePercent),
      })
    );
  };

  const suitableSelectOptionsForRow = (row: DrumScheduleRow) => {
    if (mode !== 'MANUAL') return null;
    const cuttingM = Number(row.cuttingLengthM);
    if (!(cuttingM > 0) || !cableToleranceReady) {
      return [] as Array<{ drumCode: string; label: string }>;
    }
    if (!evaluationComplete || busy || fetchFailureKind) {
      return [] as Array<{ drumCode: string; label: string }>;
    }
    const pack = candidatesByLength[cuttingM];
    if (!pack) return [] as Array<{ drumCode: string; label: string }>;
    return pack.suitable
      .filter((c) => drumMatchesDimensions(c.drum, dimensionFilter) || c.drum.drumCode === row.drumCode)
      .map((c) => ({
      drumCode: c.drum.drumCode,
      label: formatSuitableDrumOptionLabel({
        drumCode: c.drum.drumCode,
        drumType: c.drum.drumType || resolveDrumDescription(c.drum as DrumMasterRecord),
        maximumUsableLengthM: c.capacity.maximumUsableLengthMeters,
        requestedLengthM: cuttingM,
        lengthUtilizationPercent: c.lengthUtilizationPercent,
        loadUtilizationPercent: c.loadUtilizationPercent,
      }),
    }));
  };

  const suitableSelectEmptyLabelForRow = (row: DrumScheduleRow) => {
    const cuttingM = Number(row.cuttingLengthM);
    if (!(cuttingM > 0) || !cableToleranceReady) return 'Enter cutting length';
    if (!evaluationComplete || busy) return 'Finding suitable drums...';
    if (fetchFailureKind === 'timeout') return 'Calculation timed out — retry';
    if (fetchFailureKind === 'error') return 'Evaluation failed — retry';
    const pack = candidatesByLength[cuttingM];
    if ((pack?.suitable.length || 0) === 0 && (pack?.incomplete.length || 0) > 0) {
      return 'No suitable drums — incomplete engineering data';
    }
    if ((pack?.suitable.length || 0) === 0) return 'No technically suitable drums found';
    return 'Select suitable drum';
  };

  const selectedDrumCode = String(focusRow?.drumCode || '').trim();
  const selectedEvaluation = useMemo(() => {
    if (!selectedDrumCode || !(focusCutting > 0) || !cableToleranceReady) {
      return { isSuitable: null as boolean | null, reasons: [] as string[] };
    }
    const fromList =
      suitable.find((c) => c.drum.drumCode === selectedDrumCode) ||
      incomplete.find((c) => c.drum.drumCode === selectedDrumCode) ||
      unsuitable.find((c) => c.drum.drumCode === selectedDrumCode);
    if (fromList) {
      return {
        isSuitable: fromList.evaluationStatus === 'SUITABLE',
        reasons: fromList.rejectionReasons?.length ? fromList.rejectionReasons : fromList.reasons,
      };
    }
    const master = drums.find((d) => d.drumCode === selectedDrumCode);
    if (!master) {
      return { isSuitable: false, reasons: [`Drum code ${selectedDrumCode} is not in Drum Master.`] };
    }
    return {
      isSuitable: false,
      reasons: [`Drum ${selectedDrumCode} was not in the evaluated candidate list for this cutting length.`],
    };
  }, [
    selectedDrumCode,
    focusCutting,
    cableToleranceReady,
    suitable,
    incomplete,
    unsuitable,
    drums,
    cableInput,
    cableTol,
  ]);

  const listUiState = resolveManualCandidateListUiState({
    hasCuttingLength: focusCutting > 0,
    cableToleranceReady,
    isCalculating: busy && mode === 'MANUAL',
    evaluationComplete: mode === 'MANUAL' ? evaluationComplete : true,
    suitableCount: suitable.length,
    unsuitableCount: unsuitable.length,
    incompleteCount: incomplete.length,
    fetchFailureKind: mode === 'MANUAL' ? fetchFailureKind : null,
    fetchFailureMessage: mode === 'MANUAL' ? fetchFailureMessage : null,
    selectedDrumCode: mode === 'MANUAL' ? selectedDrumCode : null,
    selectedIsSuitable: mode === 'MANUAL' ? selectedEvaluation.isSuitable : null,
    selectedReasons: selectedEvaluation.reasons,
  });

  const unavailableForSummary = useMemo(
    () => [...incomplete, ...unsuitable],
    [incomplete, unsuitable]
  );
  const unsuitableSummary = useMemo(
    () => summarizeUnsuitableReasons(unavailableForSummary),
    [unavailableForSummary]
  );

  const fmt = (n: number | null | undefined, digits = 1) =>
    n == null || !Number.isFinite(n) ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: digits });

  const scheduleSummary = summarizeDrumSchedule({ rows, drums, approxWeightKgKm, requiredM: targetTotalM, tolerance });

  const handleGenerateEqualDrums = () => {
    if (readOnly) return;
    const total = parsePositiveLengthM(targetTotalInput);
    const count = parseInt(equalDrumsInput, 10);
    if (!total || !count || count < 1) return;
    const wholeTotal = Math.round(total);
    if (wholeTotal < count) return;
    const base = Math.floor(wholeTotal / count);
    const remainder = wholeTotal - base * count;
    // Drum codes stay empty here; the suitable-drum fill picks the best drum for the new length.
    onRowsChange(
      Array.from({ length: count }, (_, i) => ({
        id: makeRowId(),
        drumCode: '',
        noOfDrums: 1,
        cuttingLengthM: String(i < remainder ? base + 1 : base),
        drumTolerancePercent: '0',
        drumTolerancePositivePercent: '0',
        drumToleranceNegativePercent: '0',
      }))
    );
    setMode('MANUAL');
  };

  const equalDrumsCanGenerate =
    !readOnly &&
    parseInt(equalDrumsInput, 10) >= 1 &&
    Math.round(parsePositiveLengthM(targetTotalInput) ?? 0) >= parseInt(equalDrumsInput, 10);

  const equalDrumsWidget = (
    <div className="flex flex-wrap items-end gap-2">
      <label className="block text-[13px] shrink-0">
        <span className="text-[12px] font-medium text-muted">No. of Drums to Split</span>
        <input
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          value={equalDrumsInput}
          disabled={readOnly}
          placeholder="e.g. 4"
          onChange={(e) => setEqualDrumsInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && equalDrumsCanGenerate) handleGenerateEqualDrums(); }}
          className="mt-1 w-24 rounded-field border border-slate-300 bg-white px-3 h-9 text-[13px] font-semibold tabular-nums text-slate-900"
        />
      </label>
      <Button
        type="button"
        variant="secondary"
        size="md"
        disabled={!equalDrumsCanGenerate}
        onClick={handleGenerateEqualDrums}
      >
        Generate Equal Drums
      </Button>
    </div>
  );

  const totalLengthInput = (
    <label className={compact ? 'block text-[13px] w-48 shrink-0' : 'block text-[13px]'}>
      <span className="text-[12px] font-medium text-muted">Total Required Length (m)</span>
      <input
        type="number"
        min={0}
        inputMode="decimal"
        value={targetTotalInput}
        disabled={readOnly}
        placeholder="e.g. 2000"
        onChange={(e) => setTargetTotalInput(e.target.value)}
        onBlur={() => void commitTotalRequired()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && parsePositiveLengthM(targetTotalInput) != null) startAutomatic();
        }}
        className={`mt-1 w-full rounded-field border border-slate-300 bg-white px-3 font-semibold tabular-nums text-slate-900 ${compact ? 'h-9 text-[13px]' : 'py-2 text-sm'}`}
      />
    </label>
  );

  /** Adds an empty drum line; hand-editing the schedule works in Manual Selection. */
  const addDrumLine = () => {
    if (readOnly) return;
    if (mode === 'AUTOMATIC') setMode('MANUAL');
    onRowsChange([
      ...rows,
      {
        id: `pkg-${Date.now()}`,
        drumCode: '',
        noOfDrums: 1,
        cuttingLengthM: '',
        drumTolerancePercent: '0',
        drumTolerancePositivePercent: '0',
        drumToleranceNegativePercent: '0',
      },
    ]);
  };

  const selectManualMode = () => {
    if (readOnly) return;
    setMode('MANUAL');
    setBusy(false);
    setLocalError(null);
    setFetchFailureKind(null);
    setFetchFailureMessage(null);
  };

  const totalCheckMessage =
    totalCheck.status === 'MATCH' ? (
      <p className={design ? 'text-[13px] text-muted' : 'text-[12px] font-semibold text-emerald-700'}>
        Drum schedule matches the required {totalCheck.targetM.toLocaleString()} m.
      </p>
    ) : totalCheck.status === 'SHORT' || totalCheck.status === 'OVER' ? (
      <p className="text-[12px] font-semibold text-amber-700">
        Drum schedule allocates {totalCheck.allocatedM.toLocaleString()} m — {totalCheck.differenceM.toLocaleString()} m{' '}
        {totalCheck.status === 'SHORT' ? 'short of' : 'over'} the required {totalCheck.targetM.toLocaleString()} m.
      </p>
    ) : null;

  const selectionButtons = (
    [
      ['MANUAL', 'Manual Selection', selectManualMode],
      ['AUTOMATIC', 'Automatic Optimization', () => startAutomatic()],
    ] as const
  ).map(([key, label, pick]) => (
    <button
      key={key}
      type="button"
      aria-pressed={mode === key}
      disabled={readOnly || (key === 'AUTOMATIC' && busy && mode === 'AUTOMATIC')}
      onClick={pick}
      className={`rounded-btn px-3.5 py-1.5 text-[13px] font-semibold disabled:opacity-50 ${mode === key ? 'bg-white text-brand-500 shadow-sm' : 'text-muted hover:text-brand-500'}`}
    >
      {label}
    </button>
  ));

  const variance = scheduleSummary.varianceM;
  const designHeader = design && (
    <>
      <div className="!order-1 grid grid-cols-2 gap-4 sm:grid-cols-5 [&>*]:!border-transparent [&_.eq-stat-icon]:!h-9 [&_.eq-stat-icon]:!w-9" data-testid="drum-schedule-summary-strip">
        <DashboardStatCard size="compact" icon={CableGlyph} tone="done" label="Scheduled Length" value={scheduleSummary.scheduledM > 0 ? `${fmt(scheduleSummary.scheduledM, 0)} m` : '—'} subtitle={targetTotalM != null ? <span>Required {targetTotalM.toLocaleString()} m</span> : undefined} />
        <DashboardStatCard size="compact" icon={Package} tone="done" label="Total Drums" value={scheduleSummary.totalDrums > 0 ? String(scheduleSummary.totalDrums) : '—'} />
        <DashboardStatCard
          size="compact"
          icon={Truck}
          tone="honey"
          label="Gross Wt"
          value={scheduleSummary.grossWeightKg != null ? `${scheduleSummary.grossWeightEstimated ? '≈ ' : ''}${fmt(scheduleSummary.grossWeightKg, 0)} kg` : '—'}
          subtitle={scheduleSummary.grossWeightKg == null ? <span>Cable weight per km is missing in Cable Master</span> : scheduleSummary.grossWeightEstimated ? <span>Empty drum weight estimated from the drum size</span> : undefined}
        />
        <DashboardStatCard size="compact" icon={BarChart3} tone="copper" label="Net Wt" value={scheduleSummary.netWeightKg != null && scheduleSummary.scheduledM > 0 ? `${fmt(scheduleSummary.netWeightKg, 0)} kg` : '—'} />
        <DashboardStatCard
          size="compact"
          icon={Check}
          tone={scheduleSummary.withinTolerance === false ? 'near' : 'done'}
          label="Qty Variance"
          value={variance == null ? '—' : `${variance > 0 ? '+' : ''}${fmt(variance, 0)} m (${scheduleSummary.variancePercent! > 0 ? '+' : ''}${fmt(scheduleSummary.variancePercent, 2)}%)`}
          subtitle={variance == null ? undefined : <span>{scheduleSummary.withinTolerance === false ? 'Outside the line tolerance' : 'Within the line tolerance'}</span>}
        />
      </div>
        <div className="!order-2 !col-span-1 !col-start-2 text-[13px]">
          <div className="font-semibold text-ink">Allocated on Drums (m)</div>
          <div className="mt-2 text-ink">{totalLengthM > 0 ? `${totalLengthM.toLocaleString()} m` : '—'}</div>
          <div className="mt-2 text-[12px] text-muted">Sum of drums × cutting length across all schedule lines</div>
        </div>
        <label className="!order-2 !col-span-1 block text-[13px]">
          <span className="font-semibold text-ink">No. of Drums to Split</span>
          <input
            type="number"
            min={1}
            step={1}
            inputMode="numeric"
            value={equalDrumsInput}
            disabled={readOnly}
            placeholder="e.g. 4"
            onChange={(e) => setEqualDrumsInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && equalDrumsCanGenerate) handleGenerateEqualDrums();
            }}
            className="eq-input mt-1.5 w-full"
          />
        </label>
      {!compact && (
        <div>
          <div className="mb-1.5 text-[13px] font-semibold text-ink">Drum Selection</div>
          <div className="inline-flex gap-1 rounded-btn bg-tint p-1">{selectionButtons}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <div>{totalCheckMessage}</div>
        <button type="button" className="eq-btn2" disabled={!equalDrumsCanGenerate} onClick={handleGenerateEqualDrums}>
          Generate Equal Drums
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h4 className="text-[14px] font-bold text-ink">Drums of line {design.lineNumber}</h4>
          <p className="text-[12px] text-muted">Multi-Drum Cutting Schedule Lines</p>
        </div>
        <button type="button" className="eq-btn2 inline-flex items-center gap-1 !border-transparent !bg-tint" onClick={addDrumLine} disabled={readOnly}>
          <Plus className="h-4 w-4" aria-hidden /> Add Drum Line
        </button>
      </div>
    </>
  );

  return (
    <div className={design ? 'contents' : 'space-y-4'}>
      {designHeader ? (
        designHeader
      ) : compact ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-field border border-blue-100 bg-blue-50 to-white px-3.5 py-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="shrink-0 rounded-chip bg-blue-600 px-2 py-1 tabular-nums text-[12px] font-semibold text-white shadow-sm">{cableCode || '—'}</span>
              <span className="min-w-0 truncate text-[13px] font-medium text-slate-700" title={cableDescription || undefined}>
                {cableDescription || ''}
              </span>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 border border-blue-200 bg-white px-2.5 py-1 text-[12px] text-slate-600">
                Required <span className="font-semibold tabular-nums text-blue-700">{targetTotalM != null ? `${targetTotalM.toLocaleString()} m` : '—'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 border border-brand-200 bg-brand-50 px-2.5 py-1 text-[12px] text-brand-700">
                Tolerance <span className="font-semibold tabular-nums">{tolerance ? formatLineTolerance(tolerance) : '—'}</span>
              </span>
              <button
                type="button"
                onClick={addDrumLine}
                disabled={readOnly}
                className="eq-btn min-h-[34px] px-3 text-[13px]"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Drum Line
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" data-testid="drum-schedule-summary-strip">
            {(
              [
                { label: 'Scheduled Length', value: scheduleSummary.scheduledM > 0 ? `${fmt(scheduleSummary.scheduledM, 0)} m` : '—', icon: Ruler, tone: 'border-blue-100 bg-blue-50 text-blue-900', accent: 'text-blue-600', hint: undefined },
                { label: 'Total Drums', value: scheduleSummary.totalDrums > 0 ? String(scheduleSummary.totalDrums) : '—', icon: Layers, tone: 'border-brand-100 bg-brand-50 text-brand-900', accent: 'text-brand-600', hint: undefined },
                {
                  label: 'Gross Wt',
                  value: scheduleSummary.grossWeightKg != null ? `${scheduleSummary.grossWeightEstimated ? '≈ ' : ''}${fmt(scheduleSummary.grossWeightKg, 0)} kg` : '—',
                  icon: Weight,
                  tone: 'border-slate-200 bg-slate-50 text-slate-900',
                  accent: 'text-muted',
                  hint:
                    scheduleSummary.grossWeightKg == null
                      ? 'Cable weight per km is missing in Cable Master'
                      : scheduleSummary.grossWeightEstimated
                        ? 'Empty drum weight estimated from the drum size (not recorded in Drum Master)'
                        : undefined,
                },
                { label: 'Net Wt', value: scheduleSummary.netWeightKg != null && scheduleSummary.scheduledM > 0 ? `${fmt(scheduleSummary.netWeightKg, 0)} kg` : '—', icon: Scale, tone: 'border-teal-100 bg-teal-50 text-teal-900', accent: 'text-teal-600', hint: undefined },
              ] as const
            ).map(({ label, value, icon: Icon, tone, accent, hint }) => (
              <div key={label} className={`flex min-w-0 flex-col justify-center rounded-panel border px-3 py-2.5 ${tone}`} title={hint}>
                <div className="flex items-center gap-1.5">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${accent}`} aria-hidden />
                  <span className="truncate text-[12px] font-semibold opacity-70">{label}</span>
                </div>
                <div className={`mt-1 text-[15px] font-semibold tabular-nums ${hint ? 'cursor-help text-muted underline decoration-dotted underline-offset-2' : ''}`}>{value}</div>
              </div>
            ))}
            {(() => {
              const outside = scheduleSummary.withinTolerance === false;
              const none = scheduleSummary.varianceM == null;
              const tone = none
                ? 'border-slate-200 bg-slate-50 text-slate-900'
                : outside
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900';
              return (
                <div
                  className={`col-span-2 flex min-w-0 flex-col justify-center rounded-panel border px-3 py-2.5 sm:col-span-1 ${tone}`}
                  title={none ? undefined : outside ? 'Outside the line tolerance' : 'Within the line tolerance'}
                >
                  <div className="flex items-center gap-1.5">
                    <Activity className={`h-3.5 w-3.5 shrink-0 ${none ? 'text-muted' : outside ? 'text-amber-600' : 'text-emerald-600'}`} aria-hidden />
                    <span className="truncate text-[12px] font-semibold opacity-70">Qty Variance</span>
                  </div>
                  <div className="mt-1 text-[15px] font-semibold tabular-nums">
                    {none
                      ? '—'
                      : `${scheduleSummary.varianceM! > 0 ? '+' : ''}${fmt(scheduleSummary.varianceM, 0)} m (${scheduleSummary.variancePercent! > 0 ? '+' : ''}${fmt(scheduleSummary.variancePercent, 2)}%)`}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      ) : (
        <div className="rounded-panel border border-slate-200 bg-slate-50 p-4 space-y-2">
          <div className="text-[12px] font-semibold text-muted">Order Length</div>
          <div className="grid gap-3 sm:grid-cols-2 text-[13px]">
            {totalLengthInput}
            <div>
              <div className="text-muted">Allocated on Drums (m)</div>
              <div className="font-semibold text-slate-900 mt-1">
                {totalLengthM > 0 ? `${totalLengthM.toLocaleString()} m` : '—'}
              </div>
              <div className="text-[12px] text-muted">Sum of drums × cutting length across all schedule lines</div>
            </div>
          </div>
          {totalCheckMessage}
          {equalDrumsWidget}
          <p className="text-[12px] text-muted">
            {cableCode} · Ø {cableDiameterMm || '—'} mm · {approxWeightKgKm || '—'} kg/km · {cableDescription}
          </p>
        </div>
      )}

      {!compact && !design && (
        <div>
          <div className="text-[12px] font-semibold text-muted mb-2">Drum Selection</div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={mode === 'MANUAL' ? 'primary' : 'secondary'}
              size="md"
              disabled={readOnly}
              onClick={selectManualMode}
            >
              <Hand className="h-3.5 w-3.5" />
              Manual Selection
            </Button>
            <Button
              type="button"
              variant={mode === 'AUTOMATIC' ? 'primary' : 'secondary'}
              size="md"
              disabled={readOnly || (busy && mode === 'AUTOMATIC')}
              onClick={() => startAutomatic()}
            >
              <Calculator className="h-3.5 w-3.5" />
              Automatic Optimization
            </Button>
          </div>
        </div>
      )}

      {toleranceMismatch && planLifecycle === 'CONFIRMED' && (
        <div
          data-testid="drum-tolerance-mismatch"
          className="flex flex-wrap items-center justify-between gap-2 border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-800"
        >
          <span>
            The confirmed drum lines use a different tolerance from the line tolerance (
            {tolerance ? formatLineTolerance(tolerance) : '—'}).
          </span>
          <button
            type="button"
            onClick={() => onRowsChangeProp(applyLineToleranceToDrumRows(rows, tolerance))}
            className="eq-btn2 min-h-[34px] px-3 text-[13px]"
          >
            Apply line tolerance to all drum lines
          </button>
        </div>
      )}
      <DrumCuttingScheduleTable
        design={Boolean(design)}
        maxPieceM={maxPieceM}
        rows={rows}
        drums={drums}
        approxWeightKgKm={approxWeightKgKm}
        cableTolerancePercent={0}
        onCableToleranceChange={() => undefined}
        showCableTolerance={false}
        compact={compact || Boolean(design)}
        asymmetricDrumTolerance
        drumToleranceLocked={drumToleranceLocked}
        cableDiameterMm={cableDiameterMm}
        suitableSelectOptionsForRow={mode === 'MANUAL' ? suitableSelectOptionsForRow : undefined}
        suitableSelectEmptyLabelForRow={mode === 'MANUAL' ? suitableSelectEmptyLabelForRow : undefined}
        orphanDrumSuffix={mode === 'MANUAL' ? (capacityEvaluated ? NOT_SUITABLE_SUFFIX : null) : undefined}
        addRowDisabled={readOnly}
        disabled={readOnly}
        onUpdateRow={(id, patch) => {
          if (readOnly) return;
          // A new cutting length needs a new drum: clear it so the best suitable drum is picked again,
          // and editing the schedule by hand switches to Manual Selection (where that pick runs).
          const before = rows.find((r) => r.id === id);
          const lengthChanged =
            patch.cuttingLengthM !== undefined && String(patch.cuttingLengthM) !== String(before?.cuttingLengthM ?? '') && patch.drumCode === undefined;
          if (lengthChanged && mode === 'AUTOMATIC') setMode('MANUAL');
          onRowsChange(patchDrumScheduleRow(rows, id, lengthChanged ? { ...patch, drumCode: '' } : patch));
        }}
        onAddRow={addDrumLine}

        onRemoveRow={(id) => {
          if (readOnly || id === rows[0]?.id) return;
          if (rows.length <= 1) setExpandedCode(null);
          onRowsChange(
            removeOrResetDrumScheduleRow(rows, id, {
              id: `pkg-${Date.now()}`,
              drumCode: '',
              noOfDrums: 1,
              cuttingLengthM: '',
              drumTolerancePercent: '0',
              drumTolerancePositivePercent: '0',
              drumToleranceNegativePercent: '0',
            })
          );
        }}
      />

      {mode === 'MANUAL' && !compact && (
        <Fold on={Boolean(design)} summary="Suitable drums and filters">
        <div className="space-y-2">
          <div className="rounded-panel border border-slate-200 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-muted">Filter by Drum Dimensions (mm)</span>
              {!isDrumDimensionFilterEmpty(dimensionFilter) && (
                <button
                  type="button"
                  className="text-[12px] font-semibold text-brand-600 hover:underline"
                  onClick={() => setDimensionFilter({})}
                >
                  Clear
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  ['flange', 'Flange Ø'],
                  ['barrel', 'Barrel Ø'],
                  ['innerWidth', 'Inner Width'],
                  ['outerWidth', 'Outer Width'],
                ] as Array<[keyof DrumDimensionFilter, string]>
              ).map(([key, label]) => (
                <label key={key} className="block text-[12px] text-muted">
                  {label}
                  <input
                    type="number"
                    min={0}
                    inputMode="decimal"
                    value={dimensionFilter[key] ?? ''}
                    disabled={readOnly}
                    onChange={(e) => setDimensionFilter((f) => ({ ...f, [key]: e.target.value }))}
                    className="mt-0.5 w-full rounded-field border border-slate-300 bg-white px-2 py-1.5 text-[13px] text-slate-900"
                  />
                </label>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Suitable drums</h4>
            <div className="flex items-center gap-2">
              {listUiState.kind === 'CALCULATING' && (
                <span className="text-[12px] text-muted">{listUiState.message}</span>
              )}
              {(listUiState.kind === 'TIMEOUT' || listUiState.kind === 'FAILED') && (
                <Button type="button" size="sm" variant="secondary" onClick={retryManual} disabled={busy}>
                  Retry
                </Button>
              )}
            </div>
          </div>
          <p
            className={
              listUiState.kind === 'SELECTED_VALID'
                ? 'text-[12px] text-emerald-700 font-semibold'
                : listUiState.kind === 'SELECTED_INVALID' ||
                    listUiState.kind === 'NONE_SUITABLE' ||
                    listUiState.kind === 'NONE_SUITABLE_WITH_INCOMPLETE' ||
                    listUiState.kind === 'TIMEOUT' ||
                    listUiState.kind === 'FAILED'
                  ? 'text-[12px] text-amber-700'
                  : 'text-[12px] text-slate-600'
            }
          >
            {listUiState.message}
            {listUiState.kind === 'SELECTED_INVALID' && listUiState.reason
              ? ` ${listUiState.reason}`
              : ''}
            {listUiState.kind === 'NONE_SUITABLE' && (listUiState.unsuitableCount || 0) > 0
              ? ` (${listUiState.unsuitableCount} fully evaluated — expand reasons below).`
              : ''}
          </p>
          {suitable.length > 0 && evaluationComplete && !busy && !fetchFailureKind && !isDrumDimensionFilterEmpty(dimensionFilter) ? (
            <p className="text-[12px] text-muted">
              {visibleSuitable.length} of {suitable.length} suitable drums match the dimensions.
            </p>
          ) : null}
          {visibleSuitable.length > 0 && evaluationComplete && !busy && !fetchFailureKind ? (
            <ul className="space-y-2">
              {visibleSuitable.map((c) => {
                const open = expandedCode === c.drum.drumCode;
                return (
                  <li
                    key={c.drum.drumCode}
                    className="rounded-panel border border-emerald-200 bg-white p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <button
                        type="button"
                        className="text-left min-w-0"
                        onClick={() => setExpandedCode(open ? null : c.drum.drumCode)}
                      >
                        <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                          {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          {c.drum.drumCode}
                        </div>
                        <div className="mt-1 pl-5 text-[12px] font-semibold text-slate-600">
                          Material: {drumMaterialLabel(c.drum)}
                        </div>
                        <div className="mt-2 overflow-x-auto pl-5">
                          <DrumDimensionTable drum={c.drum as DrumMasterRecord} />
                        </div>
                      </button>
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Suitable
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          disabled={readOnly}
                          onClick={() => applyManualDrum(c.drum.drumCode)}
                        >
                          Select
                        </Button>
                      </div>
                    </div>
                    <div className={`mt-2 pl-5 ${open ? 'grid grid-cols-1 gap-4 lg:grid-cols-2' : ''}`}>
                      <table className="w-full border-collapse text-[12px]">
                        <thead>
                          <tr className="border-b border-slate-200 text-left">
                            <th scope="col" className="py-1 pr-4 font-semibold text-muted">Measurement</th>
                            <th scope="col" className="py-1 text-right font-semibold text-muted">Value</th>
                          </tr>
                        </thead>
                        <tbody>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Maximum Usable Length</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.capacity.maximumUsableLengthMeters, 0)} m</td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Requested Cutting Length</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(focusCutting, 0)} m</td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Length Utilization</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.lengthUtilizationPercent)}%</td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Load Utilization</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.loadUtilizationPercent)}%</td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Drum Capacity</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.drum.capacity, 0)} kg</td>
                          </tr>
                          <tr className="border-b border-slate-100">
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Maximum Load</th>
                            <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.drum.maxWeight, 0)} kg</td>
                          </tr>
                          <tr>
                            <th scope="row" className="py-1 pr-4 text-left font-medium text-slate-600">Empty Drum Weight</th>
                            <td className="py-1 text-right font-semibold tabular-nums">
                              {c.capacity.emptyDrumNetWeightKg != null
                                ? `${fmt(c.capacity.emptyDrumNetWeightKg)} kg`
                                : 'Pending logistics'}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                      {open && (
                        <table className="w-full border-collapse text-[12px] text-slate-600">
                          <thead>
                            <tr className="border-b border-slate-200 text-left">
                              <th scope="col" className="py-1 pr-4 font-semibold text-muted">Additional Measurement</th>
                              <th scope="col" className="py-1 text-right font-semibold text-muted">Value</th>
                            </tr>
                          </thead>
                          <tbody>
                            <tr className="border-b border-slate-100">
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Cable Weight</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.cableWeightKg)} kg</td>
                            </tr>
                            <tr className="border-b border-slate-100">
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Gross Loaded Drum Weight</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.grossLoadedDrumWeightKg)} kg</td>
                            </tr>
                            <tr className="border-b border-slate-100">
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Windings per Layer</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{c.capacity.windingsPerLayer ?? '—'}</td>
                            </tr>
                            <tr className="border-b border-slate-100">
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Number of Layers</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{c.capacity.layers ?? '—'}</td>
                            </tr>
                            <tr className="border-b border-slate-100">
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Geometrical Capacity</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.capacity.geometricalCapacityMeters, 0)} m</td>
                            </tr>
                            <tr>
                              <th scope="row" className="py-1 pr-4 text-left font-medium">Load-Limited Capacity</th>
                              <td className="py-1 text-right font-semibold tabular-nums">{fmt(c.capacity.loadLimitedCapacityMeters, 0)} m</td>
                            </tr>
                          </tbody>
                        </table>
                      )}
                    </div>
                    {open ? <div className="mt-1 pl-5 text-[12px] text-muted">{c.decision}</div> : null}
                    {c.warnings?.length ? (
                      <p className="mt-2 pl-5 text-[12px] text-amber-700">
                        {c.warnings
                          .map((w) =>
                            /Empty drum weight not configured/i.test(w)
                              ? 'Empty drum weight pending logistics (does not block Add Line).'
                              : w
                          )
                          .join(' · ')}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-3">
            {incomplete.length > 0 && (
              <button
                type="button"
                className="text-[12px] font-semibold text-slate-600 underline"
                onClick={() => setShowIncomplete((v) => !v)}
              >
                {showIncomplete
                  ? 'Hide incomplete drums'
                  : `Show incomplete (${incomplete.length})`}
              </button>
            )}
            <button
              type="button"
              className="text-[12px] font-semibold text-slate-600 underline"
              onClick={() => setShowUnsuitable((v) => !v)}
            >
              {showUnsuitable
                ? 'Hide unsuitable / Why unavailable'
                : 'Show unsuitable / Why isn’t my drum available?'}
            </button>
          </div>
          {showIncomplete && (
            <div className="space-y-2">
              {engineeringGap && engineeringGap.rootCause === 'MASTER_DATA_COMPLETENESS' && (
                <div className="rounded-panel border border-amber-200 bg-amber-50/80 p-3 text-[12px] space-y-1">
                  <div className="font-semibold text-amber-900">
                    Technical Office — master data gap
                  </div>
                  <div className="text-slate-600">
                    Active drums: {engineeringGap.activeDrumCount}. Clearance populated:{' '}
                    {engineeringGap.populated.clearanceMm}/{engineeringGap.activeDrumCount}. MaxLoad
                    populated: {engineeringGap.populated.maxLoadKg}/{engineeringGap.activeDrumCount}.
                    Empty weight (logistics only): {engineeringGap.populated.emptyDrumNetWeightKg}/
                    {engineeringGap.activeDrumCount}.
                  </div>
                  <div className="text-slate-600">
                    TO rule: Excel <span className="font-semibold">Capacity</span> maps to MaxLoad (
                    {engineeringGap.capacityUomNote}; Capacity column preserved). Required template
                    columns: {engineeringGap.importTemplateColumns.join(', ')}.
                  </div>
                  <ul className="list-disc pl-4 text-slate-600">
                    {engineeringGap.minimumMasterDataUpdate.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              <ul className="space-y-2 max-h-48 overflow-y-auto">
                {incomplete.map((c) => (
                  <li
                    key={c.drum.drumCode}
                    className="rounded-panel border border-amber-200 p-3 text-[12px]"
                  >
                    <div className="font-semibold text-slate-800 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                      {c.drum.drumCode}
                      <span className="font-normal text-amber-700">
                        · INCOMPLETE_ENGINEERING_DATA
                      </span>
                    </div>
                    <div className="mt-1 text-muted">
                      Missing: {(c.missingFields || []).join(', ') || 'engineering fields'}
                      {' · '}clearance {c.drum.clearanceMm ?? 'n/a'} · MaxLoad {c.drum.maxWeight ?? 'n/a'}
                    </div>
                    <ul className="mt-1 list-disc pl-4 text-slate-600">
                      {(c.rejectionReasons || c.reasons).map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                    <div className="mt-1 text-muted">{c.decision}</div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {showUnsuitable && (
            <div className="space-y-2">
              {unsuitableSummary.length > 0 && (
                <ul className="rounded-panel border border-slate-200 bg-slate-50 p-3 text-[12px] space-y-1">
                  <li className="font-semibold text-slate-700">
                    Why isn’t my drum available? (summary)
                  </li>
                  {unsuitableSummary.map((row) => (
                    <li key={row.reason} className="text-slate-600">
                      {row.count}× — {row.reason}
                    </li>
                  ))}
                </ul>
              )}
              <ul className="space-y-2 max-h-48 overflow-y-auto">
                {unsuitable.map((c) => (
                  <li
                    key={c.drum.drumCode}
                    className="rounded-panel border border-slate-200 p-3 text-[12px]"
                  >
                    <div className="font-semibold text-slate-800 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
                      {c.drum.drumCode}
                      <span className="font-normal text-muted">
                        · UNSUITABLE · usable {c.capacity.maximumUsableLengthMeters ?? 'n/a'} m · req max{' '}
                        {c.diagnostic?.requiredMaximumLengthM ?? '—'} m
                      </span>
                    </div>
                    <ul className="mt-1 list-disc pl-4 text-slate-600">
                      {(c.rejectionReasons || c.reasons).map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                    <div className="mt-1 text-muted">{c.decision}</div>
                  </li>
                ))}
                {evaluationComplete && unsuitable.length === 0 && incomplete.length === 0 && !fetchFailureKind && (
                  <li className="text-[12px] text-muted">No unsuitable drums to list for this evaluation.</li>
                )}
                {evaluationComplete && unsuitable.length === 0 && incomplete.length > 0 && !fetchFailureKind && (
                  <li className="text-[12px] text-muted">
                    No fully evaluated unsuitable drums — open “Show incomplete” for missing MaxLoad / clearance.
                  </li>
                )}
                {fetchFailureKind && (
                  <li className="text-[12px] text-amber-700">
                    Candidate list unavailable ({fetchFailureKind}). Use Retry after fixing the issue.
                  </li>
                )}
              </ul>
            </div>
          )}
        </div>
        </Fold>
      )}

      {mode === 'AUTOMATIC' && (
        <div className={`rounded-field border border-brand-200 bg-brand-50/40 space-y-3 ${compact ? 'p-2.5' : 'p-4'}`}>
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold text-slate-900">Recommended Drum Plan</h4>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || readOnly}
              onClick={() => retryAutomatic()}
            >
              {fetchFailureKind || !autoPlan ? 'Retry' : 'Recalculate'}
            </Button>
          </div>
          {autoPlan?.isValid && compact ? (
            <p className="text-[12px] text-slate-600">
              {autoPlan.lines.length} drum line{autoPlan.lines.length === 1 ? '' : 's'} · total{' '}
              <span className="font-semibold tabular-nums">{autoPlan.totalLengthM.toLocaleString()} m</span> · see the schedule above
            </p>
          ) : autoPlan?.isValid ? (
            <ul className="space-y-2">
              {autoPlan.lines.map((line) => (
                <li
                  key={`${line.drumCode}-${line.cuttingLengthM}-${line.numberOfDrums}`}
                  className="rounded-panel bg-white border border-slate-200 p-3 text-[13px]"
                >
                  <div className="font-semibold text-slate-900">
                    {line.numberOfDrums} × {line.drumCode} · {line.cuttingLengthM.toLocaleString()} m per drum
                  </div>
                  <div className="mt-1 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[12px]">
                    <div>
                      Max usable: <span className="font-semibold">{fmt(line.maximumUsableLengthM, 0)} m</span>
                    </div>
                    <div>
                      Length util:{' '}
                      <span className="font-semibold">{fmt(line.lengthUtilizationPercent)}%</span>
                    </div>
                    <div>
                      Cable wt: <span className="font-semibold">{fmt(line.cableWeightKg)} kg</span>
                    </div>
                    <div>
                      Gross:{' '}
                      <span className="font-semibold">
                        {fmt(line.grossLoadedDrumWeightKg)} kg
                        {line.emptyDrumNetWeightKg == null ? ' (empty wt n/a)' : ''}
                      </span>
                    </div>
                  </div>
                  <div className="mt-1 text-emerald-700 font-semibold text-[12px] inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Suitable · {autoPlan.selectionMethod || autoPlan.method}
                  </div>
                </li>
              ))}
              <p className="text-[12px] text-slate-600">
                Total: <span className="font-semibold">{autoPlan.totalLengthM.toLocaleString()} m</span>
              </p>
              {autoPlan.rankingNotes.length > 0 && (
                <p className="text-[12px] text-muted">{autoPlan.rankingNotes[0]}</p>
              )}
            </ul>
          ) : (
            <p className="text-[12px] text-amber-800">
              {busy
                ? 'Finding suitable drums...'
                : fetchFailureKind === 'timeout'
                  ? fetchFailureMessage || 'Automatic optimization timed out. Retry to continue.'
                  : autoPlan?.blockingReasons?.[0] ||
                    (autoRetryToken === 0
                      ? (compact ? 'Automatic optimization has not run yet. Drums need MaxLoad and clearance (when Ø≤50) configured.' : 'Click Automatic Optimization to run the drum plan. Drums need MaxLoad and clearance (when Ø≤50) configured.')
                      : autoPlan?.outcome === 'NO_SUITABLE_WITH_INCOMPLETE_CANDIDATES'
                        ? 'No suitable automatic plan — some drums have incomplete engineering data (clearance / MaxLoad). Configure Drum Master or add drum lines by hand.'
                        : 'No suitable automatic plan — all drums were fully evaluated and rejected. Add drum lines by hand or adjust the cutting length.')}
            </p>
          )}
        </div>
      )}

      {compact ? (
        confirmError ? <p className="text-error-600 font-semibold text-[13px]">{confirmError}</p> : null
      ) : (
      <div
        className="rounded-panel border border-slate-200 bg-white p-4 space-y-2"
        data-drum-plan-status={displayConfirmed ? 'CONFIRMED' : 'NOT_CONFIRMED'}
      >
        {displayConfirmed ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-emerald-800 inline-flex items-center gap-1.5">
              <CheckCircle2 className="h-4 w-4" />
              {DRUM_PLAN_CONFIRMED_STATUS_LABEL}
            </p>
            <p className="text-[12px] text-muted">
              {readOnly
                ? 'Drum lines are locked because this inquiry cannot be edited.'
                : 'Add or change drum lines. Total length is the sum of drums × cutting length.'}
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-900 inline-flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                {DRUM_PLAN_NOT_CONFIRMED_STATUS_LABEL}
              </p>
              <p className="text-[12px] text-muted">
                {confirming
                  ? 'Saving the physical drum plan…'
                  : totalMismatch
                    ? 'The drum schedule does not match the required total length.'
                    : 'Select a valid cutting length and drum. Container Study requires a CONFIRMED plan.'}
              </p>
            </div>
          </div>
        )}
        {!displayConfirmed &&
          autoConfirmDecision.issues.some((issue) => issue.code !== 'SCOPE_REQUIRED') && (
          <p className="text-[12px] text-amber-800">
            {autoConfirmDecision.issues.find((issue) => issue.code !== 'SCOPE_REQUIRED')?.message}
          </p>
        )}
        {confirmError && <p className="text-error-600 font-semibold text-[13px]">{confirmError}</p>}
      </div>
      )}

      {(error || localError) && (
        <p className="text-error-600 font-semibold text-[13px]">{error || localError}</p>
      )}
    </div>
  );
};
