/**
 * What an ordinary customer's request needs before it goes on (owner decision, 26 Dec), one rule for the server and the screens (pure).
 *
 * Sales sends the Technical Office the customer's request: a file, or the pasted text, which is saved as a file. A cable line does
 * not stand in for it. The customer sends Sales a file alone, or the cable lines they entered.
 * The VIP customer (VIP_FAST_TRACK) is not touched: it still needs its cable lines and Calculate.
 */
import { getInquiryProcessCode } from './inquiryProcessCommands';
import { portalInquiryEditable } from './inquiryPortalLifecycle';
import { readFlowLockMeta } from './quotationFlow';
import { isSalesQuotationRecord } from './salesQuotationNumber';

/** Files the Technical Office and Costing add are their work, not the customer's request. */
export const DEPARTMENTS_THAT_ADD_NO_REQUEST = ['TECHNICAL_OFFICE', 'COSTING'] as const;

export function isCustomerRequestFile(file: { uploadedByDepartment?: string | null }): boolean {
  return !(DEPARTMENTS_THAT_ADD_NO_REQUEST as readonly string[]).includes(String(file.uploadedByDepartment ?? ''));
}

export const ATTACH_REQUEST_BEFORE_SENDING =
  "Attach the customer's request (a file or the pasted text) before sending to the Technical Office.";

export const CUSTOMER_REQUEST_IS_EMPTY = 'Your request is empty. Attach a file with what you need, or add at least one cable, then send it to Sales.';

/** Why the customer cannot send this request to Sales yet, or null. */
export function customerRequestMissing(request: { lineCount: number; requestFileCount: number }): string | null {
  return request.lineCount > 0 || request.requestFileCount > 0 ? null : CUSTOMER_REQUEST_IS_EMPTY;
}

/** The customer may send this version of their own ordinary request to Sales (the VIP customer sends after Calculate instead). */
export function customerMaySendRequest(inquiry: { status?: string | null; isCurrent?: boolean | null; commercialMetadata?: unknown }): boolean {
  return (
    getInquiryProcessCode(inquiry) !== 'VIP_FAST_TRACK' &&
    !isSalesQuotationRecord(inquiry.commercialMetadata) &&
    inquiry.isCurrent !== false &&
    String(inquiry.status || '').toUpperCase() === 'DRAFT' &&
    portalInquiryEditable(inquiry)
  );
}

/**
 * An ordinary customer's own request on the way to the Technical Office: not a quotation Sales made, and not a VIP inquiry. It
 * carries the path's lock from the moment the customer sent it, so Sales works on it on the same page as its own quotations.
 */
export function isCustomerRequestOnPath(inquiry: { id?: string | null; commercialMetadata?: unknown }): boolean {
  return (
    getInquiryProcessCode(inquiry) !== 'VIP_FAST_TRACK' &&
    !isSalesQuotationRecord(inquiry.commercialMetadata) &&
    readFlowLockMeta(inquiry.commercialMetadata, inquiry.id) !== null
  );
}

/**
 * An ordinary quotation: made by Sales, or a customer's own request on the Technical Office path. Both keep the same rules on what a
 * Sales representative reads of the cost and on the totals (the offer's prices and the freight Costing entered, no estimate).
 */
export function isOrdinaryQuotation(inquiry: { id?: string | null; commercialMetadata?: unknown } | null | undefined): boolean {
  return Boolean(inquiry && (isSalesQuotationRecord(inquiry.commercialMetadata) || isCustomerRequestOnPath(inquiry)));
}

/** The customer sent this version of their own request (the lines on it are theirs, not typed by Sales). */
function sentByCustomer(commercialMetadata: unknown): boolean {
  const meta = commercialMetadata && typeof commercialMetadata === 'object' ? (commercialMetadata as Record<string, unknown>) : {};
  return meta.submittedToSales === true && !isSalesQuotationRecord(meta);
}

/** Why Sales cannot send this version to the Technical Office yet, or null. A customer who sent cable lines alone sent their request. */
export function requestMissingForTechnicalOffice(input: { commercialMetadata: unknown; lineCount: number; requestFileCount: number }): string | null {
  if (input.requestFileCount > 0) return null;
  return sentByCustomer(input.commercialMetadata) && input.lineCount > 0 ? null : ATTACH_REQUEST_BEFORE_SENDING;
}
