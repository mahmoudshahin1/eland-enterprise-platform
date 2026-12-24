import React, { useState } from 'react';
import { customerOfferReference, offerFileStem } from '../../domain/quotationDraftNumber';
import { NoticeDialog } from '../ui/NoticeDialog';
import { BadgeCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  fetchV2QuotationDocument,
  recordCustomerQuotationDecision,
  type V2QuotationDto,
} from '../../services/v2QuotationApiService';
import type { ActionBarAction } from '../ui/ActionBar';
import { DrumScheduleButton } from '../inquiry-quotation/DrumScheduleButton';

type Decision = 'ACCEPT' | 'REJECT' | 'CLARIFICATION';

/**
 * True when the customer has an issued offer that still waits for their decision.
 * rc7: never for a draft inquiry or an offer without a value (no "0.00 USD" offer bar on a Draft V1).
 */
export function offerAwaitsCustomerDecision(
  quotation: V2QuotationDto | null | undefined,
  context?: { draft?: boolean; grandTotal?: number | null }
): boolean {
  if (!quotation?.issuedAt) return false;
  if (context?.draft) return false;
  if (context && context.grandTotal != null && !(Number(context.grandTotal) > 0)) return false;
  const decision = String(quotation.customerDecision || '').toUpperCase();
  return decision !== 'ACCEPT' && decision !== 'REJECT';
}

/**
 * Item 10: does the customer inquiry screen show the offer decision (Accept Offer as the ActionBar's one
 * primary action)? Only the inquiry's DRAFT status counts as a draft. The stored portal flag (OPEN /
 * NOT_SUBMITTED) and the version number do not: a submitted, quoted V1 or V2 can still read OPEN or
 * NOT_SUBMITTED, and issuing an offer always sets the status to QUOTED.
 */
export function customerOfferDecisionPendingFor(input: {
  isCustomer: boolean;
  quotation: V2QuotationDto | null | undefined;
  inquiryStatus: string | null | undefined;
  grandTotal: number | null;
  /** False for an earlier version: its offer is history and is decided on the current version only. */
  isCurrentVersion?: boolean;
}): boolean {
  if (!input.isCustomer || !input.quotation) return false;
  if (input.isCurrentVersion === false) return false;
  return offerAwaitsCustomerDecision(input.quotation, {
    draft: String(input.inquiryStatus || '').toUpperCase() === 'DRAFT',
    grandTotal: input.grandTotal,
  });
}

export interface CustomerOfferDecisionState {
  busy: boolean;
  error: string | null;
  notice: string | null;
  clearNotice: () => void;
  download: () => Promise<void>;
  /** Records the decision; on failure it sets `error` and throws, so a reason box keeps its text. */
  decide: (decision: Decision, reason?: string) => Promise<void>;
}

