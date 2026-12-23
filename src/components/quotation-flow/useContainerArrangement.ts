import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HttpError } from '../../api/httpClient';
import { applyMove, canUndo, isCalculated, isChanged, markSaved, resetToCalculated, startSession, undo as undoStep, type ArrangeSession } from '../../domain/containerStudy/arrangementHistory';
import { addContainer, floorBoxesFor, moveOnFloor, moveToContainer, rotateUnit, stackOnto, withLayout, withoutEmptyContainers, type MoveResult } from '../../domain/containerStudy/arrangementMoves';
import type { Arrangement, LoadUnit } from '../../domain/containerStudy/containerStudyTypes';
import { loadUnitOfView } from '../../domain/containerStudy/containerStudyView';
import { NUDGE_LARGE_MM, NUDGE_MM } from '../../domain/containerStudy/arrangementScene';
import type { ContainerTypeCode } from '../../domain/stackingSafety/safetyTypes';
import { flowErrorMessage, quotationFlowApi, type ArrangementCheckView, type ContainerStudyView, type StudyPlanView } from '../../services/quotationFlowApiService';

/**
 * R13-8B: the working copy of an arrangement on the Technical Office page. The engineer moves drums and pallets; every move is tried
 * here first (walls, floor space, the two-layer rules: the pure functions in the domain), then asked of the server (payload, stacking,
 * the container's inside size: the same plan evaluation the save runs). A refused move changes nothing (the unit is where it was) and
 * says why. Undo and Reset to calculated step through the session; Save sends the arrangement, the server checks it again.
 */

export interface ArrangeRefusal {
  message: string;
  unitId: string | null;
}

export interface ContainerArrangeControl {
  session: ArrangeSession;
  arrangement: Arrangement;
  units: LoadUnit[];
  unitById: Map<string, LoadUnit>;
  selectedId: string | null;
  select: (id: string | null) => void;
  activeContainer: number;
  setActiveContainer: (i: number) => void;
  refusal: ArrangeRefusal | null;
  clearRefusal: () => void;
  check: ArrangementCheckView | null;
  busy: boolean;
  canUndo: boolean;
  isCalculated: boolean;
  changed: boolean;
  /** True when the arrangement has a drum on a second layer (saving it needs the engineer's confirmation). */
  stacked: boolean;
  startedFrom: 'SAVED_MANUAL' | 'CALCULATED' | 'CALCULATED_SAVED_OUT_OF_DATE';
  moveTo: (unitId: string, to: { containerIndex: number; xMm: number; yMm: number }) => Promise<void>;
  moveToContainerOf: (unitId: string, containerIndex: number) => Promise<void>;
  stackOn: (upperId: string, lowerId: string) => Promise<void>;
  liftOff: (unitId: string) => Promise<void>;
  rotate: (unitId: string) => Promise<void>;
  nudge: (unitId: string, dx: number, dy: number) => Promise<void>;
  /** Arrow-key step for the selected unit (Shift = the larger step). */
  keyStep: (key: string, shift: boolean) => number | null;
  addContainerOf: (typeCode: ContainerTypeCode) => void;
  undo: () => void;
  reset: () => void;
  rationale: string;
  setRationale: (s: string) => void;
  confirmed: boolean;
  confirmStacking: () => void;
  replaceManual: boolean;
  setReplaceManual: (b: boolean) => void;
  saving: boolean;
  saveError: string | null;
  saveNotice: string | null;
  canSave: boolean;
  save: () => Promise<void>;
}

export interface ContainerArrangeInput {
  token: string;
  inquiryId: string;
  view: ContainerStudyView;
  /** The plan on screen when the panel was opened: what Reset to calculated goes back to. */
  plan: StudyPlanView;
  adoptView: (v: ContainerStudyView) => void;
  onSaved: () => Promise<void> | void;
  /** Only the engineer who holds the quotation and a Technical Office manager arrange: for anyone else nothing is asked of the server. */
  enabled?: boolean;
}

