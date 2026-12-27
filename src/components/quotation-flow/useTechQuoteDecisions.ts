import { useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type FlowAction, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { ONE_CLICK_ACTIONS, groupDecisions, missingTdsNote, releaseBlockedReason, type DecisionGroups, type TdsProgress } from './TechQuoteHelpers';

export interface TechQuoteDecisionsInput {
  token: string;
  detail: QuotationFlowDetail;
  tds: TdsProgress;
  /** Why Release waits for the Technical Office manager (a new cable not approved yet), or null. */
  cablesAwaitingApproval?: string | null;
  /** An approved Urgent request: a missing TDS must still be uploaded before Issue, so the note says it. */
  urgentApproved?: boolean;
  /** Called after a step went through (or failed in a way that may have changed the state). */
  onChanged: (doneAction: FlowAction | null) => void;
  /** R13-6: asked before a step runs; false (the user kept their unsaved cutting changes) stops it. Defaults to allowing it. */
  confirmDiscard?: () => boolean;
  /** R13-11: how the available actions are grouped into primary / secondary buttons (the classic panel's own grouping by default). */
  group?: (available: FlowAction[]) => DecisionGroups;
}

/**
 * What the Technical Office decisions do, shared by the classic Decisions panel and the pilot action bar (R13-11): the
 * server's availableActions are grouped into buttons, Take and Resume run with one click, the others open the shared
 * action dialog, and Release says which cables have no TDS without waiting for them. The server still decides and refuses what is not allowed.
 */
export function useTechQuoteDecisions({ token, detail, tds, cablesAwaitingApproval = null, urgentApproved = false, onChanged, group = groupDecisions, confirmDiscard }: TechQuoteDecisionsInput) {
  const [dialogAction, setDialogAction] = useState<FlowAction | null>(null);
  const [running, setRunning] = useState<FlowAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = group(detail.availableActions);
  const releaseBlocked = releaseBlockedReason(tds) ?? cablesAwaitingApproval;
  const tdsNote = missingTdsNote(tds, urgentApproved);

  const run = async (action: FlowAction) => {
    // A step (Release above all) must not go out while a cutting row holds drums nobody saved: ask first, nothing is sent on No.
    if (confirmDiscard && !confirmDiscard()) return;
    setError(null);
    if (action === 'release' && releaseBlocked) {
      setError(releaseBlocked);
      return;
    }
    if (!ONE_CLICK_ACTIONS.has(action)) {
      setDialogAction(action);
      return;
    }
    setRunning(action);
    try {
      await quotationFlowApi.runAction(token, detail.inquiryId, { action });
      onChanged(action);
    } catch (e) {
      // A 409 means someone else changed it first (for example took it): show their message and reload.
      setError(flowErrorMessage(e, 'That step did not go through.'));
      onChanged(null);
    } finally {
      setRunning(null);
    }
  };

  const dialogProps = {
    token,
    inquiryId: detail.inquiryId,
    action: dialogAction,
    subject: [detail.inquiryNumber, `V${detail.versionNo}`, detail.customerName].filter(Boolean).join(' · '),
    marketRegion: detail.marketRegion,
    priority: detail.priority,
    holderUserId: detail.holderUserId,
    releaseWithoutTds: tdsNote !== null,
    onClose: () => {
      setDialogAction(null);
      // The step may have been refused because someone else moved the quotation; show the latest.
      onChanged(null);
    },
    onDone: (action: FlowAction) => {
      setDialogAction(null);
      setError(null);
      onChanged(action);
    },
  };

  return { groups, run, running, error, releaseBlocked, tdsNote, dialogProps };
}
