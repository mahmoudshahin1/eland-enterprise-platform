import React from 'react';
import { Check, ChevronDown, ChevronLeft, Clock, MoreHorizontal, Send, ShoppingCart, User, X } from 'lucide-react';
import { ACTION_LABEL, type FlowAction } from '../../services/quotationFlowApiService';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { FlowActionDialog } from './FlowActionDialog';
import { pilotActionGroups } from './techQuotePilotModel';
import { useTechQuoteDecisions, type TechQuoteDecisionsInput } from './useTechQuoteDecisions';

const ICON: Partial<Record<FlowAction, typeof Send>> = { take: Check, resume: Check, release: Send, hold: Clock, send_to_procurement: ShoppingCart, assign: User, delegate: User, return_to_box: ChevronLeft, return_to_sales: ChevronLeft, reject: X };

const UNDER_MORE: FlowAction[] = ['delegate', 'return_to_box', 'return_to_sales', 'reject'];

/**
 * R13-11: the pilot screen's one action bar, top right. It has the same buttons the classic Decisions panel had
 * (Take, Resume, Release, Assign, Delegate, Return to box, Hold, Send to Procurement, Return to Sales, Reject) with the
 * same test ids, but only those the server lists for this user: the next step is the primary button, the others are
 * secondary, a step that is not allowed is not drawn. The server still refuses anything it did not allow.
 */
export const TechQuoteActionBar: React.FC<Omit<TechQuoteDecisionsInput, 'group'>> = (input) => {
  const { tds } = input;
  const { groups, run, running, error, releaseBlocked, dialogProps } = useTechQuoteDecisions({ ...input, group: pilotActionGroups });

  const button = (action: FlowAction, kind: 'primary' | 'secondary' | 'danger', inMenu = false) => {
    const blocked = action === 'release' ? releaseBlocked : null;
    const el = (
      <button
        key={action}
        type="button"
        className={inMenu ? `${ROW_MENU_ITEM}${kind === 'danger' ? ' !text-red-700' : ''}` : kind === 'primary' ? 'eq-btn max-sm:w-full' : 'eq-btn2'}
        role={inMenu ? 'menuitem' : undefined}
        disabled={running !== null || Boolean(blocked)}
        onClick={() => void run(action)}
        data-testid={`techquote-action-${action}`}
        data-kind={kind}
      >
        {ICON[action] && React.createElement(ICON[action]!, { className: 'h-4 w-4', 'aria-hidden': true })}
        {running === action ? 'Working…' : ACTION_LABEL[action]}
        {action === 'release' && (
          <span className="text-[12px] font-normal opacity-90">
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

  // The design's bar: the next step, Hold and Send to Procurement; the rest sit under More (when there are two or more).
  const others: FlowAction[] = [...groups.secondary, ...(groups.reject ? (['reject'] as FlowAction[]) : [])];
  const under = others.filter((a) => UNDER_MORE.includes(a));
  const menu = under.length >= 2 ? under : [];
  const shown = others.filter((a) => !menu.includes(a));
  const kindOf = (a: FlowAction) => (a === 'reject' ? 'danger' : 'secondary');

  const nothing = !groups.primary && groups.secondary.length === 0 && !groups.reject;
  const releaseOpen = groups.primary === 'release' || groups.secondary.includes('release');

  return (
    <div className="flex flex-col items-end gap-1 max-w-full max-sm:w-full max-sm:items-stretch" data-testid="techquote-decisions">
      {nothing ? (
        <p className="text-[12px]" style={{ color: 'var(--pilot-fg-subtle)' }} data-testid="techquote-no-action">
          No step is open to you on this quotation right now.
        </p>
      ) : (
        <div className="flex flex-wrap items-center justify-end gap-2 max-sm:justify-start [&>span]:max-sm:w-full [&>span>button]:max-sm:w-full" role="group" aria-label="Quotation actions" data-testid="techquote-action-bar">
          {groups.primary && button(groups.primary, 'primary')}
          {shown.map((a) => button(a, kindOf(a)))}
          {menu.length > 0 && (
            <RowMenu label="More steps" text={<><MoreHorizontal className="h-4 w-4" aria-hidden /> More <ChevronDown className="h-4 w-4" aria-hidden /></>}>
              {menu.map((a) => button(a, kindOf(a), true))}
            </RowMenu>
          )}
        </div>
      )}
      {releaseOpen && releaseBlocked && (
        <p className="text-[12px] text-right" style={{ color: 'var(--pilot-warning)' }}>
          {releaseBlocked}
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
