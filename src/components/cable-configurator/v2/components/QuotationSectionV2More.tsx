import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { internalOfferReference } from '../../../../domain/quotationDraftNumber';
import { Badge } from '../../../ui/Badge';
import { Button } from '../../../ui/Button';
import { Field, Input } from '../../../ui/Form';
import { Modal } from '../../../ui/Modal';
import { priceAgainOffered } from './quotationSectionSteps';
import { salesOfferOwnerBlockedReason } from '../../../../domain/salesOfferOwnerRule';
import type { V2QuotationOffer } from './useV2QuotationOffer';

/**
 * The offer panel's More row (QuotationSectionV2): Price again (where the server allows it, D2 and B3), Return with a
 * reason, Revise (B3: a new offer draft, so the Create draft step), and the draft PDF. `onDone` closes the row after a
 * step went through.
 */
export const OfferMoreActions: React.FC<{ offer: V2QuotationOffer; onDone: () => void }> = ({ offer, onDone }) => {
  const { quotation, pricingApproval, loading, step } = offer;
  // B3: Price again and Revise are the Sales owner's or a Sales manager's on a Sales quotation (the server's answer).
  const ownerBlocked = salesOfferOwnerBlockedReason(offer.offerOwner);
  const [returnReason, setReturnReason] = useState('');
  const [returnOpen, setReturnOpen] = useState(false);
  // The offer's error may come from an earlier step: this window shows it only after its own Return failed.
  const [returnFailed, setReturnFailed] = useState(false);

  const act = async (fn: () => Promise<boolean>) => {
    if (await fn()) {
      setReturnOpen(false);
      onDone();
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 rounded-field bg-brand-50 p-2.5" data-testid="v2-quotation-more-actions">
        {priceAgainOffered(step, pricingApproval, quotation) && (
          <Button variant="secondary" size="sm" data-testid="v2-quotation-reprice" disabled={loading || Boolean(ownerBlocked)} title={ownerBlocked ?? undefined} onClick={() => void act(offer.priceAgain)}>
            Price again
          </Button>
        )}
        <Button variant="secondary" size="sm" data-testid="v2-quotation-return" disabled={loading} aria-haspopup="dialog" onClick={() => {
            setReturnFailed(false);
            setReturnOpen(true);
          }}>
          Return
        </Button>
        <Button variant="secondary" size="sm" data-testid="v2-quotation-revise" disabled={loading || Boolean(ownerBlocked)} title={ownerBlocked ?? undefined} onClick={() => void act(offer.revise)}>
          Revise
        </Button>
        <Button variant="secondary" size="sm" disabled={loading} onClick={() => void offer.download(true)} leadingIcon={Download}>
          Export Commercial Offer PDF
        </Button>
      </div>

      <Modal
        open={returnOpen}
        onClose={() => setReturnOpen(false)}
        title="Return quotation"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReturnOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={loading || !returnReason.trim()}
              onClick={() =>
                void act(async () => {
                  const done = await offer.returnQuotation(returnReason);
                  if (done) setReturnReason('');
                  setReturnFailed(!done);
                  return done;
                })
              }
            >
              Return quotation
            </Button>
          </>
        }
      >
        <div className="space-y-3" data-testid="v2-quotation-return-box">
          {quotation && <Badge>{internalOfferReference(quotation)}</Badge>}
          <Field label="Return reason" required htmlFor="v2-quotation-return-reason">
            <Input id="v2-quotation-return-reason" type="text" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="Why is it returned? (required)" />
          </Field>
          {returnFailed && offer.error && (
            <p className="break-words text-[14px] text-error-600" role="alert">
              {offer.error}
            </p>
          )}
        </div>
      </Modal>
    </>
  );
};
