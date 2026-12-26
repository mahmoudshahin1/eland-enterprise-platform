import type { CommercialQuotationListDto } from '../../services/commercialInquiryApiService';
import { quotationKpiBucketOf } from '../../domain/customerListKpi';

/**
 * The issued offers that wait for the customer's decision, from the Quotations tab's own list (GET /api/quotations):
 * current, issued, still valid, with a price and not answered yet (a clarification the customer asked for is with Energya). The first to expire comes first; an offer
 * with no validity date comes last.
 */
export function offersWaitingForCustomer(quotations: CommercialQuotationListDto[], now: Date): CommercialQuotationListDto[] {
  const validUntil = (quotation: CommercialQuotationListDto) => {
    const time = quotation.validUntil ? new Date(quotation.validUntil).getTime() : NaN;
    return Number.isNaN(time) ? Infinity : time;
  };
  return quotations
    .filter(
      (quotation) =>
        Boolean(quotation.issuedAt) &&
        !quotation.customerDecision &&
        Number(quotation.sellingPrice) > 0 &&
        String(quotation.inquiry?.status || '').toUpperCase() !== 'DRAFT' &&
        quotationKpiBucketOf(
          {
            status: quotation.status,
            isCurrent: quotation.isCurrent !== false,
            validUntil: quotation.validUntil,
            inquiryStatus: quotation.inquiry?.status,
            inquiryCommercialMetadata: quotation.inquiry?.commercialMetadata,
          },
          now
        ) === 'SUBMITTED'
    )
    .sort((a, b) => {
      const [first, second] = [validUntil(a), validUntil(b)];
      return first === second ? 0 : first - second;
    });
}
