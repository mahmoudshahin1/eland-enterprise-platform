import React from 'react';
import { FileCheck } from 'lucide-react';
import type { CommercialQuotationListDto } from '../../services/commercialInquiryApiService';
import { Button } from '../ui/Button';
import { sanitizeCustomerQuotationListItem } from './customerInquiryListPresentation';
import { offersWaitingForCustomer } from './customerWaitingOffers';

/**
 * Home, first thing under the greeting: an issued offer waits for the customer's decision. With several, the one that
 * expires first, and how many more. Nothing shows when no offer waits.
 */
export function CustomerHomeOfferCard({
  quotations,
  onOpen,
  onViewAll,
  now = new Date(),
}: {
  quotations: CommercialQuotationListDto[];
  onOpen: (inquiryId: string) => void;
  onViewAll: () => void;
  now?: Date;
}) {
  const waiting = offersWaitingForCustomer(quotations, now);
  if (waiting.length === 0) return null;
  const row = sanitizeCustomerQuotationListItem(waiting[0], now);
  const more = waiting.length - 1;
  return (
    <section
      aria-label="Your offer is ready"
      data-testid="customer-offer-ready"
      className="eq-panel eq-panel-pad flex flex-wrap items-center gap-4"
    >
      <span className="hidden h-11 w-11 shrink-0 place-items-center rounded-field bg-copper-tint text-copper sm:grid" aria-hidden>
        <FileCheck className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-[13px] font-semibold text-copper">Next step</p>
        <h2 className="break-words text-[19px] font-bold text-ink">Your offer {row.quotationNumber} is ready</h2>
        <p className="eq-muted break-words">
          For {row.inquiryNumber}
          {waiting[0].validUntil ? `, valid until ${row.validUntil}` : ''}
          {more > 0 ? (
            <>
              {' · '}
              <button type="button" className="eq-link" onClick={onViewAll}>
                {more} more {more === 1 ? 'offer waits' : 'offers wait'} for your decision
              </button>
            </>
          ) : null}
        </p>
      </div>
      <p className="text-[22px] font-bold tabular-nums text-ink">{row.totalLabel}</p>
      <Button onClick={() => onOpen(row.inquiryId)}>Open</Button>
    </section>
  );
}
