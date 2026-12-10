import { isInquiryOrdered } from './inquiryOrderState';

/**
 * Rules for the Sales "Create Sales Order" action.
 * The customer's approval accepts the quotation and prepares a draft order; Sales then creates (confirms) the
 * Sales Order, which releases the inquiry to production and tells the customer.
 */

export type SalesOrderBlockReason =
  | 'NO_QUOTATION'
  | 'NOT_ACCEPTED_BY_CUSTOMER'
  | 'WRONG_FULFILLMENT_PATH'
  | 'ALREADY_ORDERED';

export type SalesOrderReadiness = { ready: true } | { ready: false; reason: SalesOrderBlockReason; message: string };

export interface SalesOrderReadinessInput {
  quotationStatus: string | null | undefined;
  /** Portal lifecycle of the inquiry version (OPEN, NOT_SUBMITTED, CANCELED, ACCEPTED). */
  portalLifecycle: string;
  fulfillmentType: string | null | undefined;
  inquiryMetadata: unknown;
}

const MESSAGES: Record<SalesOrderBlockReason, string> = {
  NO_QUOTATION: 'This inquiry has no quotation yet.',
  NOT_ACCEPTED_BY_CUSTOMER: 'The customer has not approved this quotation yet.',
  WRONG_FULFILLMENT_PATH: 'This quotation was approved as a Sales Agreement, which is created from the agreement itself.',
  ALREADY_ORDERED: 'A Sales Order already exists for this inquiry version.',
};

export function salesOrderReadiness(input: SalesOrderReadinessInput): SalesOrderReadiness {
  const block = (reason: SalesOrderBlockReason): SalesOrderReadiness => ({ ready: false, reason, message: MESSAGES[reason] });
  if (!input.quotationStatus) return block('NO_QUOTATION');
  if (isInquiryOrdered(input.inquiryMetadata)) return block('ALREADY_ORDERED');
  if (input.portalLifecycle !== 'ACCEPTED' || String(input.quotationStatus).toUpperCase() !== 'ACCEPTED') {
    return block('NOT_ACCEPTED_BY_CUSTOMER');
  }
  if ((input.fulfillmentType || 'DIRECT_ORDER') !== 'DIRECT_ORDER') return block('WRONG_FULFILLMENT_PATH');
  return { ready: true };
}

export const CREATE_SALES_ORDER_LABEL = 'Create Sales Order';

/** Metadata written on the inquiry when the Sales Order is created: it is what the customer view reads as "Order". */
export function salesOrderReleaseMetadata(input: { salesOrderId: string; salesOrderNumber: string; releasedAt: string; releasedBy: string }) {
  return {
    releasedSalesOrderId: input.salesOrderId,
    salesOrderNumber: input.salesOrderNumber,
    commercialApprovalStatus: 'APPROVED',
    productionStatus: 'RELEASED_TO_PRODUCTION',
    releasedToProductionAt: input.releasedAt,
    salesOrderCreatedBy: input.releasedBy,
  };
}
