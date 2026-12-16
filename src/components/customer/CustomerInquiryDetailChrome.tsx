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
import { InquiryCompletenessGauge } from './InquiryCompletenessGauge';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';

// Item 10.6: the screen's other pieces live in their own files; these re-exports keep the old imports working.
export { CustomerInquiryPrimaryActions } from './CustomerInquiryPrimaryActions';
export { CustomerInquirySummaryRail, CustomerInquiryAssistanceRail } from './CustomerInquiryRails';
export { CustomerInquiryFooterKpis } from './CustomerInquiryFooterKpis';

/**
 * The customer inquiry screen's header (item 10.1): the shared PageHeader with the breadcrumb, the
 * inquiry title, the shared VersionLabel and the status; the journey stepper and progress sit on its
 * right. The ActionBar (passed as `actions`) follows the header.
 */
export function CustomerInquiryDetailHero({
  inquiry,
  actions,
  totalContractValueSlot,
  headerForm,
}: {
  inquiry: CommercialInquiryDto;
  actions?: React.ReactNode;
  totalContractValueSlot?: React.ReactNode;
  totalContractValuePlacement?: 'titleAccessory' | 'actions';
  headerForm?: any;
}) {
  const navigate = useNavigate();
  const lifecycleSteps = resolveInquiryLifecycleSteps(inquiry);
  const identity = customerBannerIdentity(inquiry);
  // rc7: progress follows the four phases (Draft, Submitted, Approved, Order) — 100% when the order exists.
  const completeness = calculateInquiryPhaseProgress(lifecycleSteps, lifecycleSteps[3]?.state === 'current');
  void headerForm;

  return (
    <section aria-label="Inquiry Header Hero" className="space-y-3">
      <PageHeader
        className="mb-0"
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
        actions={
          /* Stepper + completeness gauge (+ optional Total Contract Value below) */
          <div className="flex flex-col gap-2.5 bg-[#003d7c] px-4 py-3 border border-[#3373b5] min-w-[320px] sm:min-w-[400px]">
            <div className="flex items-center justify-between gap-4 sm:gap-6">
              <InquiryLifecycleStepper steps={lifecycleSteps} />
              <div className="h-10 w-px bg-white/20 hidden sm:block" aria-hidden="true" />
              <InquiryCompletenessGauge completeness={completeness} />
            </div>
            {totalContractValueSlot && <div className="border-t border-white/15 pt-2.5">{totalContractValueSlot}</div>}
          </div>
        }
      />
      {actions}
    </section>
  );
}
