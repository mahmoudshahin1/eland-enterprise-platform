import React from 'react';
import { useNavigate } from 'react-router-dom';
import { CUSTOMER_HOME_PATH, CUSTOMER_INQUIRIES_PATH } from '../../app/shellRoutes';
import { Badge, PageHeader, VersionLabel } from '../ui';
import { customerFacingInquiryStatusLabel, customerFacingInquiryStatusTone } from './customerInquiryListPresentation';
import {
  calculateInquiryPhaseProgress,
  customerBannerIdentity,
  resolveInquiryLifecycleSteps,
} from './customerInquiryDetailPresentation';
import { InquiryLifecycleStepper } from './InquiryLifecycleStepper';
import { CustomerRequestStageTrack } from './CustomerRequestStageTrack';
import { canCalculateInquiry } from '../../domain/inquiryProcessCommands';
import type { LoadCustomerRequestStage } from './useCustomerRequestStage';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

// Item 10.6: the screen's other pieces live in their own files; these re-exports keep the old imports working.
export { CustomerInquiryPrimaryActions } from './CustomerInquiryPrimaryActions';
export { CustomerInquiryFooterKpis } from './CustomerInquiryFooterKpis';

/** The total shown beside the journey once the inquiry has a price. */
export interface CustomerInquiryTotalContractValue {
  /** Formatted amount with its currency, e.g. "1,041,953.82 USD". */
  amount: string;
  /** One short line under the amount, e.g. what it includes. */
  caption?: string;
}

/** The inquiry's four phases (Draft, Submitted, Approved, Order) on the shared Steps, with how many are behind it. */
export function CustomerInquiryJourneySummary({ inquiry }: { inquiry: CommercialInquiryDto }) {
  const lifecycleSteps = resolveInquiryLifecycleSteps(inquiry);
  // rc7: progress follows the four phases (Draft, Submitted, Approved, Order) — 100% when the order exists.
  const progress = calculateInquiryPhaseProgress(lifecycleSteps, lifecycleSteps[3]?.state === 'current');
  return (
    <section aria-label="Inquiry phases" data-testid="inquiry-journey-summary" className="eq-panel eq-panel-pad flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="inquiry-journey-progress">
        <h2 className="eq-h2">Inquiry progress</h2>
        <div className="flex items-center gap-2">
          <div
            className="h-2 w-24 overflow-hidden rounded-full bg-brand-50"
            role="progressbar"
            aria-label="Inquiry progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentage}
          >
            <div className="h-full rounded-full bg-success-500" style={{ width: `${progress.percentage}%` }} />
          </div>
          <span className="whitespace-nowrap text-[13px] tabular-nums text-muted">{progress.label}</span>
        </div>
      </div>
      <InquiryLifecycleStepper steps={lifecycleSteps} />
    </section>
  );
}

/** What the inquiry is worth, once it has a price: a quiet figure at the end of the title line. */
function TotalContractValue({ value }: { value: CustomerInquiryTotalContractValue }) {
  return (
    <div data-testid="total-contract-value" className="min-w-0 sm:text-end">
      <p className="text-[13px] font-semibold text-muted">Total contract value</p>
      <p className="break-words text-[24px] font-semibold tabular-nums leading-tight text-ink">{value.amount}</p>
      {value.caption && <p className="text-[13px] text-muted">{value.caption}</p>}
    </div>
  );
}

/**
 * The customer inquiry screen's header (item 10.1): the shared PageHeader with the breadcrumb, the inquiry title, the
 * shared VersionLabel, the status and, once priced, the Total Contract Value. The ActionBar (passed as `actions`)
 * follows, then the two progress lines. They stay two: the phases also tell a draft, an approval and an order, and the
 * request's stage (from the server) can go back to a department after an offer was sent, so neither says the other's state.
 */
export function CustomerInquiryDetailHero({
  inquiry,
  actions,
  totalContractValue,
  headerForm,
  loadCustomerStage,
}: {
  inquiry: CommercialInquiryDto;
  actions?: React.ReactNode;
  totalContractValue?: CustomerInquiryTotalContractValue | null;
  headerForm?: any;
  /** Reads the request's stage again after an action whose answer carries none. */
  loadCustomerStage?: LoadCustomerRequestStage;
}) {
  const navigate = useNavigate();
  const identity = customerBannerIdentity(inquiry);
  void headerForm;

  return (
    <section aria-label="Inquiry Header Hero" className="space-y-3">
      <PageHeader
        className="mb-0"
        align="center"
        breadcrumbs={[
          { label: 'Home', onClick: () => navigate(CUSTOMER_HOME_PATH) },
          { label: 'My Inquiries', onClick: () => navigate(CUSTOMER_INQUIRIES_PATH) },
          { label: identity.breadcrumbLeaf },
        ]}
        title={identity.title}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <VersionLabel className="!font-sans" version={inquiry} />
            <Badge tone={customerFacingInquiryStatusTone(inquiry.status, inquiry.commercialMetadata)}>{customerFacingInquiryStatusLabel(inquiry.status, inquiry.commercialMetadata)}</Badge>
            {identity.secondaryRef && <span className="min-w-0 break-words text-[14px]">{identity.secondaryRef}</span>}
          </span>
        }
        actions={totalContractValue ? <TotalContractValue value={totalContractValue} /> : undefined}
      />
      {actions}
      <CustomerInquiryJourneySummary inquiry={inquiry} />
      {/* A VIP inquiry has no request tracker: a request's status stands on the custom cable request itself. */}
      {!canCalculateInquiry(inquiry) && (
        <CustomerRequestStageTrack inquiryId={inquiry.id} stage={inquiry.customerStage} refreshKey={inquiry} loadStage={loadCustomerStage} />
      )}
    </section>
  );
}
