import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import {
  CUSTOMER_DECISION_LABEL,
  CUSTOMER_REPLY_FILE_ACCEPT,
  cairoToday,
  customerReplyFileRefusal,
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

const emptyForm = (): CustomerReplyForm => ({ decision: 'ACCEPT', customerReference: '', customerDecisionDate: cairoToday(), reason: '', file: null });

/**
 * B2: Sales records the answer to the issued offer on the customer's behalf (the customer answered by e-mail, letter or
 * purchase order, or Sales approves without waiting for them). The fields mirror the server's rules (parseCustomerReplyInput).
 */
export const CustomerReplyDialog: React.FC<{
  open: boolean;
  busy: boolean;
  /** The server's refusal of the last try. */
  error: string | null;
  onClose: () => void;
  onSubmit: (form: CustomerReplyForm) => Promise<boolean>;
}> = ({ open, busy, error, onClose, onSubmit }) => {
  const [form, setForm] = useState<CustomerReplyForm>(emptyForm);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setForm(emptyForm());
      setProblem(null);
    }
  }, [open]);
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
      title="Record customer reply"
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="eq-btn" onClick={() => void submit()} disabled={busy} data-testid="customer-reply-save">
            {busy ? 'Saving…' : 'Record reply'}
          </button>
        </div>
      }
    >
      <p className="text-[13px] text-slate-600">Recorded on behalf of the customer, with your name and the time, in the quotation's history.</p>
      <fieldset className="space-y-1.5 text-[13px]">
        <legend className="mb-1 font-semibold text-slate-800">The customer</legend>
        {CHOICES.map((d) => (
          <label key={d} className="flex items-center gap-2">
            <input type="radio" name="customer-reply-decision" value={d} checked={form.decision === d} onChange={() => set({ decision: d })} data-testid={`customer-reply-${d.toLowerCase()}`} />
            {CUSTOMER_DECISION_LABEL[d]}
          </label>
        ))}
      </fieldset>
      <p className="text-[12px] text-slate-600">{HINT[form.decision]}</p>
      {isAccept && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-[13px]">
            PO / reference number (optional)
            <input className="mt-1 w-full border border-[#ccdcec] px-2 py-1.5" value={form.customerReference} maxLength={100} onChange={(e) => set({ customerReference: e.target.value })} data-testid="customer-reply-reference" />
          </label>
          <label className="block text-[13px]">
            Date
            <input type="date" className="mt-1 w-full border border-[#ccdcec] px-2 py-1.5" value={form.customerDecisionDate} max={cairoToday()} onChange={(e) => set({ customerDecisionDate: e.target.value })} data-testid="customer-reply-date" />
          </label>
        </div>
      )}
      <label className="block text-[13px]">
        {form.decision === 'ACCEPT' ? 'Note (optional)' : form.decision === 'REJECT' ? 'Reason' : 'What the customer asks'}
        <textarea className="mt-1 w-full border border-[#ccdcec] px-2 py-1.5" rows={3} maxLength={2000} value={form.reason} onChange={(e) => set({ reason: e.target.value })} data-testid="customer-reply-reason" />
      </label>
      <label className="block text-[13px]">
        {isAccept ? "Customer's written acceptance (optional)" : "Customer's letter (optional)"}
        <input
          type="file"
          accept={CUSTOMER_REPLY_FILE_ACCEPT}
          className="mt-1 block w-full text-[13px]"
          onChange={(e) => pickFile(e.target.files?.[0] ?? null)}
          data-testid="customer-reply-file"
        />
        <span className="mt-0.5 block text-[12px] text-slate-500">PDF, PNG, JPG, Word, Excel, MSG or EML, up to 8 MB.</span>
      </label>
      {shownError && (
        <p className="border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700" role="alert">
          {shownError}
        </p>
      )}
    </Modal>
  );
};
