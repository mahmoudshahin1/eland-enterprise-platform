import React from 'react';
import { CircleDollarSign, FileText, FolderOpen, LayoutGrid, User } from 'lucide-react';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { salesStepKey, type SalesStep, type SalesSteps } from '../../domain/salesQuotationPage';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';
import { KeyFacts } from '../ui/KeyFacts';
import { PageHeader } from '../ui/PageHeader';
import { Steps } from '../ui/Steps';
import { PriorityBadge, toStatusTone } from '../quotation-flow/FlowBits';
import { flowRouteSteps } from '../quotation-flow/FlowRoute';
import { salesWhereNow } from '../quotation-flow/SalesPathTable';
import { LateBadge } from '../quotation-flow/LateBadge';
import { TakeOwnershipButton } from '../quotation-flow/TakeOwnershipButton';

/** Opens the same reply window on a refusal or a question instead of an acceptance. */
export const OTHER_REPLY_LABEL = 'Refused or a question';

/**
 * The top of the Sales quotation page: number and version, customer and where it is now, with the one next step as the
 * primary button and the other steps open now beside it; then the path line (who had it, when and for how long) with
 * one sentence on what is needed, and the facts. No step is offered twice on the page.
 */
export const SalesQuotationHeader: React.FC<{
  flow: QuotationFlowDetail;
  steps: SalesSteps;
  /** The customer's own reference, when the quotation has one. */
  customerReference?: string | null;
  /** The offer's total once priced ("12,500.00 USD"), else null. */
  offerTotal?: string | null;
  /** What Sales does now, in one sentence (salesNowSentence). */
  sentence?: string | null;
  /** Records a refusal or a question of the customer; offered beside the customer reply step. */
  onOtherReply?: () => void;
  /** A step is running (the buttons wait). */
  busy: boolean;
  onStep: (step: SalesStep) => void;
  /** Take (B1), shown when the server allows the reader to take this unowned quotation. */
  take?: { token: string; onTaken: () => void; onFailed: (message: string) => void };
}> = ({ flow, steps, customerReference, offerTotal, sentence, onOtherReply, busy, onStep, take }) => {
  const owner = flow.salesOwner?.name ?? flow.salesUserName ?? null;
  const all = [...steps.others, ...(steps.primary ? [steps.primary] : [])];
  // One line per reason (B3 gives the offer step and Create Sales Order the same one).
  const reasons = [...new Set(all.map((s) => ('disabledReason' in s ? s.disabledReason : null)).filter((r): r is string => Boolean(r)))];
  const stage = toStatusTone(flow.toStatus);
  return (
    <header className="space-y-4" data-testid="sales-quotation-header">
      <PageHeader
        className="mb-0"
        align="center"
        title={<span className="break-words">{flow.customerName ?? 'No customer yet'}</span>}
        description={
          <>
            <span className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="font-semibold text-ink">{`Quotation ${flow.inquiryNumber} · V${flow.versionNo}`}</span>
              <span data-testid="sales-quotation-where-now">
                <Badge tone={flow.toStatus === 'RETURNED_TO_SALES' ? 'returned' : stage}>{salesWhereNow(flow)}</Badge>
                <LateBadge late={flow.late} lateDepartment={flow.lateDepartment} />
              </span>
              {flow.priority === 'URGENT' && <PriorityBadge priority={flow.priority} />}
              {!flow.isCurrent && <Badge tone="warning">Older version · read-only</Badge>}
            </span>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2" data-testid="sales-quotation-steps">
            {flow.canTakeSalesOwnership && take && (
              <TakeOwnershipButton
                token={take.token}
                inquiryId={flow.inquiryId}
                label={`${flow.inquiryNumber} V${flow.versionNo}`}
                onTaken={take.onTaken}
                onFailed={take.onFailed}
              />
            )}
            {/* The main step first, the others after it, as the final design orders every row of buttons. */}
            {steps.primary && <StepButton step={steps.primary} primary busy={busy} onStep={onStep} />}
            {steps.others.map((step) => (
              <StepButton key={salesStepKey(step)} step={step} primary={false} busy={busy} onStep={onStep} />
            ))}
            {onOtherReply && [...steps.others, steps.primary].some((s) => s?.kind === 'customer_reply') && (
              <button type="button" className="eq-btn2" disabled={busy} onClick={onOtherReply} data-testid="sales-step-customer_reply_other">
                {OTHER_REPLY_LABEL}
              </button>
            )}
          </div>
        }
      />
      <Card>
        {/* The path line: where the quotation is now and how long each department had it. */}
        <Steps items={flowRouteSteps(flow)} label="Where the quotation is" testId="techquote-stage-strip" />
        <div className="mt-3 space-y-1.5 text-[14px] text-ink empty:hidden">
          {sentence && <p data-testid="sales-now-sentence">{sentence}</p>}
          {flow.isCurrent && flow.stage === 'SALES' && flow.sendToTechnicalOfficeBlockedReason && (
            <p role="note" data-testid="sales-path-send-owner-only">
              {flow.sendToTechnicalOfficeBlockedReason}
            </p>
          )}
          {steps.offerNote && (
            <p role="note" data-testid="sales-offer-note">
              {steps.offerNote}
            </p>
          )}
          {reasons.map((r) => (
            <p key={r} className="text-[13px] text-muted" role="note">
              {r}
            </p>
          ))}
        </div>
      </Card>
        <KeyFacts
          cards
          label="Quotation facts"
          facts={[
            { label: 'Project', icon: FolderOpen, value: flow.projectName ?? '—' },
            { label: 'Owner', icon: User, value: owner ?? 'Nobody yet', testId: 'sales-quotation-owner' },
            { label: 'Region', icon: LayoutGrid, value: flow.marketRegionLabel ?? 'Not set', tone: flow.marketRegionLabel ? 'normal' : 'attention' },
            ...(customerReference ? [{ label: 'Customer ref', icon: FileText, value: customerReference }] : []),
            ...(offerTotal ? [{ label: 'Offer total', icon: CircleDollarSign, value: offerTotal, testId: 'sales-quotation-offer-total' }] : []),
          ]}
        />
    </header>
  );
};

const StepButton: React.FC<{ step: SalesStep; primary: boolean; busy: boolean; onStep: (step: SalesStep) => void }> = ({ step, primary, busy, onStep }) => {
  const blocked = 'disabledReason' in step ? step.disabledReason : null;
  return (
    <button
      type="button"
      className={primary ? 'eq-btn' : 'eq-btn2'}
      disabled={busy || Boolean(blocked)}
      title={blocked ?? undefined}
      data-testid={primary ? 'sales-next-step' : `sales-step-${salesStepKey(step)}`}
      onClick={() => onStep(step)}
    >
      {step.label}
    </button>
  );
};
