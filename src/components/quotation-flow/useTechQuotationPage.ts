import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ACTION_LABEL as ACTION_DONE_LABEL } from '../../domain/quotationFlow';
import { useAuth } from '../../context/AuthContext';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { useUnsavedChangesGuard } from '../ui/useUnsavedChangesGuard';
import { useDrumMasterList } from '../common/DrumMasterSelect';
import {
  flowErrorMessage,
  quotationFlowApi,
  type FlowAction,
  type QuotationFile,
  type QuotationFlowDetail,
  type RecalculateLineResult,
  type TechnicalContainerPlan,
  type TechnicalLine,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import { technicalDrumRows } from '../../domain/costingDonePlan';
import { linesNotReadyForCosting } from '../../domain/linesReadyForCosting';
import { newCablesAwaitingApproval, tdsProgress, type TdsProgress } from './TechQuoteHelpers';
import { useLagging, type LaggingControl } from './useLagging';

/** What Release asks of a line (the server asks the same). */
function lineForCosting(l: TechnicalLine) {
  const { rows } = technicalDrumRows(l.drumSchedule, { plusPercent: 0, minusPercent: 0 });
  return { lineNumber: l.lineNumber, materialNumber: l.materialNumber, drumRows: rows.length, cuttingLengthsM: rows.map((r) => r.cuttingLengthM), productionLimitM: l.productionLimitM };
}

/** Asked before a tab, a page or a workflow step would drop cutting changes nobody saved. */
export const DISCARD_CUTTING_QUESTION = 'Discard the unsaved cutting changes?';

export interface ConfirmState {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  run: () => Promise<void>;
}

/** Files Sales attached plus the TDS and design files on the cables. */
export function attachmentCount(files: QuotationFile[] | null, lines: TechnicalLine[]): number {
  return (files?.length ?? 0) + lines.reduce((n, l) => n + (l.technicalOffer ? 1 : 0) + (l.designFile ? 1 : 0), 0);
}

/** Everything a Technical Office quotation screen (classic or pilot) shows and does once the quotation has loaded. */
export interface TechQuotationPage {
  token: string;
  detail: QuotationFlowDetail;
  technical: TechnicalQuotation;
  files: QuotationFile[] | null;
  filesError: string | null;
  canEdit: boolean;
  tds: TdsProgress;
  /** Why Release waits for the Technical Office manager (a new cable not approved yet), or null. */
  cablesAwaitingApproval: string | null;
  chatTitle: string;
  attachments: number;
  drumMaster: ReturnType<typeof useDrumMasterList>;
  loadError: string | null;
  opError: string | null;
  notice: string | null;
  tab: string;
  /** Switches the tab; leaving the Cables tab with an unsaved cutting row asks first (nothing changes until Discard). */
  setTab: (tab: string) => void;
  /**
   * R13-6: true when nothing is unsaved, or the user answered "Discard" to the question. Every step that would drop an unsaved
   * cutting row (another tab, another page, a workflow step, Recalculate) asks through this one function.
   */
  confirmDiscard: () => boolean;
  /** Opens another page of the app, after confirmDiscard. */
  go: (path: string) => void;
  /** Changes with every Discard, so the cutting rows start again from what was saved. */
  cuttingResetKey: number;
  chatCount: number | null;
  setChatCount: (n: number | null) => void;
  activityKey: number;
  bumpActivity: () => void;
  recalcResults: RecalculateLineResult[] | null;
  setRecalcResults: (r: RecalculateLineResult[] | null) => void;
  recalcBusy: boolean;
  busyLineId: string | null;
  setCuttingUnsaved: (unsaved: boolean) => void;
  addingCable: boolean;
  setAddingCable: (adding: boolean) => void;
  confirm: ConfirmState | null;
  setConfirm: (c: ConfirmState | null) => void;
  confirmBusy: boolean;
  runConfirm: () => Promise<void>;
  /** An approved Urgent request: Issue then needs the uploaded TDS, so the release note says it. */
  urgentApproved: boolean;
  onUrgentState: (s: { request: { status: string } | null }) => void;
  load: (initial: boolean) => Promise<void>;
  setTechnical: (t: TechnicalQuotation) => void;
  setNotice: (n: string | null) => void;
  setOpError: (e: string | null) => void;
  lineOp: (line: TechnicalLine, op: () => Promise<TechnicalQuotation>, done: string) => Promise<void>;
  onCableChanged: (next: TechnicalQuotation, message: string) => void;
  onDecision: (action: FlowAction | null) => void;
  download: (fn: () => Promise<void>) => void;
  recalculateAll: () => Promise<void>;
  reorderLines: (lineIds: string[]) => void;
  saveTolerance: (line: TechnicalLine, plusPercent: number | null, minusPercent: number | null) => Promise<void>;
  /** R13-8A: a container plan was saved by the study: read the quotation again (its stamp, its activity). */
  onContainerPlanSaved: () => Promise<void>;
  /** R13-7B: the Lagging switches of the page (the header's and every cable's and drum's) share this one control. */
  lagging: LaggingControl;
}

export type TechQuotationPageState =
  | { status: 'signin' }
  | { status: 'loading' }
  | { status: 'failed'; message: string; retry: () => void }
  | { status: 'ready'; page: TechQuotationPage };

/**
 * The state and operations of one Technical Office quotation, shared by the classic page and the pilot page
 * (R13-11): one load, one live refresh, one set of handlers. The two screens only differ in how they draw it.
 */
export function useTechQuotationPage(inquiryId: string): TechQuotationPageState {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  // The Drum Master for the cutting rows: one load for the page, whichever rows are open.
  const drumMaster = useDrumMasterList(Boolean(jwtToken));
  const [detail, setDetail] = useState<QuotationFlowDetail | null>(null);
  const [technical, setTechnical] = useState<TechnicalQuotation | null>(null);
  const [files, setFiles] = useState<QuotationFile[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [urgentApproved, setUrgentApproved] = useState(false);
  const onUrgentState = useCallback((s: { request: { status: string } | null }) => setUrgentApproved(s.request?.status === 'APPROVED'), []);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opError, setOpError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTabNow] = useState('cables');
  const [chatCount, setChatCount] = useState<number | null>(null);
  const [activityKey, setActivityKey] = useState(0);
  const [recalcResults, setRecalcResults] = useState<RecalculateLineResult[] | null>(null);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  // R13-6: a cutting row holds changes nobody saved (the page then keeps still and warns before it is left).
  const [cuttingUnsaved, setCuttingUnsaved] = useState(false);
  const [cuttingResetKey, setCuttingResetKey] = useState(0);
  const [addingCable, setAddingCable] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const loadSeq = useRef(0);
  // R13-7B: ONE lagging control for the header switch and the cable grid, so no two lagging requests run together.
  const lagging = useLagging(jwtToken && detail ? { token: jwtToken, inquiryId: detail.inquiryId, onUpdated: setTechnical } : null);
  const reorderChain = useRef<Promise<void>>(Promise.resolve());
  const reorderSeq = useRef(0);
  // Cable moves still being saved. Counted in a ref (read by the save chain) and mirrored in state, so the
  // page re-renders and the live refresh it held runs once the last move is saved.
  const pendingReorders = useRef(0);
  const [reordersPending, setReordersPending] = useState(0);

  const load = useCallback(
    async (initial: boolean) => {
      if (!jwtToken) return;
      const seq = ++loadSeq.current;
      if (initial) setLoading(true);
      try {
        const [d, t] = await Promise.all([quotationFlowApi.detail(jwtToken, inquiryId), quotationFlowApi.technical(jwtToken, inquiryId)]);
        if (seq !== loadSeq.current) return;
        setDetail(d);
        setTechnical(t);
        setLoadError(null);
      } catch (e) {
        if (seq !== loadSeq.current) return;
        setLoadError(flowErrorMessage(e, 'The quotation could not be opened.'));
      } finally {
        if (seq === loadSeq.current && initial) setLoading(false);
      }
      quotationFlowApi
        .files(jwtToken, inquiryId)
        .then((f) => {
          if (seq !== loadSeq.current) return;
          setFiles(f);
          setFilesError(null);
        })
        .catch((e) => {
          if (seq === loadSeq.current) setFilesError(flowErrorMessage(e, 'The Sales files could not be listed.'));
        });
    },
    [inquiryId, jwtToken]
  );

  useEffect(() => {
    setDetail(null);
    setTechnical(null);
    setFiles(null);
    setNotice(null);
    setOpError(null);
    setAddingCable(false);
    setRecalcResults(null);
    setChatCount(null);
    setTabNow('cables');
    void load(true);
  }, [load]);

  // Live refresh (item 8): another user's change to this quotation reloads it quietly, but never while a
  // field, dialog, line operation or unsaved cutting row is open here.
  useLiveRefresh([liveTopics.quotation(inquiryId)], () => {
    void load(false);
    setActivityKey((k) => k + 1);
  }, { paused: Boolean(cuttingUnsaved || addingCable || confirm || confirmBusy || busyLineId || recalcBusy || reordersPending > 0) });
  useUnsavedChangesGuard(cuttingUnsaved);

  /** The one question for everything in the page that would drop an unsaved cutting row. */
  const confirmDiscard = () => {
    if (!cuttingUnsaved) return true;
    if (!window.confirm(DISCARD_CUTTING_QUESTION)) return false;
    // Discard: the rows start again from what was saved, and the page no longer counts anything as unsaved.
    setCuttingUnsaved(false);
    setCuttingResetKey((k) => k + 1);
    return true;
  };
  const setTab = (next: string) => {
    if (next !== tab && !confirmDiscard()) return;
    setTabNow(next);
  };
  const go = (path: string) => {
    if (confirmDiscard()) navigate(path);
  };

  if (!jwtToken) return { status: 'signin' };
  if (loading && !detail) return { status: 'loading' };
  if (!detail || !technical) return { status: 'failed', message: loadError ?? 'Something went wrong.', retry: () => void load(true) };

  const token = jwtToken;
  const canEdit = technical.canEdit;
  const tds = tdsProgress(technical.lines);
  // Item 6: a Sales quotation's chat is the "Quotation chat"; only a customer's inquiry keeps "Inquiry chat".
  const chatTitle = `${detail.recordNoun ?? 'Quotation'} chat`;

  /** Runs a change on one cable; on success the server's new technical view replaces ours. */
  const lineOp = async (line: TechnicalLine, op: () => Promise<TechnicalQuotation>, done: string) => {
    setBusyLineId(line.id);
    setOpError(null);
    setNotice(null);
    try {
      const next = await op();
      setTechnical(next);
      setNotice(done);
      setActivityKey((k) => k + 1);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'That change was not saved.'));
      // The quotation may have moved on (taken by someone else, released...): show the latest.
      void load(false);
    } finally {
      setBusyLineId(null);
    }
  };

  /** A cable changed from the cable library (specs saved, a rematch used): the server's view replaces ours. */
  const onCableChanged = (next: TechnicalQuotation, message: string) => {
    setTechnical(next);
    setNotice(message);
    setOpError(null);
    setActivityKey((k) => k + 1);
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmBusy(true);
    try {
      await confirm.run();
    } finally {
      setConfirmBusy(false);
      setConfirm(null);
    }
  };

  const onDecision = (action: FlowAction | null) => {
    setOpError(null);
    setNotice(action ? `${ACTION_DONE_LABEL[action]}.` : null);
    void load(false);
  };

  const download = (fn: () => Promise<void>) => {
    setOpError(null);
    fn().catch((e) => setOpError(flowErrorMessage(e, 'The file could not be downloaded.')));
  };

  /** One Recalculate for the whole quotation: drums set by hand are kept, the rest are suggested again. */
  const recalculateAll = async () => {
    setRecalcBusy(true);
    setOpError(null);
    setNotice(null);
    try {
      const { results, technical: next } = await quotationFlowApi.recalculateQuotation(token, detail.inquiryId);
      setTechnical(next);
      setRecalcResults(results);
      setActivityKey((k) => k + 1);
      const updated = results.filter((r) => r.status === 'UPDATED').length;
      setNotice(`Drums recalculated: ${updated} of ${results.length} cables updated.`);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'The drums were not recalculated.'));
      void load(false);
    } finally {
      setRecalcBusy(false);
    }
  };

  /**
   * The engineer moved a cable: the grid shows the new order at once, and the moves are saved one after
   * another (the last one wins). On an error the page reloads the order the server has.
   */
  const reorderLines = (lineIds: string[]) => {
    const byId = new Map(technical.lines.map((l) => [l.id, l]));
    setTechnical({ ...technical, lines: lineIds.flatMap((id, i) => (byId.has(id) ? [{ ...byId.get(id)!, lineNumber: i + 1 }] : [])) });
    setOpError(null);
    setNotice(null);
    const seq = ++reorderSeq.current;
    // A quiet reload already on its way would bring back the old order: drop its answer.
    loadSeq.current += 1;
    pendingReorders.current += 1;
    setReordersPending(pendingReorders.current);
    reorderChain.current = reorderChain.current.then(async () => {
      try {
        const next = await quotationFlowApi.reorderLines(token, detail.inquiryId, lineIds);
        if (seq !== reorderSeq.current) return;
        setTechnical(next);
        setNotice('Cable order saved.');
        setActivityKey((k) => k + 1);
      } catch (e) {
        if (seq !== reorderSeq.current) return;
        setOpError(flowErrorMessage(e, 'The new cable order was not saved.'));
        void load(false);
      } finally {
        pendingReorders.current -= 1;
        setReordersPending(pendingReorders.current);
      }
    });
  };

  /** Saves the + / − tolerance typed in the grid; an error goes back to the cell, which shows it. */
  const saveTolerance = async (line: TechnicalLine, plusPercent: number | null, minusPercent: number | null) => {
    const next = await quotationFlowApi.updateLine(token, detail.inquiryId, line.id, {
      cableTolerancePercent: plusPercent,
      cableToleranceNegativePercent: minusPercent,
    });
    setTechnical(next);
    setOpError(null);
    setNotice(`Tolerance saved for line ${line.lineNumber}.`);
    setActivityKey((k) => k + 1);
  };

  const onContainerPlanSaved = async () => {
    try {
      setTechnical(await quotationFlowApi.technical(token, detail.inquiryId));
      setActivityKey((k) => k + 1);
    } catch (e) {
      setOpError(flowErrorMessage(e, 'The quotation could not be read again after the plan was saved.'));
    }
  };

  const attachments = attachmentCount(files, technical.lines);

  return {
    status: 'ready',
    page: {
      token,
      detail,
      technical,
      files,
      filesError,
      canEdit,
      tds,
      cablesAwaitingApproval: newCablesAwaitingApproval(technical.lines, technical.quotationWaitsForMaster === true) ?? (technical.costedFromDrums === false ? null : linesNotReadyForCosting(technical.lines.map(lineForCosting))),
      chatTitle,
      attachments,
      drumMaster,
      loadError,
      opError,
      notice,
      tab,
      setTab,
      confirmDiscard,
      go,
      cuttingResetKey,
      chatCount,
      setChatCount,
      activityKey,
      bumpActivity: () => setActivityKey((k) => k + 1),
      recalcResults,
      setRecalcResults,
      recalcBusy,
      busyLineId,
      setCuttingUnsaved,
      addingCable,
      setAddingCable,
      confirm,
      setConfirm,
      confirmBusy,
      runConfirm,
      urgentApproved,
      onUrgentState,
      load,
      setTechnical,
      setNotice,
      setOpError,
      lineOp,
      onCableChanged,
      onDecision,
      download,
      recalculateAll,
      reorderLines,
      saveTolerance,
      onContainerPlanSaved,
      lagging,
    },
  };
}
