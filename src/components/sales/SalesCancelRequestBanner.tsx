import React, { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { CANCEL_REASON_MIN_LENGTH, cancelReasonProblem } from '../../domain/inquiryCancelRequest';
import { salesCancelRequestDecisionApi, type SalesDetailDto } from '../../services/salesWorkbenchApiService';
import { Button } from '../ui/Button';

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
      className={`flex items-start gap-3 rounded-panel px-[18px] py-4 text-[14px] text-ink ${pending ? 'bg-near-tint' : 'bg-tint'}`}
    >
      <AlertCircle className={`mt-0.5 h-5 w-5 shrink-0 ${pending ? 'text-near' : 'text-brand-500'}`} aria-hidden />
      <div className="min-w-0 flex-1 break-words">
        <p className="text-[15px] font-bold">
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
        {!pending && request.decidedBy ? <p className="mt-0.5 text-[13px] text-muted">Answered by {request.decidedBy}.</p> : null}
        {pending && !canDecide ? (
          <p className="mt-1 text-[13px]">Only the assigned Sales user or a Sales manager can answer this request.</p>
        ) : null}
        {canDecide && reply === null ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="accent" disabled={busy} onClick={() => void decide('confirm')} data-testid="sales-cancel-confirm">
              Confirm cancellation
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setReply('')} data-testid="sales-cancel-decline">
              Decline
            </Button>
          </div>
        ) : null}
        {canDecide && reply !== null ? (
          <div className="mt-2">
            <label htmlFor="sales-cancel-decline-reason" className="block text-[13px] font-semibold">
              Reply to the customer (required)
            </label>
            <textarea
              id="sales-cancel-decline-reason"
              data-testid="sales-cancel-decline-reason"
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={3}
              maxLength={1000}
              className="eq-input mt-1 w-full"
            />
            <p className="mt-1 text-[13px] text-muted">At least {CANCEL_REASON_MIN_LENGTH} characters. The customer reads this reply.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button
                disabled={busy || cancelReasonProblem(reply) !== null}
                onClick={() => void decide('decline')}
                data-testid="sales-cancel-decline-send"
              >
                Decline request
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setReply(null)}>
                Back
              </Button>
            </div>
          </div>
        ) : null}
        {error ? <p role="alert" className="mt-2 text-[13px] font-semibold text-error-600">{error}</p> : null}
      </div>
    </div>
  );
};
