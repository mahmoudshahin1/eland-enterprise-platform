import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import {
  CUSTOMER_DECISION_LABEL,
  CUSTOMER_REPLY_FILE_ACCEPT,
  cairoToday,
  customerReplyFileRefusal, customerReplyLabel,
  parseCustomerReplyInput,
  type CustomerDecision,
} from '../../domain/customerDecisionOnBehalf';
import type { CustomerReplyForm } from './useCustomerReply';

const CHOICES: CustomerDecision[] = ['ACCEPT', 'REJECT', 'CLARIFICATION'];

const HINT: Record<CustomerDecision, string> = {
  ACCEPT: "You can approve the offer without waiting for the customer. Add the customer's PO or reference number if you have it. The draft Sales Order is prepared, and you can then create the Sales Order.",
  REJECT: 'Enter the reason the customer gave. You can then close the quotation as lost.',
  CLARIFICATION: 'Enter what the customer asks. The offer stays open for their final reply.',
};

const emptyForm = (decision: CustomerDecision): CustomerReplyForm => ({ decision, customerReference: '', customerDecisionDate: cairoToday(), reason: '', file: null });

/**
 * B2: Sales records the answer to the issued offer on the customer's behalf (the customer answered by e-mail, letter or
 * purchase order, or Sales approves without waiting for them). The fields mirror the server's rules (parseCustomerReplyInput).
 */
export const CustomerReplyDialog: React.FC<{
  open: boolean;
  /** The choice the window opens on (Accepted when left out); every choice stays open to the user. */
  startWith?: CustomerDecision;
  vipCustomer?: boolean;
  busy: boolean;
  /** The server's refusal of the last try. */
  error: string | null;
  onClose: () => void;
  onSubmit: (form: CustomerReplyForm) => Promise<boolean>;
}> = ({ open, startWith = 'ACCEPT', vipCustomer, busy, error, onClose, onSubmit }) => {
  const [form, setForm] = useState<CustomerReplyForm>(() => emptyForm(startWith));
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm(emptyForm(startWith));
      setProblem(null);
    }
  }, [open, startWith]);
  const set = (patch: Partial<CustomerReplyForm>) => {
    setProblem(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  /** The file is checked before anything is uploaded (type and 8 MB); the server checks it again. */
  const pickFile = (file: File | null) => {
    const refusal = file ? customerReplyFileRefusal({ fileName: file.name, byteSize: file.size }) : null;
    setForm((f) => ({ ...f, file: refusal ? null : file }));
    setProblem(refusal);
  };

  const submit = async () => {
    const parsed = parseCustomerReplyInput(form, cairoToday());
    if (parsed.ok === false) {
      setProblem(parsed.message);
      return;
    }
    const fileRefusal = form.file ? customerReplyFileRefusal({ fileName: form.file.name, byteSize: form.file.size }) : null;
    if (fileRefusal) {
      setProblem(fileRefusal);
      return;
    }
    if (await onSubmit(form)) onClose();
  };

  const isAccept = form.decision === 'ACCEPT';
  const shownError = problem ?? error;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={startWith === 'ACCEPT' ? customerReplyLabel(vipCustomer) : 'Record a refusal or a question'}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <button type="button" className="eq-btn" onClick={() => void submit()} disabled={busy} data-testid="customer-reply-save">
            {busy ? 'Saving…' : 'Record reply'}
          </button>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <p className="text-[14px] text-muted">Recorded on behalf of the customer, with your name and the time, in the quotation's history.</p>
      <fieldset className="space-y-2 text-[14px]">
        <legend className="mb-1.5 text-[13px] font-semibold text-ink">The customer</legend>
        {CHOICES.map((d) => (
          <label key={d} className="flex items-center gap-2">
            <input type="radio" name="customer-reply-decision" value={d} checked={form.decision === d} onChange={() => set({ decision: d })} data-testid={`customer-reply-${d.toLowerCase()}`} />
            {CUSTOMER_DECISION_LABEL[d]}
          </label>
        ))}
      </fieldset>
      <p className="rounded-field bg-brand-50 px-3.5 py-2.5 text-[13px] text-ink">{HINT[form.decision]}</p>
      {isAccept && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="eq-label">
            PO / reference number (optional)
            <input className="eq-input w-full" value={form.customerReference} maxLength={100} onChange={(e) => set({ customerReference: e.target.value })} data-testid="customer-reply-reference" />
          </label>
          <label className="eq-label">
            Date
            <input type="date" className="eq-input w-full" value={form.customerDecisionDate} max={cairoToday()} onChange={(e) => set({ customerDecisionDate: e.target.value })} data-testid="customer-reply-date" />
          </label>
        </div>
      )}
      <label className="eq-label">
        {form.decision === 'ACCEPT' ? 'Note (optional)' : form.decision === 'REJECT' ? 'Reason' : 'What the customer asks'}
        <textarea className="eq-input h-auto w-full" rows={3} maxLength={2000} value={form.reason} onChange={(e) => set({ reason: e.target.value })} data-testid="customer-reply-reason" />
      </label>
      <label className="eq-label">
        {isAccept ? "Customer's written acceptance (optional)" : "Customer's letter (optional)"}
        <input
          type="file"
          accept={CUSTOMER_REPLY_FILE_ACCEPT}
          className="block w-full text-[13px] font-normal"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          data-testid="customer-reply-file"
        />
        <span className="block text-[13px] font-normal text-muted">PDF, PNG, JPG, Word, Excel, MSG or EML, up to 8 MB.</span>
      </label>
      {shownError && (
        <p className="rounded-field border border-red-200 bg-error-50 px-3.5 py-2.5 text-[14px] text-error-600" role="alert">
          {shownError}
        </p>
      )}
    </Modal>
  );
};