/** The offer decision's calls (download, accept, clarify, decline) and their busy / error / notice state. */
export function useCustomerOfferDecision(input: {
  inquiryId: string;
  quotation: V2QuotationDto | null;
  onDecided: () => void | Promise<void>;
}): CustomerOfferDecisionState {
  const { inquiryId, quotation, onDecided } = input;
  const { jwtToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const download = async () => {
    if (!jwtToken) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await fetchV2QuotationDocument(jwtToken, inquiryId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `offer-${offerFileStem(quotation, inquiryId)}-V${quotation?.versionNo ?? ''}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The offer PDF could not be downloaded.');
    } finally {
      setBusy(false);
    }
  };

  const decide = async (decision: Decision, reason?: string) => {
    if (!jwtToken) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await recordCustomerQuotationDecision(jwtToken, inquiryId, { decision, reason });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your decision could not be recorded.');
      setBusy(false);
      throw err;
    }
    setNotice(
      decision === 'ACCEPT'
        ? 'Offer accepted. Energya Sales has been notified and will confirm your Sales Order.'
        : decision === 'REJECT'
          ? 'Offer declined. Energya Sales has been notified.'
          : 'Clarification sent to Energya Sales.'
    );
    try {
      // Stay busy until the page has reloaded, so the decision cannot be sent twice meanwhile.
      await onDecided();
    } finally {
      setBusy(false);
    }
  };

  return { busy, error, notice, clearNotice: () => setNotice(null), download, decide };
}

/**
 * Item 10.2: the offer decision on the inquiry screen's ActionBar. Accept Offer is the one primary action;
 * Download Offer PDF, the Drum Schedule, Request Clarification and Decline sit on the bar beside it;
 * Request Clarification and Decline ask for their reason first.
 */
export function customerOfferDecisionActions(
  offer: Pick<CustomerOfferDecisionState, 'busy' | 'download' | 'decide'>,
  context: { inquiryId: string; quotationNumber: string }
): ActionBarAction[] {
  const swallow = () => undefined;
  return [
    {
      id: 'accept-offer',
      label: 'Accept Offer',
      kind: 'primary',
      disabled: offer.busy,
      onClick: () => offer.decide('ACCEPT').catch(swallow),
    },
    { id: 'download-offer', label: 'Download Offer PDF', kind: 'secondary', disabled: offer.busy, onClick: () => offer.download() },
    {
      id: 'drum-schedule',
      label: 'Drum Schedule',
      render: <DrumScheduleButton inquiryId={context.inquiryId} fileStem={context.quotationNumber} />,
    },
    {
      id: 'clarify-offer',
      label: 'Request Clarification',
      disabled: offer.busy,
      reason: {
        label: 'What should Energya clarify?',
        confirmLabel: 'Send clarification request',
        onConfirm: (reason) => offer.decide('CLARIFICATION', reason),
      },
    },
    {
      id: 'decline-offer',
      label: 'Decline',
      kind: 'danger',
      disabled: offer.busy,
      reason: {
        label: 'Why are you declining this offer?',
        confirmLabel: 'Confirm decline',
        onConfirm: (reason) => offer.decide('REJECT', reason),
      },
    },
  ];
}

/**
 * Gives its children the offer decision's state, and shows the success notice once a decision is recorded.
 * The decision buttons themselves go on the inquiry screen's ActionBar (customerOfferDecisionActions).
 */
export function CustomerOfferDecision({
  inquiryId,
  quotation,
  onDecided,
  children,
}: {
  inquiryId: string;
  quotation: V2QuotationDto | null;
  onDecided: () => void | Promise<void>;
  children: (offer: CustomerOfferDecisionState) => React.ReactNode;
}) {
  const offer = useCustomerOfferDecision({ inquiryId, quotation, onDecided });
  return (
    <>
      {children(offer)}
      <NoticeDialog
        open={Boolean(offer.notice) && !offer.error}
        tone="success"
        title={offer.notice ? offer.notice.split('. ')[0].replace(/\.$/, '') : ''}
        message={offer.notice && offer.notice.includes('. ') ? offer.notice.slice(offer.notice.indexOf('. ') + 2) : undefined}
        autoCloseMs={0}
        onClose={offer.clearNotice}
        testId="offer-decision-notice"
      />
    </>
  );
}

/**
 * "Offer ready — action required" strip under the customer inquiry header: offer number, total, validity
 * and the clarification badge. Information only; the decision is on the ActionBar above it.
 */
export const CustomerOfferDecisionBar: React.FC<{
  quotation: V2QuotationDto;
  grandTotalLabel?: string | null;
}> = ({ quotation, grandTotalLabel }) => {
  const clarification = String(quotation.customerDecision || '').toUpperCase() === 'CLARIFICATION';
  const validity = quotation.validUntil ? new Date(quotation.validUntil) : null;
  return (
    <section aria-label="Offer ready — action required" data-testid="offer-ready-bar" className="border-2 border-[#0050a2] bg-white">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-[#0050a2] px-4 py-3 text-white">
        <span className="inline-flex items-center gap-2 text-[14px] font-bold uppercase tracking-[0.08em]">
          <BadgeCheck className="h-5 w-5 text-[#f05335]" aria-hidden />
          Offer ready — action required
        </span>
        <span className="text-[13px]">
          {customerOfferReference(quotation)}
        </span>
        {grandTotalLabel && (
          <span className="text-[13px]">
            Grand total <strong className="text-[16px] tabular-nums">{grandTotalLabel}</strong>
          </span>
        )}
        <span className="text-[13px]">
          Valid until <strong>{validity ? validity.toLocaleDateString() : '—'}</strong>
        </span>
        {clarification && <span className="bg-[#f05335] px-2 py-0.5 text-[12px] font-bold text-black">Clarification requested</span>}
      </div>
      <p className="px-4 py-2 text-[13px] text-[#003d7c]">
        Accept the offer, or ask for a clarification or decline it, from the inquiry actions above.
      </p>
    </section>
  );
};
