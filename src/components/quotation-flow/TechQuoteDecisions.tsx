import React, { useState } from 'react';
import {
  ACTION_LABEL,
  flowErrorMessage,
  quotationFlowApi,
  type FlowAction,
  type QuotationFlowDetail,
} from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { ONE_CLICK_ACTIONS, groupDecisions, releaseBlockedReason, type TdsProgress } from './TechQuoteHelpers';

export interface TechQuoteDecisionsProps {
  token: string;
  detail: QuotationFlowDetail;
  tds: TdsProgress;
  /** Why Release waits for the Technical Office manager (a new cable not approved yet), or null. */
  cablesAwaitingApproval?: string | null;
  /** R13-5: an approved Urgent request lets Release go ahead without the technical offer (TDS). */
  urgentApproved?: boolean;
  /** Called after a step went through (or failed in a way that may have changed the state). */
  onChanged: (doneAction: FlowAction | null) => void;
}

/**
 * The decisions panel, built only from the server's availableActions. Take, Resume and Return to box run
 * with one click; the others open the shared action dialog. Release waits until every cable has its TDS.
 */
export const TechQuoteDecisions: React.FC<TechQuoteDecisionsProps> = ({ token, detail, tds, cablesAwaitingApproval = null, urgentApproved = false, onChanged }) => {
  const [dialogAction, setDialogAction] = useState<FlowAction | null>(null);
  const [running, setRunning] = useState<FlowAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = groupDecisions(detail.availableActions);
  const releaseBlocked = releaseBlockedReason(tds, urgentApproved) ?? cablesAwaitingApproval;
  const urgentDeferral = urgentApproved && !tds.complete && tds.total > 0;

  const run = async (action: FlowAction) => {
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

  const button = (action: FlowAction, primary: boolean) => {
    const blocked = action === 'release' ? releaseBlocked : null;
    const el = (
      <button
        key={action}
        type="button"
        className={primary ? 'eq-btn w-full' : 'eq-btn2 w-full'}
        disabled={running !== null || Boolean(blocked)}
        onClick={() => void run(action)}
        data-testid={`techquote-action-${action}`}
      >
        {running === action ? 'Working…' : ACTION_LABEL[action]}
        {action === 'release' && (
          <span className="ml-1 text-[11px] font-normal opacity-90">
            (TDS {tds.done} of {tds.total})
          </span>
        )}
      </button>
    );
    // A disabled button shows no tooltip in every browser, so the wrapper carries it.
    return blocked ? (
      <span key={action} title={blocked} className="block">
        {el}
      </span>
    ) : (
      el
    );
  };

  const nothing = !groups.primary && groups.secondary.length === 0 && !groups.reject;

  return (
    <div className="eq-card space-y-3 p-4" data-testid="techquote-decisions">
      <h3 className="font-bold text-[#002f60]">Decisions</h3>
      {nothing ? (
        <p className="text-[13px] text-slate-500">No step is open to you on this quotation right now.</p>
      ) : (
        <div className="space-y-2">
          {groups.primary && button(groups.primary, true)}
          {groups.secondary.map((a) => button(a, false))}
          {(groups.primary === 'release' || groups.secondary.includes('release')) && releaseBlocked && (
            <p className="text-[12px] text-[#f05335]">{releaseBlocked}</p>
          )}
          {urgentDeferral && (groups.primary === 'release' || groups.secondary.includes('release')) && (
            <p className="text-[12px] text-slate-700" data-testid="techquote-urgent-release-note">
              Urgent is approved: you may release without the technical offer. Every cable must still pass the Costing check, and Costing uploads the technical offer afterwards.
            </p>
          )}
          {groups.reject && (
            <button
              type="button"
              className="eq-btn w-full border-red-700 bg-red-700 hover:bg-red-800"
              disabled={running !== null}
              onClick={() => void run('reject')}
              data-testid="techquote-action-reject"
            >
              {ACTION_LABEL.reject}
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">
          {error}
        </p>
      )}
      <FlowActionDialog
        token={token}
        inquiryId={detail.inquiryId}
        action={dialogAction}
        marketRegion={detail.marketRegion}
        priority={detail.priority}
        holderUserId={detail.holderUserId}
        releaseWithoutTds={urgentDeferral}
        onClose={() => {
          setDialogAction(null);
          // The step may have been refused because someone else moved the quotation; show the latest.
          onChanged(null);
        }}
        onDone={(action) => {
          setDialogAction(null);
          setError(null);
          onChanged(action);
        }}
      />
    </div>
  );
};
