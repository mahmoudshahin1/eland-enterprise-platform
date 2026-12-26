import React from 'react';
import { CANCEL_REASON_MIN_LENGTH, cancelReasonProblem } from '../../domain/inquiryCancelRequest';
import type { InquirySubmitMissingItem } from '../../services/inquiryHeaderFormService';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

/** The small windows of the inquiry page (CommercialInquiryDetail): what they say and their buttons, no data call. */

const TEXT = 'text-[14px] text-muted';
/** The button that ends or removes something. */
const DANGER = 'bg-late hover:bg-red-700';

export const CancelInquiryDialog: React.FC<{
  open: boolean;
  /** The sales order exists: Sales confirms the cancellation. */
  needsSales: boolean;
  reason: string;
  onReason: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}> = ({ open, needsSales, reason, onReason, onClose, onConfirm }) => (
  <div data-testid={open ? 'inquiry-cancel-dialog' : undefined}>
    <Modal
      open={open}
      onClose={onClose}
      widthClassName="max-w-md"
      title={needsSales ? 'Ask Sales to cancel this inquiry?' : 'Cancel this inquiry?'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Keep inquiry
          </Button>
          <Button className={DANGER} data-testid="inquiry-cancel-confirm" disabled={cancelReasonProblem(reason) !== null} onClick={onConfirm}>
            {needsSales ? 'Send cancel request' : 'Cancel inquiry'}
          </Button>
        </>
      }
    >
      <p className={TEXT}>
        {needsSales
          ? 'The sales order for this inquiry already exists, so it is not cancelled yet. Sales receives your request with your reason and confirms or declines it. You will see their answer on this inquiry.'
          : 'The inquiry will be marked Canceled at once and cannot be reopened. If it was already sent to Sales, the Sales request is closed and Sales sees your reason.'}
      </p>
      <label className="eq-label">
        Reason for cancelling (required)
        <textarea
          id="inquiry-cancel-reason"
          data-testid="inquiry-cancel-reason"
          value={reason}
          onChange={(e) => onReason(e.target.value)}
          rows={3}
          maxLength={1000}
          className="eq-input"
          placeholder="For example: the project was postponed by the end client."
        />
      </label>
      <p className="text-[13px] text-muted">At least {CANCEL_REASON_MIN_LENGTH} characters.</p>
    </Modal>
  </div>
);

export const DiscardChangesDialog: React.FC<{ open: boolean; onClose: () => void; onConfirm: () => void }> = ({ open, onClose, onConfirm }) => (
  <Modal
    open={open}
    onClose={onClose}
    widthClassName="max-w-md"
    title="Discard unsaved changes?"
    footer={
      <>
        <Button variant="secondary" onClick={onClose}>
          Keep editing
        </Button>
        <Button onClick={onConfirm}>Discard changes</Button>
      </>
    }
  >
    <p className={TEXT}>The header will return to the last saved values.</p>
  </Modal>
);

export function BulkDeleteLinesConfirmModal(props: { count: number; busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Modal
      open
      onClose={() => !props.busy && props.onCancel()}
      widthClassName="max-w-md"
      title={`Delete ${props.count} cable lines?`}
      footer={
        <>
          <Button variant="secondary" disabled={props.busy} onClick={props.onCancel}>
            Cancel
          </Button>
          <Button className={DANGER} disabled={props.busy} onClick={props.onConfirm}>
            {props.busy ? 'Deleting…' : `Delete ${props.count} lines`}
          </Button>
        </>
      }
    >
      <p className={TEXT}>Delete {props.count} cable lines? This cannot be undone.</p>
    </Modal>
  );
}

export const MissingInformationDialog: React.FC<{ open: boolean; items: InquirySubmitMissingItem[]; onClose: () => void }> = ({ open, items, onClose }) => (
  <Modal open={open} onClose={onClose} widthClassName="max-w-md" title="Missing Information" footer={<Button onClick={onClose}>Got It</Button>}>
    <p className={TEXT}>Please resolve the following required items before submitting this inquiry:</p>
    <ul className="space-y-3 text-[14px]">
      {items.map((item) => (
        <li key={item.code} className="flex items-start gap-2.5">
          <span aria-hidden className="mt-px h-5 w-5 shrink-0 rounded-full border-2 border-line-strong bg-white" />
          <div className="min-w-0 break-words">
            <p className="font-semibold text-ink">{item.label}</p>
            {item.detail && <p className="text-[13px] text-muted">{item.detail}</p>}
          </div>
        </li>
      ))}
    </ul>
  </Modal>
);

export const SubmitInquiryDialog: React.FC<{
  open: boolean;
  noun: string;
  reference: string;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}> = ({ open, noun, reference, submitting, onClose, onConfirm }) => (
  <Modal
    open={open}
    onClose={() => !submitting && onClose()}
    widthClassName="max-w-md"
    title={noun === 'Quotation' ? 'Submit Quotation' : 'Submit Commercial Inquiry'}
    footer={
      <>
        <Button variant="secondary" disabled={submitting} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={submitting} onClick={onConfirm}>
          {submitting ? 'Submitting…' : 'Confirm Submit'}
        </Button>
      </>
    }
  >
    <p className={TEXT}>
      Are you sure you want to submit {noun.toLowerCase()} <strong className="font-semibold text-ink">{reference}</strong>? Submitting will lock the
      configuration and send it for technical and commercial evaluation.
    </p>
  </Modal>
);
