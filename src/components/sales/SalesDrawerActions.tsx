import React from 'react';
import type { SalesAction } from '../../domain/salesWorkbench';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

export type ReasonAction = Extract<SalesAction, 'mark_lost' | 'return_to_costing' | 'return_to_technical_office'>;

const REASON: Record<ReasonAction, { title: string; hint: string; confirm: string }> = {
  mark_lost: { title: 'Mark lost', hint: 'Closes the inquiry (price, delivery, competitor…). A reason is required.', confirm: 'Confirm lost' },
  return_to_costing: { title: 'Send back to Costing', hint: 'The cost looks wrong or is missing something. A reason is required.', confirm: 'Confirm return to Costing' },
  return_to_technical_office: { title: 'Send back to Technical Office', hint: 'The cable design needs a change. A reason is required.', confirm: 'Confirm return to Technical Office' },
};

export interface MoreActionItem {
  key: string;
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: 'danger';
  hidden?: boolean;
}

/** The actions a reason step belongs to, with the words the step itself repeats. */
export const reasonAction = (action: ReasonAction, onClick: () => void, hidden: boolean, disabled: boolean): MoreActionItem => ({
  key: action,
  label: REASON[action].title,
  hint: REASON[action].hint,
  tone: 'danger',
  hidden,
  disabled,
  onClick,
});

/** "Other actions": the steps used less often, each with a line on when to use it (rc8). */
export const SalesMoreActions: React.FC<{ items: MoreActionItem[] }> = ({ items }) => (
  <section aria-label="Other actions" data-testid="sales-more-actions">
    <h2 className="eq-h2 mb-2.5">Other actions</h2>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items
        .filter((i) => !i.hidden)
        .map((i) => (
          <button key={i.key} type="button" onClick={i.onClick} disabled={i.disabled} className="eq-panel eq-lift flex flex-col items-start gap-1 px-4 py-3.5 text-start disabled:cursor-not-allowed disabled:opacity-55">
            <span className={`text-[14px] font-semibold ${i.tone === 'danger' ? 'text-accent-700' : 'text-brand-500'}`}>{i.label}</span>
            <span className="text-[13px] text-muted">{i.hint}</span>
          </button>
        ))}
    </div>
  </section>
);

interface StepProps {
  text: string;
  onText: (text: string) => void;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

/** One question with a required text: the reason of a step, or the message the customer reads. */
const TextStep: React.FC<StepProps & { title: string; hint?: string; label: string; placeholder?: string; confirm: string; danger?: boolean }> = ({
  title,
  hint,
  label,
  placeholder,
  confirm,
  danger = false,
  text,
  onText,
  busy,
  error,
  onCancel,
  onConfirm,
}) => (
  <Modal
    open
    onClose={onCancel}
    title={title}
    footer={
      <>
        <Button variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant={danger ? 'accent' : 'primary'} disabled={busy || !text.trim()} onClick={onConfirm}>
          {confirm}
        </Button>
      </>
    }
  >
    {hint && <p className="text-[14px] text-muted">{hint}</p>}
    <label className="eq-label">
      {label}
      <textarea className="eq-input" rows={4} value={text} placeholder={placeholder} onChange={(e) => onText(e.target.value)} />
    </label>
    {error && (
      <p role="alert" className="text-[13px] text-error-600">
        {error}
      </p>
    )}
  </Modal>
);

export const ReasonStep: React.FC<StepProps & { action: ReasonAction }> = ({ action, ...step }) => (
  <TextStep {...step} title={REASON[action].title} hint={REASON[action].hint} label="Reason (required)" confirm={REASON[action].confirm} danger />
);

export const ReturnToCustomerStep: React.FC<StepProps> = (step) => (
  <TextStep
    {...step}
    title="Return quotation to customer"
    label="Message / reason for customer (required)"
    placeholder="Explain what the customer should review or update…"
    confirm="Confirm — Return to Customer"
  />
);
