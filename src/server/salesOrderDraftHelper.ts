/**
 * Shared DRAFT sales-order helper used by VIP portal accept and Standard V2 customer ACCEPT.
 * Re-exports the portal creator so both paths stay on one implementation.
 */
export {
  createPortalSalesOrder,
  confirmDraftSalesOrder,
  draftOrderIdempotencyKey,
  salesOrderLineData,
} from './inquiryPortalLifecycleRepository';
