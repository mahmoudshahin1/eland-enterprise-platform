import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { priceAgainOffered } from './quotationSectionSteps';
import { salesOfferOwnerBlockedReason } from '../../../../domain/salesOfferOwnerRule';
import type { V2QuotationOffer } from './useV2QuotationOffer';

/**
 * The offer panel's More row (QuotationSectionV2): Price again (where the server allows it, D2 and B3), Return with a
 * reason, Revise (B3: a new offer draft, so the Create draft step), and the draft PDF. `onDone` closes the row after a
 * step went through.
 */
export const OfferMoreActions: React.FC<{ offer: V2QuotationOffer; buttonClass: string; onDone: () => void }> = ({ offer, buttonClass, onDone }) => {
  const { quotation, pricingApproval, loading, step } = offer;
  // B3: Price again and Revise are the Sales owner's or a Sales manager's on a Sales quotation (the server's answer).
  const ownerBlocked = salesOfferOwnerBlockedReason(offer.offerOwner);
  const [returnReason, setReturnReason] = useState('');
  const [returnOpen, setReturnOpen] = useState(false);

  const act = async (fn: () => Promise<boolean>) => {
    if (await fn()) {
      setReturnOpen(false);
      onDone();
    }
  };

  return (
    <>
      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2" data-testid="v2-quotation-more-actions">
        {priceAgainOffered(step, pricingApproval, quotation) && (
          <button
            type="button"
            data-testid="v2-quotation-reprice"
            disabled={loading || Boolean(ownerBlocked)}
            title={ownerBlocked ?? undefined}
            onClick={() => void act(offer.priceAgain)}
            className={buttonClass}
          >
            Price again
          </button>
        )}
        <button
          type="button"
          data-testid="v2-quotation-return"
          disabled={loading}
          aria-expanded={returnOpen}
          onClick={() => setReturnOpen((v) => !v)}
          className="rounded-none border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 hover:bg-amber-100 disabled:opacity-50"
        >
          Return
        </button>
        <button
          type="button"
          data-testid="v2-quotation-revise"
          disabled={loading || Boolean(ownerBlocked)}
          title={ownerBlocked ?? undefined}
          onClick={() => void act(offer.revise)}
          className={buttonClass}
        >
          Revise
        </button>
        <button type="button" disabled={loading} onClick={() => void offer.download(true)} className={buttonClass}>
          <Download className="h-3.5 w-3.5" />
          Export Commercial Offer PDF
        </button>
      </div>

      {returnOpen && (
        <div className="mt-2 flex flex-wrap items-center gap-2" data-testid="v2-quotation-return-box">
          <label className="inline-flex items-center gap-1">
            <span className="sr-only">Return reason</span>
            <input
              type="text"
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
              placeholder="Why is it returned? (required)"
              className="w-64 rounded-none border border-slate-300 px-2 py-1.5 text-xs"
            />
          </label>
          <button
            type="button"
            disabled={loading || !returnReason.trim()}
            onClick={() =>
              void act(async () => {
                const done = await offer.returnQuotation(returnReason);
                if (done) setReturnReason('');
                return done;
              })
            }
            className="rounded-none bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-50"
          >
            Return quotation
          </button>
          <button type="button" onClick={() => setReturnOpen(false)} className="px-2 py-1.5 text-xs text-slate-600 hover:underline">
            Cancel
          </button>
        </div>
      )}
    </>
  );
};
