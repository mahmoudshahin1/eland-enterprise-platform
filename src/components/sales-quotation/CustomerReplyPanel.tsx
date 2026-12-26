import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import { CUSTOMER_DECISION_LABEL, MAX_LOST_REASON, customerReplyNoteForSales, replyRecordMatchesDecision, type CustomerDecision } from '../../domain/customerDecisionOnBehalf';
import type { CustomerReplyStateDto } from '../../services/customerReplyApiService';
import { cairoDateTime } from '../../domain/cairoDateTime';

const when = (iso: string | null) => cairoDateTime(iso);

const decisionLabel = (d: string) => CUSTOMER_DECISION_LABEL[d as CustomerDecision] ?? d;

/**
 * B2, on the Offer section: the customer's reply to the issued offer (from the portal, or recorded by Sales on the
 * customer's behalf with who recorded it and when), and the Sales outcome once closed as lost. While nobody replied it
 * shows nothing, or one line when a VIP customer decides on the portal or no customer record is linked (so Sales has no
 * reply step). The steps themselves are the header's buttons.
 */
export const CustomerReplyPanel: React.FC<{ reply: CustomerReplyStateDto | null; loadError?: string | null }> = ({ reply, loadError }) => {
  if (loadError) {
    return (
      <p className="rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert" data-testid="customer-reply-load-error">
        {loadError}
      </p>
    );
  }
  if (!reply?.decision) {
    // Why Sales has no reply step on this quotation: a VIP customer decides on the portal, or no customer record is linked.
    const note = customerReplyNoteForSales(reply);
    return note ? (
      <p className="rounded-field border border-line bg-white px-3.5 py-2.5 text-[14px] text-ink" data-testid="customer-reply-note">
        {note}
      </p>
    ) : null;
  }
  // "On behalf of the customer" only for the reply Sales recorded for this very decision.
  const record = reply.record && replyRecordMatchesDecision(reply.record, reply.decision) ? reply.record : null;
  return (
    <section className="eq-panel eq-panel-pad eq-panel-in space-y-1.5 break-words text-[14px]" data-testid="customer-reply-panel">
      <h2 className="eq-h2">
        Customer reply: <span data-testid="customer-reply-decision">{decisionLabel(reply.decision.decision)}</span>
      </h2>
      {(record?.customerReference || record?.customerDecisionDate) && (
        <p>
          {record.customerReference ? <>PO / reference <span className="font-semibold">{record.customerReference}</span></> : 'No PO / reference'}
          {record.customerDecisionDate && <> · dated {record.customerDecisionDate}</>}
        </p>
      )}
      {reply.decision.reason && <p className="text-ink">{reply.decision.reason}</p>}
      {record?.attachmentName && <p className="text-muted">Attached: {record.attachmentName} (under Lines, Documents)</p>}
      <p className="text-[13px] text-muted" data-testid="customer-reply-by">
        {record
          ? `Recorded by ${record.recordedByName} on behalf of the customer${record.recordedAt ? `, ${when(record.recordedAt)}` : ''}.`
          : `Recorded by ${reply.decision.by ?? 'the customer'} on the portal${reply.decision.at ? `, ${when(reply.decision.at)}` : ''}.`}
      </p>
      {reply.salesOutcome === 'LOST' && (
        <p className="font-semibold text-ink" data-testid="customer-reply-lost">
          Closed as lost{reply.salesOutcomeReason ? `: ${reply.salesOutcomeReason}` : '.'}
        </p>
      )}
    </section>
  );
};

/** B2: closes a quotation the customer rejected as lost. The reason starts as the customer's own reason. */
export const CloseAsLostDialog: React.FC<{
  open: boolean;
  busy: boolean;
  error: string | null;
  defaultReason: string;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<boolean>;
}> = ({ open, busy, error, defaultReason, onClose, onSubmit }) => {
  const [reason, setReason] = useState(defaultReason);
  useEffect(() => {
    if (open) setReason(defaultReason);
  }, [open, defaultReason]);
  const empty = !reason.trim();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Close as lost"
      footer={
        <>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="eq-btn"
            disabled={busy || empty}
            title={empty ? 'Enter the reason the quotation was lost.' : undefined}
            onClick={() => void onSubmit(reason.trim()).then((ok) => ok && onClose())}
            data-testid="close-lost-save"
          >
            {busy ? 'Saving…' : 'Close as lost'}
          </button>
        </>
      }
    >
      <p className="text-[14px] text-muted">The customer rejected the offer. The quotation is closed in Sales as lost, with this reason.</p>
      <label className="eq-label">
        Reason
        <textarea className="eq-input h-auto w-full" rows={3} maxLength={MAX_LOST_REASON} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="close-lost-reason" />
      </label>
      {error && (
        <p className="rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
};
