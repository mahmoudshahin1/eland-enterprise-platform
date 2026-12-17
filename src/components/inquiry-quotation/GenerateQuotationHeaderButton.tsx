import React from 'react';
import { FileCheck2 } from 'lucide-react';

/** The offers linked to an inquiry version, as the inquiry detail returns them. */
export type InquiryOfferRef = { isCurrent?: boolean | null; status?: string | null };

/**
 * The version already has its offer: a current offer that was not replaced by a revision. The server makes one
 * current offer per version, so a second Generate would only be refused.
 */
export function versionHasCurrentOffer(offers: readonly InquiryOfferRef[] | null | undefined): boolean {
  return (offers ?? []).some((offer) => offer.isCurrent !== false && offer.status !== 'SUPERSEDED');
}

export type GenerateQuotationRule = {
  canQuote: boolean;
  isVipInquiry: boolean;
  /** A V2-configuration inquiry is quoted from its configuration panel; the server refuses a quotation from the fields. */
  isV2Inquiry: boolean;
  olderVersion: boolean;
  /** A Sales quotation keeps one current offer per version; other inquiries may hold several offers. */
  isSalesQuotation: boolean;
  offers: readonly InquiryOfferRef[] | null | undefined;
};

/** Generate Quotation is offered only where the server would make the offer (createQuotationFromInquiry). */
export function showHeaderGenerateQuotation(input: GenerateQuotationRule): boolean {
  if (!input.canQuote || input.isVipInquiry || input.isV2Inquiry || input.olderVersion) return false;
  return !(input.isSalesQuotation && versionHasCurrentOffer(input.offers));
}

/** The header's Generate Quotation button; hidden where the server would refuse it, e.g. once a Sales quotation version has its offer. */
export const GenerateQuotationHeaderButton: React.FC<GenerateQuotationRule & { onGenerate: () => void }> = ({ onGenerate, ...rule }) => {
  if (!showHeaderGenerateQuotation(rule)) return null;
  return (
    <button
      type="button"
      onClick={onGenerate}
      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-none text-xs font-bold border border-brand-300 text-brand-700 bg-brand-50/40 hover:bg-brand-50 transition-colors"
    >
      <FileCheck2 className="h-3.5 w-3.5" />
      <span>Generate Quotation</span>
    </button>
  );
};
