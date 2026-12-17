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

export function showHeaderGenerateQuotation(input: {
  canQuote: boolean;
  isVipInquiry: boolean;
  olderVersion: boolean;
  offers: readonly InquiryOfferRef[] | null | undefined;
}): boolean {
  return input.canQuote && !input.isVipInquiry && !input.olderVersion && !versionHasCurrentOffer(input.offers);
}

/** The header's Generate Quotation button; hidden once this version has its offer (open it from the Quotation tab). */
export const GenerateQuotationHeaderButton: React.FC<{
  canQuote: boolean;
  isVipInquiry: boolean;
  olderVersion: boolean;
  offers: readonly InquiryOfferRef[] | null | undefined;
  onGenerate: () => void;
}> = ({ onGenerate, ...rule }) => {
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
