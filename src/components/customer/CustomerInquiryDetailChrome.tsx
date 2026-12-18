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
import type { LoadCustomerRequestStage } from './useCustomerRequestStage';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

// Item 10.6: the screen's other pieces live in their own files; these re-exports keep the old imports working.
export { CustomerInquiryPrimaryActions } from './CustomerInquiryPrimaryActions';
export { CustomerInquirySummaryRail, CustomerInquiryAssistanceRail } from './CustomerInquiryRails';
export { CustomerInquiryFooterKpis } from './CustomerInquiryFooterKpis';

/** The total shown beside the journey once the inquiry has a price. */
export interface CustomerInquiryTotalContractValue {
  /** Formatted amount with its currency, e.g. "1,041,953.82 USD". */
  amount: string;
  /** One short line under the amount, e.g. what it includes. */
  caption?: string;
}

/**
 * The journey panel on the right of the inquiry header: the four phases with a slim progress bar, and,
 * once the inquiry is priced, the Total Contract Value beside them in the same navy panel.
 */
export function CustomerInquiryJourneySummary({
  inquiry,
  totalContractValue,
}: {
  inquiry: CommercialInquiryDto;
  totalContractValue?: CustomerInquiryTotalContractValue | null;
}) {
  const lifecycleSteps = resolveInquiryLifecycleSteps(inquiry);
  // rc7: progress follows the four phases (Draft, Submitted, Approved, Order) — 100% when the order exists.
  const progress = calculateInquiryPhaseProgress(lifecycleSteps, lifecycleSteps[3]?.state === 'current');
  return (
    <div
      data-testid="inquiry-journey-summary"
      className="flex w-full flex-col items-stretch border border-[#3373b5] bg-[#003d7c] text-white sm:w-auto sm:flex-row"
    >
      <div className="flex flex-col justify-center gap-2 px-4 py-3">
        <InquiryLifecycleStepper steps={lifecycleSteps} />
        <div className="flex items-center gap-2" data-testid="inquiry-journey-progress">
          <div
            className="h-1 flex-1 bg-white/20"
            role="progressbar"
            aria-label="Inquiry progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percentage}
          >
            <div className="h-1 bg-white transition-all duration-700 ease-out" style={{ width: `${progress.percentage}%` }} />
          </div>
          <span className="whitespace-nowrap text-[11px] font-medium tabular-nums text-white/75">{progress.label}</span>
        </div>
      </div>
      {totalContractValue && (
        <div
          data-testid="total-contract-value"
          className="flex flex-col justify-center border-t border-white/15 px-5 py-3 sm:min-w-[240px] sm:border-l sm:border-t-0"
        >
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-white/70">Total contract value</p>
          <p className="mt-0.5 whitespace-nowrap text-xl font-black tabular-nums tracking-tight sm:text-2xl">
            {totalContractValue.amount}
          </p>
          {totalContractValue.caption && <p className="mt-0.5 text-[11px] text-white/65">{totalContractValue.caption}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * The customer inquiry screen's header (item 10.1): the shared PageHeader with the breadcrumb, the
 * inquiry title, the shared VersionLabel and the status, lined up on the centre with the journey panel
 * (phases, progress and, once priced, the Total Contract Value) on its right. The ActionBar (passed as
 * `actions`) follows the header.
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
            <VersionLabel version={inquiry} />
            <Badge tone={customerFacingInquiryStatusTone(inquiry.status, inquiry.commercialMetadata)}>{customerFacingInquiryStatusLabel(inquiry.status, inquiry.commercialMetadata)}</Badge>
            {identity.secondaryRef && (
              <span className="font-mono text-xs tabular-nums text-slate-500">{identity.secondaryRef}</span>
            )}
          </span>
        }
        actions={<CustomerInquiryJourneySummary inquiry={inquiry} totalContractValue={totalContractValue} />}
      />
      {actions}
      <CustomerRequestStageTrack inquiryId={inquiry.id} stage={inquiry.customerStage} refreshKey={inquiry} loadStage={loadCustomerStage} />
    </section>
  );
}
