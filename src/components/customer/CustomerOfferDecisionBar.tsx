import React, { useState } from 'react';
import { NoticeDialog } from '../ui/NoticeDialog';
import { AlertCircle, BadgeCheck, CheckCircle2, Download, FileText } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  fetchV2QuotationDocument,
  recordCustomerQuotationDecision,
  type V2QuotationDto,
} from '../../services/v2QuotationApiService';
import { actionButtonClass } from '../ui/ActionBar';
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
 * "Offer Ready — Action Required" bar at the top of the customer inquiry: total, validity and every
 * decision (download, accept, clarify, decline) without opening a tab.
 */
export const CustomerOfferDecisionBar: React.FC<{
  inquiryId: string;
  quotation: V2QuotationDto;
  grandTotalLabel?: string | null;
  onDecided: () => void | Promise<void>;
}> = ({ inquiryId, quotation, grandTotalLabel, onDecided }) => {
  const { jwtToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reasonFor, setReasonFor] = useState<{ decision: Exclude<Decision, 'ACCEPT'>; text: string } | null>(null);
  const clarification = String(quotation.customerDecision || '').toUpperCase() === 'CLARIFICATION';
  const validity = quotation.validUntil ? new Date(quotation.validUntil) : null;

  const downloadOffer = async () => {
    if (!jwtToken) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await fetchV2QuotationDocument(jwtToken, inquiryId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `offer-${quotation.quotationNumber}-V${quotation.versionNo}.pdf`;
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
      setReasonFor(null);
      setNotice(
        decision === 'ACCEPT'
          ? 'Offer accepted. Energya Sales has been notified and will confirm your Sales Order.'
          : decision === 'REJECT'
            ? 'Offer declined. Energya Sales has been notified.'
            : 'Clarification sent to Energya Sales.'
      );
      await onDecided();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Your decision could not be recorded.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Offer ready — action required"
      data-testid="offer-ready-bar"
      className="border-2 border-[#0050a2] bg-white"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 bg-[#0050a2] px-4 py-3 text-white">
        <span className="inline-flex items-center gap-2 text-[14px] font-bold uppercase tracking-[0.08em]">
          <BadgeCheck className="h-5 w-5 text-[#f05335]" aria-hidden />
          Offer ready — action required
        </span>
        <span className="text-[13px]">
          {quotation.quotationNumber} · V{quotation.versionNo}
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
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <button type="button" className={actionButtonClass('secondary')} disabled={busy} onClick={() => void downloadOffer()} data-action="download-offer">
          <Download className="h-4 w-4" aria-hidden /> Download Offer PDF
        </button>
        <DrumScheduleButton inquiryId={inquiryId} fileStem={quotation.quotationNumber} />
        <span className="mx-1 hidden h-6 w-px bg-[#ccdcec] sm:inline-block" aria-hidden />
        <button type="button" className={actionButtonClass('accent')} disabled={busy} onClick={() => void decide('ACCEPT')} data-action="accept-offer">
          <CheckCircle2 className="h-4 w-4" aria-hidden /> Accept Offer
        </button>
        <button
          type="button"
          className={actionButtonClass('secondary')}
          disabled={busy}
          onClick={() => setReasonFor(reasonFor?.decision === 'CLARIFICATION' ? null : { decision: 'CLARIFICATION', text: '' })}
          data-action="clarify-offer"
        >
          <FileText className="h-4 w-4" aria-hidden /> Request Clarification
        </button>
        <button
          type="button"
          className={actionButtonClass('danger')}
          disabled={busy}
          onClick={() => setReasonFor(reasonFor?.decision === 'REJECT' ? null : { decision: 'REJECT', text: '' })}
          data-action="decline-offer"
        >
          Decline
        </button>
      </div>
      {reasonFor && (
        <div className="border-t border-[#ccdcec] px-4 py-3">
          <label className="block text-[13px] font-semibold text-[#003d7c]">
            {reasonFor.decision === 'REJECT' ? 'Why are you declining this offer?' : 'What should Energya clarify?'}
            <textarea
              autoFocus
              rows={2}
              value={reasonFor.text}
              onChange={(e) => setReasonFor({ ...reasonFor, text: e.target.value })}
              className="mt-1 w-full border border-[#99b9da] p-2 text-[14px]"
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className={actionButtonClass(reasonFor.decision === 'REJECT' ? 'danger' : 'primary')}
              disabled={busy || !reasonFor.text.trim()}
              onClick={() => void decide(reasonFor.decision, reasonFor.text.trim())}
            >
              {reasonFor.decision === 'REJECT' ? 'Confirm decline' : 'Send clarification request'}
            </button>
            <button type="button" className={actionButtonClass('secondary')} onClick={() => setReasonFor(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <NoticeDialog
        open={Boolean(notice) && !error}
        tone="success"
        title={notice ? notice.split('. ')[0].replace(/\.$/, '') : ''}
        message={notice && notice.includes('. ') ? notice.slice(notice.indexOf('. ') + 2) : undefined}
        autoCloseMs={0}
        onClose={() => setNotice(null)}
        testId="offer-decision-notice"
      />
      {error && (
        <p
          role={error ? 'alert' : 'status'}
          className={`mx-4 mb-3 flex items-start gap-1.5 border px-3 py-2 text-[13px] ${
            error ? 'border-[#f05335] bg-[#fef1ee] text-[#9e2e19]' : 'border-[#c6e6c6] bg-[#e6f4ea] text-[#0f5a24]'
          }`}
        >
          {error ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />}
          {error || notice}
        </p>
      )}
    </section>
  );
};
