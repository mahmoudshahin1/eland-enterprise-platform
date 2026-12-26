import React from 'react';
import { QuotationSectionV2 } from '../cable-configurator/v2/components/QuotationSectionV2';
import type { V2QuotationOffer } from '../cable-configurator/v2/components/useV2QuotationOffer';
import { StaffApprovePricingControl } from './StaffApprovePricingControl';
import { salesPricingApprovalApplies } from '../../domain/salesPricingApproval';

/**
 * Staff-only V2 quotation actions on CommercialInquiryDetail.
 * - Sales (salesQuotations): full QuotationSectionV2 (Price / Approve / Issue).
 * - Costing (costingPricing without salesQuotations), on VIP and a customer's own inquiry: Approve Pricing only — never mounts
 *   QuotationSectionV2 (its GET /api/v2/inquiries/:id/quotation returns 401 for COSTING_MANAGER).
 */
export function StaffV2QuotationPanel(props: {
  inquiryId: string;
  jwtToken: string | null;
  isCustomer: boolean;
  isV2Inquiry: boolean;
  canManageV2Quotation: boolean;
  canApprovePricing: boolean;
  quotationId: string | null | undefined;
  commercialPricingStatus: string | null | undefined;
  /** Visible before Issue when the customer overrode Cu/Al vs LME (UX-1a2). */
  showCustomerMetalOverrideMarker?: boolean;
  /** The version's commercialMetadata: on the Technical Office path the offer waits for Costing done. */
  commercialMetadata?: unknown;
  onPricingApproved?: () => void | Promise<void>;
  /** The Sales quotation page holds the offer (its header carries the next step); left out, the panel holds its own. */
  offer?: V2QuotationOffer;
}) {
  const {
    inquiryId,
    jwtToken,
    isCustomer,
    isV2Inquiry,
    canManageV2Quotation,
    canApprovePricing,
    quotationId,
    commercialPricingStatus,
    showCustomerMetalOverrideMarker = false,
    commercialMetadata,
    onPricingApproved,
    offer,
  } = props;

  if (isCustomer || !isV2Inquiry) return null;
  // A Sales quotation is approved in its offer above, by whom the server allows. The older button is for the others.
  const approvedInOffer = salesPricingApprovalApplies({ id: inquiryId, commercialMetadata });

  return (
    <div className="space-y-3">
      {canManageV2Quotation ? (
        // The Sales quotation page passes its offer and draws the cards itself: no box or title around them there.
        <div className={offer ? 'space-y-3' : 'eq-panel eq-panel-pad space-y-3'}>
          {offer ? null : <h3 className="eq-h2">Offer actions</h3>}
          {showCustomerMetalOverrideMarker ? (
            <p data-testid="customer-metal-price-override-marker" className="rounded-panel bg-near-tint px-3.5 py-2.5 text-[14px] font-semibold text-near">
              Customer metal price override
            </p>
          ) : null}
          <QuotationSectionV2
            inquiryId={inquiryId}
            onChanged={onPricingApproved}
            commercialMetadata={commercialMetadata}
            offer={offer}
            hideNextStep={Boolean(offer)}
          />
        </div>
      ) : null}
      {canApprovePricing && !approvedInOffer ? (
        <StaffApprovePricingControl
          jwtToken={jwtToken}
          quotationId={quotationId}
          commercialPricingStatus={commercialPricingStatus}
          onApproved={onPricingApproved}
        />
      ) : null}
    </div>
  );
}
