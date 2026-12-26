import type { V2QuotationDto } from './v2QuotationApiService';

export function mapInquiryStatusLabel(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Draft';
    case 'SUBMITTED':
      return 'Submitted';
    case 'ENGINEERING_REVIEW':
      return 'Engineering Review';
    case 'ENGINEERING_BLOCKED':
      return 'Engineering Blocked';
    case 'READY_FOR_COMMERCIAL':
      return 'Ready for Commercial';
    case 'QUOTED':
      return 'Quotation Issued';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status.replace(/_/g, ' ');
  }
}

export function sanitizeCustomerQuotation(quotation: V2QuotationDto): V2QuotationDto {
  return {
    ...quotation,
    commercialPricingStatus: quotation.issuedAt ? quotation.commercialOfferStatus || 'ISSUED' : quotation.commercialPricingStatus,
    lines: quotation.lines.map((line) => ({
      id: line.id,
      lineNumber: line.lineNumber,
      itemDescription: line.itemDescription,
      plannedLengthM: line.plannedLengthM,
      sellingPrice: line.sellingPrice,
      v2DrumPlanId: undefined,
      costingCalculationId: undefined,
    })),
  };
}
