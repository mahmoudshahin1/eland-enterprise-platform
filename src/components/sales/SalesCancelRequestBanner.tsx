import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { CANCEL_REASON_MIN_LENGTH, cancelReasonProblem } from '../../domain/inquiryCancelRequest';
import { salesCancelRequestDecisionApi, type SalesDetailDto } from '../../services/salesWorkbenchApiService';
import { BTN_DANGER, BTN_SECONDARY } from '../custom-cable/customCableButtonStyles';

/**
 * The customer asked to cancel after the sales order was created. Sales confirms (the inquiry and its sales order
 * are cancelled) or declines with a reply the customer reads. A decided request stays visible as history.
 */
export const SalesCancelRequestBanner: React.FC<{
  detail: SalesDetailDto;
  token: string | null;
  onDecided: (next: SalesDetailDto) => void;
}> = ({ detail, token, onDecided }) => {
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = detail.customerCancel?.request;
  if (!request) return null;

  const decide = async (decision: 'confirm' | 'decline') => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      onDecided(await salesCancelRequestDecisionApi(token, detail.inquiry.id, decision, decision === 'decline' ? reply ?? '' : undefined));
      setReply(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The cancel request could not be answered.');
    } finally {
      setBusy(false);
    }
  };

  const pending = request.status === 'PENDING';
  const canDecide = pending && Boolean(detail.customerCancel?.canDecide);
  return (
    <div
      role="status"
      data-testid="sales-cancel-request"
      className={`flex items-start gap-2 border px-4 py-3 text-[13px] ${
        pending ? 'border-amber-400 bg-amber-50 text-amber-950' : 'border-slate-300 bg-slate-50 text-slate-800'
      }`}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-bold">
          {pending
            ? 'The customer asks to cancel this inquiry'
            : request.status === 'CONFIRMED'
              ? 'Cancellation confirmed'
              : 'Cancel request declined'}
        </p>
        <p className="mt-0.5">
          <span className="font-semibold">Customer's reason:</span> {request.reason}
        </p>
        {pending ? (
          <p className="mt-0.5">
            The sales order already exists. Confirming cancels the inquiry and its sales order; declining keeps the order and
            sends your reply to the customer.
          </p>
        ) : null}
        {request.status === 'DECLINED' && request.replyReason ? (
          <p className="mt-0.5">
            <span className="font-semibold">Reply to the customer:</span> {request.replyReason}
          </p>
        ) : null}
        {!pending && request.decidedBy ? <p className="mt-0.5 text-[12px] text-slate-600">Answered by {request.decidedBy}.</p> : null}
        {pending && !canDecide ? (
          <p className="mt-1 text-[12px]">Only the assigned Sales user or a Sales manager can answer this request.</p>
        ) : null}
        {canDecide && reply === null ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => void decide('confirm')} data-testid="sales-cancel-confirm">
              Confirm cancellation
            </button>
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setReply('')} data-testid="sales-cancel-decline">
              Decline
            </button>
          </div>
        ) : null}
        {canDecide && reply !== null ? (
          <div className="mt-2">
            <label htmlFor="sales-cancel-decline-reason" className="block text-[12px] font-semibold">
              Reply to the customer (required)
            </label>
            <textarea
              id="sales-cancel-decline-reason"
              data-testid="sales-cancel-decline-reason"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={3}
              maxLength={1000}
              className="mt-1 w-full border border-slate-300 bg-white px-2 py-1.5 text-[13px] text-slate-900"
            />
            <p className="text-[11px] text-slate-600">At least {CANCEL_REASON_MIN_LENGTH} characters. The customer reads this reply.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className={BTN_DANGER}
                disabled={busy || cancelReasonProblem(reply) !== null}
                onClick={() => void decide('decline')}
                data-testid="sales-cancel-decline-send"
              >
                Decline request
              </button>
              <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => setReply(null)}>
                Back
              </button>
            </div>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-[12px] font-semibold text-accent-700">{error}</p> : null}
      </div>
    </div>
  );
};
