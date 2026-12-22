import React from 'react';
import { ACTION_LABEL, type FlowAction } from '../../services/quotationFlowApiService';
import { FlowActionDialog } from './FlowActionDialog';
import { pilotActionGroups } from './techQuotePilotModel';
import { useTechQuoteDecisions, type TechQuoteDecisionsInput } from './useTechQuoteDecisions';

/**
 * R13-11: the pilot screen's one action bar, top right. It has the same buttons the classic Decisions panel had
 * (Take, Resume, Release, Assign, Delegate, Return to box, Hold, Send to Procurement, Return to Sales, Reject) with the
 * same test ids, but only those the server lists for this user: the next step is the primary button, the others are
 * secondary, a step that is not allowed is not drawn. The server still refuses anything it did not allow.
 */
export const TechQuoteActionBar: React.FC<Omit<TechQuoteDecisionsInput, 'group'>> = (input) => {
  const { tds } = input;
  const { groups, run, running, error, releaseBlocked, urgentDeferral, dialogProps } = useTechQuoteDecisions({ ...input, group: pilotActionGroups });

  const button = (action: FlowAction, kind: 'primary' | 'secondary' | 'danger') => {
    const blocked = action === 'release' ? releaseBlocked : null;
    const el = (
      <button
        key={action}
        type="button"
        className={`pilot-btn pilot-btn--${kind}`}
        disabled={running !== null || Boolean(blocked)}
        onClick={() => void run(action)}
        data-testid={`techquote-action-${action}`}
        data-kind={kind}
      >
        {running === action ? 'Working…' : ACTION_LABEL[action]}
        {action === 'release' && (
          <span className="text-[11px] font-normal opacity-90">
            (TDS {tds.done} of {tds.total})
          </span>
        )}
      </button>
    );
    // A disabled button shows no tooltip in every browser, so the wrapper carries it.
    return blocked ? (
      <span key={action} title={blocked}>
        {el}
      </span>
    ) : (
      el
    );
  };

  const nothing = !groups.primary && groups.secondary.length === 0 && !groups.reject;
  const releaseOpen = groups.primary === 'release' || groups.secondary.includes('release');

  return (
    <div className="flex flex-col items-end gap-1 max-w-full" data-testid="techquote-decisions">
      {nothing ? (
        <p className="text-[12px]" style={{ color: 'var(--pilot-fg-subtle)' }} data-testid="techquote-no-action">
          No step is open to you on this quotation right now.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2" role="group" aria-label="Quotation actions" data-testid="techquote-action-bar">
          {groups.secondary.map((a) => button(a, 'secondary'))}
          {groups.reject && button('reject', 'danger')}
          {groups.primary && button(groups.primary, 'primary')}
        </div>
      )}
      {releaseOpen && releaseBlocked && (
        <p className="text-[12px] text-right" style={{ color: 'var(--pilot-warning)' }}>
          {releaseBlocked}
        </p>
      )}
      {urgentDeferral && releaseOpen && (
        <p className="text-[12px] text-right max-w-[420px]" style={{ color: 'var(--pilot-fg-subtle)' }} data-testid="techquote-urgent-release-note">
          Urgent is approved: you may release without the technical offer. Every cable must still pass the Costing check, and Costing uploads the technical offer afterwards.
        </p>
      )}
      {error && (
        <p className="text-[12px] text-right" style={{ color: 'var(--pilot-critical)' }} role="alert">
          {error}
        </p>
      )}
      <FlowActionDialog {...dialogProps} />
    </div>
  );
};