export function useContainerArrangement({ token, inquiryId, view, plan, adoptView, onSaved, enabled = true }: ContainerArrangeInput): ContainerArrangeControl {
  const units = useMemo(() => view.units.map(loadUnitOfView), [view.units]);
  const unitById = useMemo(() => new Map(units.map((u) => [u.id, u])), [units]);
  const calculated = useMemo(() => withLayout(plan.arrangement, new Map(plan.layout.map((p) => [p.unitId, { containerIndex: p.containerIndex, xMm: p.xMm, yMm: p.yMm }]))), [plan]);
  const savedManual = view.saved && view.saved.source === 'MANUAL' && view.saved.arrangement ? view.saved : null;
  const startedFrom: ContainerArrangeControl['startedFrom'] = savedManual ? (savedManual.stale ? 'CALCULATED_SAVED_OUT_OF_DATE' : 'SAVED_MANUAL') : 'CALCULATED';

  const [session, setSession] = useState<ArrangeSession>(() => startSession(calculated, savedManual && !savedManual.stale ? savedManual.arrangement : null));
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeContainer, setActiveContainer] = useState(0);
  const [refusal, setRefusal] = useState<ArrangeRefusal | null>(null);
  const [check, setCheck] = useState<ArrangementCheckView | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [rationale, setRationale] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [replaceManual, setReplaceManual] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const arrangement = session.present;
  const stacked = arrangement.containers.some((c) => c.units.some((u) => u.layer === 2));

  /** Asks the server about an arrangement on its own (no move): the state badge and the list of what is missing. */
  const askState = useCallback(
    async (arr: Arrangement) => {
      if (!enabled) return;
      try {
        // An empty container is left out when the arrangement is saved, so it is left out of the check too.
        setCheck(await quotationFlowApi.checkContainerArrangement(token, inquiryId, { arrangement: withoutEmptyContainers(arr) }));
      } catch (e) {
        setCheck(null);
        setRefusal({ message: flowErrorMessage(e, 'The arrangement could not be checked.'), unitId: null });
      }
    },
    [token, inquiryId, enabled]
  );

  useEffect(() => {
    void askState(sessionRef.current.present);
  }, [askState]);

  const attempt = useCallback(
    async (unitId: string | null, run: (s: ArrangeSession) => MoveResult) => {
      if (!enabled || busyRef.current) return;
      const s = sessionRef.current;
      const r = run(s);
      if (!r.ok) {
        setRefusal({ message: r.reason, unitId });
        return;
      }
      busyRef.current = true;
      setBusy(true);
      setRefusal(null);
      setSaveNotice(null);
      try {
        const verdict = await quotationFlowApi.checkContainerArrangement(token, inquiryId, { arrangement: withoutEmptyContainers(r.arrangement), before: withoutEmptyContainers(s.present) });
        if (!verdict.ok) {
          setRefusal({ message: verdict.reasons.join(' '), unitId });
          return;
        }
        setSession((cur) => applyMove(cur, r.arrangement));
        setCheck(verdict);
        setConfirmed(false);
      } catch (e) {
        setRefusal({ message: flowErrorMessage(e, 'The move could not be checked, so it was not made.'), unitId });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [token, inquiryId, enabled]
  );

  const place = (s: ArrangeSession) => ({ arr: s.present, boxes: floorBoxesFor(s.present, view.containerFloors) });
  const moveTo: ContainerArrangeControl['moveTo'] = (unitId, to) => attempt(unitId, (s) => moveOnFloor(place(s).arr, units, place(s).boxes, unitId, to));
  const moveToContainerOf: ContainerArrangeControl['moveToContainerOf'] = (unitId, i) => attempt(unitId, (s) => moveToContainer(place(s).arr, units, place(s).boxes, unitId, i));
  const stackOn: ContainerArrangeControl['stackOn'] = (upperId, lowerId) => attempt(upperId, (s) => stackOnto(place(s).arr, units, upperId, lowerId));
  const rotate: ContainerArrangeControl['rotate'] = (unitId) => attempt(unitId, (s) => rotateUnit(place(s).arr, units, place(s).boxes, unitId));
  const liftOff: ContainerArrangeControl['liftOff'] = async (unitId) => {
    const at = arrangement.containers.findIndex((c) => c.units.some((u) => u.unitId === unitId && u.layer === 2));
    if (at < 0) return;
    await attempt(unitId, (s) => moveToContainer(place(s).arr, units, place(s).boxes, unitId, at));
  };
  const nudge: ContainerArrangeControl['nudge'] = async (unitId, dx, dy) => {
    const at = arrangement.containers.findIndex((c) => c.units.some((u) => u.unitId === unitId));
    const au = at < 0 ? undefined : arrangement.containers[at].units.find((u) => u.unitId === unitId);
    if (!au || au.layer !== 1 || typeof au.xMm !== 'number' || typeof au.yMm !== 'number') {
      setRefusal({ message: 'That drum stands on another one: lift it off first, or move the drum under it.', unitId });
      return;
    }
    const x = au.xMm + dx;
    const y = au.yMm + dy;
    await attempt(unitId, (s) => moveOnFloor(place(s).arr, units, place(s).boxes, unitId, { containerIndex: at, xMm: x, yMm: y }));
  };

  const resultOf = (next: ArrangeSession) => {
    setSession(next);
    setConfirmed(false);
    setRefusal(null);
    setSaveNotice(null);
    void askState(next.present);
  };
  const addContainerOf = (typeCode: ContainerTypeCode) => {
    setRefusal(null);
    resultOf(applyMove(sessionRef.current, addContainer(sessionRef.current.present, typeCode)));
    setActiveContainer(sessionRef.current.present.containers.length);
  };
  const doUndo = () => resultOf(undoStep(sessionRef.current));
  const doReset = () => resultOf(resetToCalculated(sessionRef.current));

  const keyStep = (key: string, shift: boolean): number | null => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return null;
    return shift ? NUDGE_LARGE_MM : NUDGE_MM;
  };

  const baseSaveInvalid = !check || check.state === 'INVALID';
  const needsConfirm = stacked && !confirmed;
  // An arrangement placed by hand always needs the engineer's reason (it is never the recommended plan); the calculated plan asks the server.
  const rationaleOk = isCalculated(session) || rationale.trim().length >= 10;
  const calculatedOverManual = isCalculated(session) && Boolean(savedManual);
  const canSave = !busy && !saving && isChanged(session) && !baseSaveInvalid && !needsConfirm && rationaleOk && (!calculatedOverManual || replaceManual);

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      // The calculated plan is saved as the calculated plan (no positions: the packing rule places it); anything else as placed by hand.
      const arr = withoutEmptyContainers(isCalculated(sessionRef.current) ? plan.arrangement : sessionRef.current.present);
      const v = await quotationFlowApi.saveContainerPlan(token, inquiryId, {
        arrangement: arr,
        confirmStacking: stacked ? confirmed : false,
        ...(rationale.trim() ? { rationale: rationale.trim() } : {}),
        requestedState: check?.state === 'FINAL' ? 'FINAL' : 'PRELIMINARY',
        ...(replaceManual ? { replaceManual: true } : {}),
      });
      adoptView(v);
      setSession((cur) => markSaved(cur));
      setSaveNotice(`Arrangement saved: ${v.saved?.mix ?? ''} (${(v.saved?.state ?? '').toLowerCase()}) by ${v.saved?.savedBy ?? 'you'}.`);
      await onSaved();
    } catch (e) {
      const details = e instanceof HttpError ? (e.body as { details?: { violations?: string[]; missingData?: string[] } } | undefined)?.details : undefined;
      setSaveError([flowErrorMessage(e, 'The arrangement was not saved.'), ...(details?.violations ?? [])].join(' '));
    } finally {
      setSaving(false);
    }
  };

  return {
    session,
    arrangement,
    units,
    unitById,
    selectedId,
    select: setSelectedId,
    activeContainer: Math.min(activeContainer, Math.max(0, arrangement.containers.length - 1)),
    setActiveContainer,
    refusal,
    clearRefusal: () => setRefusal(null),
    check,
    busy,
    canUndo: canUndo(session),
    isCalculated: isCalculated(session),
    changed: isChanged(session),
    stacked,
    startedFrom,
    moveTo,
    moveToContainerOf,
    stackOn,
    liftOff,
    rotate,
    nudge,
    keyStep,
    addContainerOf,
    undo: doUndo,
    reset: doReset,
    rationale,
    setRationale,
    confirmed,
    confirmStacking: () => setConfirmed(true),
    replaceManual,
    setReplaceManual,
    saving,
    saveError,
    saveNotice,
    canSave,
    save,
  };
}

