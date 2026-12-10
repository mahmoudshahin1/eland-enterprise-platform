import React, { useEffect, useState } from 'react';
import { CheckCircle2, Send } from 'lucide-react';
import { Modal } from '../../../ui/Modal';
import { Field, Input, Textarea } from '../../../ui/Form';
import { Button } from '../../../ui/Button';
import {
  ConfiguratorApiError,
  sendToTechnicalOffice,
  type TechnicalOfficeRequestDto,
} from '../../../../api/cableConfiguratorApi';
import type { ConfiguratorSelections } from '../../../../domain/cableConfigurator/cableConfiguratorFields';

/** "Send to Technical Office": requester details (legacy limits 80 / 120 / 120 / 2000), then the TCR confirmation. */

export interface SendToTechnicalOfficeDialogProps {
  open: boolean;
  onClose: () => void;
  inquiryId: string;
  selections: ConfiguratorSelections;
  construction: string;
  /** The configuration matches a catalog cable but a custom one is wanted. */
  requestAnyway: boolean;
  defaults: { name: string; email: string; company: string };
  token: string | null | undefined;
  onSent: (request: TechnicalOfficeRequestDto) => void;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SendToTechnicalOfficeDialog: React.FC<SendToTechnicalOfficeDialogProps> = ({
  open,
  onClose,
  inquiryId,
  selections,
  construction,
  requestAnyway,
  defaults,
  token,
  onSent,
}) => {
  const [name, setName] = useState(defaults.name);
  const [email, setEmail] = useState(defaults.email);
  const [company, setCompany] = useState(defaults.company);
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<TechnicalOfficeRequestDto | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(defaults.name);
    setEmail(defaults.email);
    setCompany(defaults.company);
    setNotes('');
    setErrors({});
    setFailure(null);
    setSent(null);
  }, [open, defaults.name, defaults.email, defaults.company]);

  const submit = async () => {
    const local: Record<string, string> = {};
    if (!name.trim()) local.requesterName = 'Requester Name is required.';
    if (!EMAIL.test(email.trim())) local.requesterEmail = 'Requester Email must be a valid e-mail address.';
    if (!company.trim()) local.company = 'Client / Company Name is required.';
    setErrors(local);
    setFailure(null);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const request = await sendToTechnicalOffice(
        inquiryId,
        { selections, requesterName: name, requesterEmail: email, company, notes: notes || undefined, requestAnyway },
        token
      );
      setSent(request);
    } catch (err) {
      if (err instanceof ConfiguratorApiError) {
        setErrors(err.fieldErrors);
        setFailure(err.message);
      } else {
        setFailure(err instanceof Error ? err.message : 'The request could not be sent.');
      }
    } finally {
      setBusy(false);
    }
  };

  const finish = () => {
    if (sent) onSent(sent);
    onClose();
  };

  if (sent) {
    return (
      <Modal open={open} onClose={finish} title="Send to Technical Office" widthClassName="max-w-lg" footer={<Button onClick={finish}>Done</Button>}>
        <div className="flex items-start gap-3">
          <CheckCircle2 className="h-5 w-5 text-success-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-bold text-slate-900">Technical request submitted</p>
            <p className="text-[13px] text-slate-600">
              The Technical Office has been notified. You get a notification and an e-mail when the cable is created.
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
          <dt className="text-slate-500">Request number</dt>
          <dd className="font-mono font-semibold tabular-nums text-slate-900">{sent.requestNumber}</dd>
          <dt className="text-slate-500">Status</dt>
          <dd className="text-slate-900">{sent.status}</dd>
          <dt className="text-slate-500">Inquiry line</dt>
          <dd className="tabular-nums text-slate-900">Line {sent.lineNumber}</dd>
        </dl>
        <p className="text-xs font-mono p-2.5 rounded-none bg-slate-50 border border-slate-200 text-slate-800">{sent.construction}</p>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send to Technical Office"
      widthClassName="max-w-xl"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button size="sm" leadingIcon={Send} onClick={() => void submit()} disabled={busy}>
            {busy ? 'Submitting…' : 'Submit to Technical Office'}
          </Button>
        </>
      }
    >
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Technical construction</p>
        <p className="text-xs font-mono p-2.5 rounded-none bg-slate-50 border border-slate-200 text-slate-800">{construction}</p>
        {requestAnyway && (
          <p className="mt-1.5 text-[11px] text-warning-700">
            An approved catalog cable matches this configuration; this sends a custom cable request anyway.
          </p>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
        <Field label="Requester Name" required error={errors.requesterName} htmlFor="tor-name">
          <Input id="tor-name" className="h-9 text-[13px]" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Requester Email" required error={errors.requesterEmail} htmlFor="tor-email">
          <Input id="tor-email" type="email" className="h-9 text-[13px]" value={email} maxLength={120} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Client / Company Name" required error={errors.company} htmlFor="tor-company" className="sm:col-span-2">
          <Input id="tor-company" className="h-9 text-[13px]" value={company} maxLength={120} onChange={(e) => setCompany(e.target.value)} />
        </Field>
        <Field
          label="Project & Engineering Notes"
          hint="Installation conditions (duct, direct buried, tray), required tests, drum lengths or project specification."
          htmlFor="tor-notes"
          className="sm:col-span-2"
        >
          <Textarea id="tor-notes" rows={3} className="text-[13px]" value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} />
        </Field>
      </div>
      {failure && <p className="text-[12px] text-error-600">{failure}</p>}
    </Modal>
  );
};
