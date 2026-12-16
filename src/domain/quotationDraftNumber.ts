/**
 * VIP draft commercial offer: no quotation number until Sales issues the offer (owner decision, 16 Dec).
 *
 * - Calculate creates the draft quotation under a placeholder number (DRAFT-<inquiry id>), so no real
 *   QUO_COMMERCIAL number is used while the customer is still editing.
 * - "Approve & Send to Sales" reserves the real number on that draft (or continues the earlier version's number).
 * - The customer sees the number only once Sales issues the offer (issuedAt set). Before that every customer
 *   surface reads "Draft"; internal screens may show the reserved number, marked as not issued.
 * - The placeholder itself is never shown to anyone.
 */

export const DRAFT_QUOTATION_NUMBER_PREFIX = 'DRAFT-';
/** What a customer reads in place of the quotation number before issue. */
export const DRAFT_OFFER_NUMBER_LABEL = 'Draft';
/** The marking on a pre-issue offer document. */
export const DRAFT_OFFER_NOT_ISSUED_LABEL = 'DRAFT — not yet issued';

export interface OfferNumberCarrier {
  quotationNumber?: string | null;
  issuedAt?: Date | string | null;
}

/** The placeholder a VIP draft quotation carries until its real number is reserved. Unique per inquiry row. */
export function draftQuotationPlaceholderNumber(inquiryId: string): string {
  const id = String(inquiryId || '').trim();
  if (!id) throw new Error('An inquiry id is required for a draft quotation number.');
  return `${DRAFT_QUOTATION_NUMBER_PREFIX}${id}`;
}

export function isDraftQuotationPlaceholder(quotationNumber: string | null | undefined): boolean {
  return String(quotationNumber || '').trim().toUpperCase().startsWith(DRAFT_QUOTATION_NUMBER_PREFIX);
}

export function isOfferIssued(quotation: OfferNumberCarrier | null | undefined): boolean {
  const issuedAt = quotation?.issuedAt;
  return issuedAt != null && String(issuedAt) !== '';
}

/**
 * A real number that is set on the quotation, issued or not: never the placeholder, and never the
 * "Draft" label a customer projection puts in its place.
 */
export function realQuotationNumber(quotation: OfferNumberCarrier | null | undefined): string | null {
  const value = String(quotation?.quotationNumber || '').trim();
  if (!value || isDraftQuotationPlaceholder(value)) return null;
  if (value.toLowerCase() === DRAFT_OFFER_NUMBER_LABEL.toLowerCase()) return null;
  return value;
}

/** The number the customer may read: the real number once the offer is issued, otherwise null. */
export function issuedOfferNumber(quotation: OfferNumberCarrier | null | undefined): string | null {
  return isOfferIssued(quotation) ? realQuotationNumber(quotation) : null;
}

/** Customer-facing label: the issued number, otherwise "Draft". */
export function customerOfferNumberLabel(quotation: OfferNumberCarrier | null | undefined): string {
  return issuedOfferNumber(quotation) ?? DRAFT_OFFER_NUMBER_LABEL;
}

/** Customer-facing "number · version": "QUO26-00004 · V2" once issued, "Draft" before. */
export function customerOfferReference(
  quotation: (OfferNumberCarrier & { versionNo?: number | null }) | null | undefined
): string {
  const issued = issuedOfferNumber(quotation);
  if (!issued) return DRAFT_OFFER_NUMBER_LABEL;
  return quotation?.versionNo ? `${issued} · V${quotation.versionNo}` : issued;
}

/**
 * Internal label: the issued number; a reserved number marked "reserved, not issued"; "Draft" while
 * the quotation still has no number.
 */
export function internalOfferNumberLabel(quotation: OfferNumberCarrier | null | undefined): string {
  const real = realQuotationNumber(quotation);
  if (!real) return DRAFT_OFFER_NUMBER_LABEL;
  return isOfferIssued(quotation) ? real : `${real} (reserved, not issued)`;
}

/** Internal "number Vn" reference: "QUO26-00004 V2", "QUO26-00004 V2 (reserved, not issued)" or "Draft V2". */
export function internalOfferReference(
  quotation: (OfferNumberCarrier & { versionNo?: number | null }) | null | undefined
): string {
  const version = Number(quotation?.versionNo);
  const suffix = Number.isFinite(version) && version > 0 ? ` V${Math.trunc(version)}` : '';
  const real = realQuotationNumber(quotation);
  if (!real) return `${DRAFT_OFFER_NUMBER_LABEL}${suffix}`;
  return `${real}${suffix}${isOfferIssued(quotation) ? '' : ' (reserved, not issued)'}`;
}

/** File name stem of an offer document: the issued number, otherwise DRAFT-<inquiry ref>. */
export function offerFileStem(quotation: OfferNumberCarrier | null | undefined, inquiryRef?: string | null): string {
  const issued = issuedOfferNumber(quotation);
  if (issued) return issued;
  const ref = String(inquiryRef || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-');
  return `DRAFT-${ref || 'commercial-offer'}`;
}
