import React from 'react';
import type { QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { salesStepKey, type SalesStep, type SalesSteps } from '../../domain/salesQuotationPage';
import { KeyFacts } from '../ui/KeyFacts';
import { PriorityBadge, StatusText, toStatusTone } from '../quotation-flow/FlowBits';
import { salesWhereNow } from '../quotation-flow/SalesPathTable';
import { LateBadge } from '../quotation-flow/LateBadge';
import { TechQuoteStageStrip } from '../quotation-flow/TechQuotePanels';
import { TakeOwnershipButton } from '../quotation-flow/TakeOwnershipButton';

/**
 * The Sales quotation page's header: number and version, customer, project, owner, region and where it is now,
 * with the one next step as the primary button and the other steps open now beside it. No step is offered twice
 * on the page.
 */
export const SalesQuotationHeader: React.FC<{
  flow: QuotationFlowDetail;
  steps: SalesSteps;
  /** The customer's own reference, when the quotation has one. */
  customerReference?: string | null;
  /** The offer's total once priced ("12,500.00 USD"), else null. */
  offerTotal?: string | null;
  /** A step is running (the buttons wait). */
  busy: boolean;
  onStep: (step: SalesStep) => void;
  /** Take (B1), shown when the server allows the reader to take this unowned quotation. */
  take?: { token: string; onTaken: () => void; onFailed: (message: string) => void };
}> = ({ flow, steps, customerReference, offerTotal, busy, onStep, take }) => {
  const owner = flow.salesOwner?.name ?? flow.salesUserName ?? null;
  const all = [...steps.others, ...(steps.primary ? [steps.primary] : [])];
  // One line per reason (B3 gives the offer step and Create Sales Order the same one).
  const reasons = [...new Set(all.map((s) => ('disabledReason' in s ? s.disabledReason : null)).filter((r): r is string => Boolean(r)))];
  return (
    <header className="eq-panel eq-panel-pad eq-panel-in space-y-3" data-testid="sales-quotation-header">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-black tracking-tight text-brand-800 sm:text-2xl">
            Quotation {flow.inquiryNumber} · V{flow.versionNo}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[13px]">
            <span data-testid="sales-quotation-where-now">
              <StatusText label={salesWhereNow(flow)} tone={toStatusTone(flow.toStatus)} />
              <LateBadge late={flow.late} lateDepartment={flow.lateDepartment} />
            </span>
            {flow.priority === 'URGENT' && <PriorityBadge priority={flow.priority} />}
            {!flow.isCurrent && <span className="font-semibold text-amber-700">Older version · read-only</span>}
          </div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2" data-testid="sales-quotation-steps">
          {flow.canTakeSalesOwnership && take && (
            <TakeOwnershipButton
              token={take.token}
              inquiryId={flow.inquiryId}
              label={`${flow.inquiryNumber} V${flow.versionNo}`}
              onTaken={take.onTaken}
              onFailed={take.onFailed}
            />
          )}
          {steps.others.map((step) => (
            <StepButton key={salesStepKey(step)} step={step} primary={false} busy={busy} onStep={onStep} />
          ))}
          {steps.primary && <StepButton step={steps.primary} primary busy={busy} onStep={onStep} />}
        </div>
      </div>
      {/* The path line: where the quotation is now, moving with it (the same line the Technical Office page has). */}
      <TechQuoteStageStrip stage={flow.stage} toStatus={flow.toStatus} />
      <KeyFacts
        label="Quotation facts"
        facts={[
          { label: 'Customer', value: flow.customerName ?? '—' },
          { label: 'Project', value: flow.projectName ?? '—' },
          { label: 'Owner', value: owner ?? 'Nobody yet', testId: 'sales-quotation-owner' },
          { label: 'Region', value: flow.marketRegionLabel ?? 'Not set', tone: flow.marketRegionLabel ? 'normal' : 'attention' },
          ...(customerReference ? [{ label: 'Customer ref', value: customerReference }] : []),
          ...(offerTotal ? [{ label: 'Offer total', value: offerTotal, testId: 'sales-quotation-offer-total' }] : []),
        ]}
      />
      {flow.isCurrent && flow.stage === 'SALES' && flow.sendToTechnicalOfficeBlockedReason && (
        <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-1.5 text-[13px] text-[#002f60]" role="note" data-testid="sales-path-send-owner-only">
          {flow.sendToTechnicalOfficeBlockedReason}
        </p>
      )}
      {steps.offerNote && (
        <p className="border border-[#ccdcec] bg-[#f4f8fc] px-3 py-1.5 text-[13px] text-[#002f60]" role="note" data-testid="sales-offer-note">
          {steps.offerNote}
        </p>
      )}
      {reasons.map((r) => (
        <p key={r} className="text-[12px] text-slate-600" role="note">
          {r}
        </p>
      ))}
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
