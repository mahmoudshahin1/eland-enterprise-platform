import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Send, TriangleAlert } from 'lucide-react';
import { SALES_ORDER_FORM_FIELDS, type SalesOrderFormSection } from '../../domain/salesOrderFormDetails';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Field, Input, Textarea } from '../ui/Form';
import { FormGroup } from '../ui/FormGroup';
import { Modal } from '../ui/Modal';

/**
 * Sales Order form. On the staff's order page it is a card with the document's stage and a window with the form: Sales
 * fills in the fields the system does not derive, then approves the document; the customer then receives the final Sales
 * Order PDF by e-mail and a portal notice. Staff who may not change orders read the form. Customers see the document
 * stage only.
 */

interface Props {
  orderId: string;
  soNumber: string;
  isCustomer: boolean;
  /** Staff only: may this user save the form and approve the document (the server's rule)? Otherwise it is read-only. */
  canEdit?: boolean;
  /** Shown under the window's title. */
  customerName?: string;
  /** Only a confirmed order can be approved. */
  confirmed: boolean;
  formDetails: Record<string, string>;
  documentApprovedAt: string | null;
  token: string | null;
  onChanged: (message: string) => void;
}

const SECTION_TITLES: Record<SalesOrderFormSection, string> = {
  header: 'Order Details',
  customer: 'Customer & Delivery',
  commercial: 'Commercial Terms',
  remarks: 'Remarks',
};

const formatDate = (value: string) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toISOString().slice(0, 10);
};

async function callApi(token: string, path: string, method: 'PUT' | 'POST', body?: unknown) {
  const res = await fetch(path, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; warnings?: string[]; details?: { problems?: string[] } };
  if (!res.ok) throw new Error(data.details?.problems?.join(' ') || data.error || `Request failed (${res.status})`);
  return data;
}

const SECTIONS = (Object.keys(SECTION_TITLES) as SalesOrderFormSection[]).map((section) => ({
  section,
  fields: SALES_ORDER_FORM_FIELDS.filter((f) => f.section === section),
}));

/** The same form whatever its empty fields: two objects with this text hold the same answers. */
const contentOf = (form: Record<string, string>) => JSON.stringify(SALES_ORDER_FORM_FIELDS.map((f) => form[f.key] ?? ''));

const Stage: React.FC<{ approved: boolean; children: React.ReactNode }> = ({ approved, children }) => (
  <div
    data-testid="sales-order-document-stage"
    className={`flex items-start gap-2 rounded-field px-3 py-2.5 text-[13px] font-semibold ${approved ? 'bg-success-50 text-success-600' : 'bg-near-tint text-near'}`}
  >
    {approved ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}
    <span className="min-w-0">{children}</span>
  </div>
);

export const SalesOrderFormPanel: React.FC<Props> = (props) => {
  const approvedOn = props.documentApprovedAt ? formatDate(props.documentApprovedAt) : null;
  if (!props.isCustomer) return <StaffForm {...props} approvedOn={approvedOn} />;
  return (
    <Stage approved={approvedOn !== null}>
      {approvedOn
        ? `Sales Order document approved on ${approvedOn}.`
        : 'Preliminary Sales Order. Sales will complete and approve it; the final PDF will be e-mailed to you.'}
    </Stage>
  );
};

