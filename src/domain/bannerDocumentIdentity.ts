import type { InquiryKpiBucket } from './customerListKpi';
import { DRAFT_OFFER_NUMBER_LABEL, isDraftQuotationPlaceholder } from './quotationDraftNumber';

/**
 * Which commercial document the detail banner presents for the inquiry version that is open, so the title,
 * the document number, the breadcrumb and the reference line follow the lifecycle:
 *   Draft / Submitted  -> Inquiry / INQ-...
 *   Approved           -> Quotation / QUO...   (Inquiry Ref)
 *   Order              -> Sales Order / SO...  (Quotation Ref, Inquiry Ref)
 * A canceled or superseded version shows the highest document that was issued for that version itself.
 */

export interface BannerQuotationRef {
  quotationNumber: string;
  versionNo: number | null | undefined;
  status: string;
  issuedAt?: string | null;
  createdAt?: string | null;
}

export interface BannerIdentityInput {
  inquiryNumber: string;
  versionNo: number;
  lifecycle: InquiryKpiBucket;
  quotations: ReadonlyArray<BannerQuotationRef>;
  salesOrderNumber?: string | null;
  /**
   * A quotation Sales made (staff screens only): it is a quotation from the start, so the banner reads
   * "Quotation QUO26-00002 · V1" with the customer's reference as the secondary line. `inquiryNumber` is then
   * the record's own number. Customer (Eland / VIP) inquiries never pass this.
   */
  salesQuotation?: { customerReference?: string | null } | null;
}

export type BannerDocumentKind = 'INQUIRY' | 'QUOTATION' | 'SALES_ORDER';

export interface BannerIdentity {
  kind: BannerDocumentKind;
  title: string;
  documentNumber: string;
  breadcrumbLeaf: 'Inquiry' | 'Quotation' | 'Sales Order';
  secondaryRef: string | null;
}

function hasShowableNumber(quotationNumber: string): boolean {
  const value = String(quotationNumber || '').trim();
  return Boolean(value) && value !== DRAFT_OFFER_NUMBER_LABEL && !isDraftQuotationPlaceholder(value);
}

const ISSUED_RANK: Record<string, number> = { ACCEPTED: 4, SUBMITTED: 3, SUPERSEDED: 2, CANCELLED: 2, REJECTED: 2 };

function rankOf(q: BannerQuotationRef): number {
  const byStatus = ISSUED_RANK[String(q.status).toUpperCase()];
  if (byStatus) return byStatus;
  return q.issuedAt ? 2 : 0;
}

/** The best issued quotation of exactly this version, never "the first in the list". */
export function pickVersionQuotation(quotations: ReadonlyArray<BannerQuotationRef>, versionNo: number): BannerQuotationRef | null {
  // A draft offer without a quotation number (VIP, before Sales issues it) never names the banner.
  const candidates = quotations.filter(
    (q) => (q.versionNo ?? 1) === versionNo && rankOf(q) > 0 && hasShowableNumber(q.quotationNumber)
  );
  if (!candidates.length) return null;
  return [...candidates].sort((a, b) => {
    const byRank = rankOf(b) - rankOf(a);
    if (byRank) return byRank;
    return new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime();
  })[0];
}

const inquiryIdentity = (n: string): BannerIdentity => ({ kind: 'INQUIRY', title: `Inquiry / ${n}`, documentNumber: n, breadcrumbLeaf: 'Inquiry', secondaryRef: null });
const quotationIdentity = (q: string, inquiry: string): BannerIdentity => ({ kind: 'QUOTATION', title: `Quotation / ${q}`, documentNumber: q, breadcrumbLeaf: 'Quotation', secondaryRef: `Inquiry Ref: ${inquiry}` });
const orderIdentity = (so: string, q: string | null, inquiry: string): BannerIdentity => ({
  kind: 'SALES_ORDER',
  title: `Sales Order / ${so}`,
  documentNumber: so,
  breadcrumbLeaf: 'Sales Order',
  secondaryRef: q ? `Quotation Ref: ${q} · Inquiry Ref: ${inquiry}` : `Inquiry Ref: ${inquiry}`,
});

function salesQuotationIdentity(input: BannerIdentityInput, distinctSo: string | null): BannerIdentity {
  const number = input.inquiryNumber;
  const customerRef = input.salesQuotation?.customerReference?.trim() || null;
  const customerLine = customerRef ? `Customer ref: ${customerRef}` : null;
  if (distinctSo && input.lifecycle !== 'DRAFT' && input.lifecycle !== 'SUBMITTED' && input.lifecycle !== 'APPROVED') {
    return {
      kind: 'SALES_ORDER',
      title: `Sales Order / ${distinctSo}`,
      documentNumber: distinctSo,
      breadcrumbLeaf: 'Sales Order',
      secondaryRef: [`Quotation Ref: ${number} · V${input.versionNo}`, customerLine].filter(Boolean).join(' · '),
    };
  }
  return { kind: 'QUOTATION', title: `Quotation ${number} · V${input.versionNo}`, documentNumber: number, breadcrumbLeaf: 'Quotation', secondaryRef: customerLine };
}

export function resolveBannerDocumentIdentity(input: BannerIdentityInput): BannerIdentity {
  const { inquiryNumber, lifecycle } = input;
  const quotation = pickVersionQuotation(input.quotations, input.versionNo);
  const so = input.salesOrderNumber?.trim() || null;
  const distinctSo = so && so !== quotation?.quotationNumber ? so : null;
  if (input.salesQuotation) return salesQuotationIdentity(input, so && so !== inquiryNumber ? so : null);

  switch (lifecycle) {
    case 'DRAFT':
    case 'SUBMITTED':
      return inquiryIdentity(inquiryNumber);
    case 'APPROVED':
      return quotation ? quotationIdentity(quotation.quotationNumber, inquiryNumber) : inquiryIdentity(inquiryNumber);
    case 'ORDERED':
      if (distinctSo) return orderIdentity(distinctSo, quotation?.quotationNumber ?? null, inquiryNumber);
      return quotation ? quotationIdentity(quotation.quotationNumber, inquiryNumber) : inquiryIdentity(inquiryNumber);
    case 'CANCELED':
    case 'SUPERSEDED':
      if (distinctSo) return orderIdentity(distinctSo, quotation?.quotationNumber ?? null, inquiryNumber);
      return quotation ? quotationIdentity(quotation.quotationNumber, inquiryNumber) : inquiryIdentity(inquiryNumber);
  }
}