const StaffForm: React.FC<Props & { approvedOn: string | null }> = ({
  orderId,
  soNumber,
  canEdit = true,
  customerName,
  confirmed,
  formDetails,
  approvedOn,
  token,
  onChanged,
}) => {
  const [values, setValues] = useState<Record<string, string>>(formDetails);
  const [busy, setBusy] = useState<'save' | 'approve' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmApprove, setConfirmApprove] = useState(false);
  // Only new content from the server replaces what is typed: the order also reloads for changes that are not this form's.
  const saved = contentOf(formDetails);
  const [lastSaved, setLastSaved] = useState(saved);
  useEffect(() => {
    if (saved === lastSaved) return;
    setLastSaved(saved);
    setValues(formDetails);
  }, [saved, lastSaved, formDetails]);

  const approved = approvedOn !== null;
  const editable = canEdit && !approved;
  const unsaved = editable && contentOf(values) !== saved;
  const formPath = `/api/sales-orders/${encodeURIComponent(orderId)}/form-details`;

  const save = async () => {
    if (!token) return;
    setBusy('save');
    setError(null);
    try {
      await callApi(token, formPath, 'PUT', values);
      setOpen(false);
      onChanged(`Sales Order ${soNumber} form saved.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The form could not be saved.');
    } finally {
      setBusy(null);
    }
  };
  const approve = async () => {
    if (!token) return;
    setBusy('approve');
    setError(null);
    try {
      await callApi(token, formPath, 'PUT', values);
      const data = await callApi(token, `/api/sales-orders/${encodeURIComponent(orderId)}/approve-document`, 'POST');
      setConfirmApprove(false);
      setOpen(false);
      // The server approves even when the e-mail then fails, and says so only in its warnings.
      const notSent = data.warnings?.some((w) => w.startsWith('notification failed'));
      onChanged(
        notSent
          ? `Sales Order ${soNumber} is approved, but the e-mail to the customer did not go out. Send them the PDF yourself.`
          : data.message || `Sales Order ${soNumber} approved and sent to the customer.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Sales Order could not be approved.');
    } finally {
      setBusy(null);
    }
  };

  const stageText = approved
    ? `Sales Order document approved on ${approvedOn} and sent to the customer.`
    : canEdit
      ? 'Preliminary. Complete the form, then approve to e-mail the final Sales Order PDF to the customer.'
      : 'Preliminary. Sales completes the form and approves it for the customer.';
  const stage = <Stage approved={approved}>{stageText}</Stage>;
  const stageBadge = <Badge tone={approved ? 'success' : 'near'}>{approved ? 'Approved' : 'Preliminary'}</Badge>;
  const errorLine = error && (
    <p role="alert" className="rounded-field bg-error-50 px-3 py-2 text-[13px] font-semibold text-error-600">
      {error}
    </p>
  );

  return (
    <Card
      title="Sales Order Form"
      action={stageBadge}
      data-testid="sales-order-form-panel"
    >
      <div className="space-y-3">
        {stage}
        {unsaved && !open && <p className="text-[13px] font-semibold text-near">You have changes that are not saved yet.</p>}
        <Button variant="secondary" block data-testid="sales-order-form-open" onClick={() => setOpen(true)}>
          {editable ? 'Fill in the form' : 'View the form'}
        </Button>
      </div>

      <Modal
        open={open}
        onClose={() => busy === null && setOpen(false)}
        title={
          <>
            Sales Order Form
            <span className="mt-0.5 block text-[13px] font-normal text-muted">{[soNumber, customerName].filter(Boolean).join(' · ')}</span>
            <span className="mt-1.5 flex">{stageBadge}</span>
          </>
        }
        widthClassName="max-w-[1180px]"
        footer={
          editable ? (
            <>
              <Button
                leadingIcon={Send}
                data-testid="sales-order-approve"
                onClick={() => {
                  setError(null);
                  setConfirmApprove(true);
                }}
                disabled={busy !== null || !confirmed}
              >
                Approve &amp; Send to Customer
              </Button>
              <Button variant="secondary" data-testid="sales-order-form-save" onClick={() => void save()} disabled={busy !== null}>
                {busy === 'save' ? 'Saving…' : 'Save Form'}
              </Button>
            </>
          ) : undefined
        }
      >
        {approved ? (
          stage
        ) : (
          <div data-testid="sales-order-document-stage" className="flex items-start gap-3 rounded-panel bg-near-tint px-[18px] py-3.5 text-[14px] text-ink">
            <TriangleAlert className="mt-0.5 h-[18px] w-[18px] shrink-0 text-near" aria-hidden />
            <p>{stageText}</p>
          </div>
        )}
        {editable && !confirmed && <p className="text-[13px] text-muted">Create (confirm) the Sales Order first. Then you can approve its document.</p>}
        {!confirmApprove && errorLine}
        <fieldset disabled={!editable || busy !== null} className="min-w-0 space-y-[22px] pt-2.5">
        {SECTIONS.map(({ section, fields }) => (
          <FormGroup key={section} title={SECTION_TITLES[section]}>
            <div className={`grid gap-x-4 gap-y-3.5 ${section === 'remarks' ? '' : 'sm:grid-cols-2'}`}>
              {fields.map((field) => {
                const common = {
                  id: `so-form-${field.key}`,
                  value: values[field.key] ?? '',
                  onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
                    const { value } = e.target;
                    setValues((prev) => ({ ...prev, [field.key]: value }));
                  },
                };
                return (
                  <Field key={field.key} label={field.label} htmlFor={common.id}>
                    {field.kind === 'longText' ? (
                      <Textarea {...common} rows={2} maxLength={1000} />
                    ) : (
                      <Input
                        {...common}
                        type={field.kind === 'date' ? 'date' : field.kind === 'text' ? 'text' : 'number'}
                        min={field.kind === 'percent' || field.kind === 'number' ? 0 : undefined}
                        max={field.kind === 'percent' ? 100 : undefined}
                        step="any"
                        maxLength={field.kind === 'text' ? 120 : undefined}
                      />
                    )}
                  </Field>
                );
              })}
            </div>
          </FormGroup>
        ))}
        </fieldset>
      </Modal>

      <Modal
        open={open && confirmApprove}
        onClose={() => busy === null && setConfirmApprove(false)}
        title="Approve & Send to Customer"
        widthClassName="max-w-[500px]"
        footer={
          <>
            <Button leadingIcon={Send} data-testid="sales-order-approve-confirm" onClick={() => void approve()} disabled={busy !== null}>
              {busy === 'approve' ? 'Sending…' : 'Confirm & Send'}
            </Button>
            <Button variant="secondary" onClick={() => setConfirmApprove(false)} disabled={busy !== null}>
              Cancel
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink">Approve {soNumber} and e-mail the final PDF to the customer? This cannot be undone.</p>
        {errorLine}
      </Modal>
    </Card>
  );
};
