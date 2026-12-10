import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Save, Send } from 'lucide-react';
import { SALES_ORDER_FORM_FIELDS, type SalesOrderFormSection } from '../../domain/salesOrderFormDetails';

/**
 * Sales Order form (View Order modal). Sales fills in the fields the system does not derive, then approves the
 * document; the customer then receives the final Sales Order PDF by e-mail and a portal notice. Customers see the
 * document stage only.
 */

interface Props {
  orderId: string;
  soNumber: string;
  isCustomer: boolean;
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
  const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; details?: { problems?: string[] } };
  if (!res.ok) throw new Error(data.details?.problems?.join(' ') || data.error || `Request failed (${res.status})`);
  return data;
}

export const SalesOrderFormPanel: React.FC<Props> = ({
  orderId,
  soNumber,
  isCustomer,
  confirmed,
  formDetails,
  documentApprovedAt,
  token,
  onChanged,
}) => {
  const [values, setValues] = useState<Record<string, string>>(formDetails);
  const [busy, setBusy] = useState<'save' | 'approve' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmApprove, setConfirmApprove] = useState(false);
  useEffect(() => setValues(formDetails), [formDetails]);

  const approved = Boolean(documentApprovedAt);
  const stage = (
    <div
      data-testid="sales-order-document-stage"
      className={`flex items-center gap-2 rounded-none border px-3 py-2 text-xs font-semibold ${
        approved
          ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
          : 'border-amber-200 bg-amber-50 text-amber-800'
      }`}
    >
      {approved ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
      {approved
        ? `Sales Order document approved on ${formatDate(documentApprovedAt as string)}${isCustomer ? '' : ' and sent to the customer'}.`
        : isCustomer
          ? 'Preliminary Sales Order. Sales will complete and approve it; the final PDF will be e-mailed to you.'
          : 'Preliminary. Complete the form, then approve to e-mail the final Sales Order PDF to the customer.'}
    </div>
  );

  if (isCustomer) return stage;

  const readOnly = approved || busy !== null;
  const save = async () => {
    if (!token) return;
    setBusy('save');
    setError(null);
    try {
      await callApi(token, `/api/sales-orders/${encodeURIComponent(orderId)}/form-details`, 'PUT', values);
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
      await callApi(token, `/api/sales-orders/${encodeURIComponent(orderId)}/form-details`, 'PUT', values);
      const data = await callApi(token, `/api/sales-orders/${encodeURIComponent(orderId)}/approve-document`, 'POST');
      setConfirmApprove(false);
      onChanged(data.message || `Sales Order ${soNumber} approved and sent to the customer.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The Sales Order could not be approved.');
    } finally {
      setBusy(null);
    }
  };

  const sections = (Object.keys(SECTION_TITLES) as SalesOrderFormSection[]).map((section) => ({
    section,
    fields: SALES_ORDER_FORM_FIELDS.filter((f) => f.section === section),
  }));

  return (
    <div data-testid="sales-order-form-panel" className="space-y-3">
      <h3 className="text-xs font-extrabold text-slate-900 uppercase tracking-wider">Sales Order Form</h3>
      {stage}
      {sections.map(({ section, fields }) => (
        <div key={section}>
          <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-500">{SECTION_TITLES[section]}</div>
          <div className={`grid gap-2 ${section === 'remarks' ? 'grid-cols-1' : 'grid-cols-2 md:grid-cols-4'}`}>
            {fields.map((field) => {
              const common = {
                id: `so-form-${field.key}`,
                value: values[field.key] ?? '',
                disabled: readOnly,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  setValues((prev) => ({ ...prev, [field.key]: e.target.value })),
                className:
                  'w-full rounded-none border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900 disabled:bg-slate-100 disabled:text-slate-500',
              };
              return (
                <label key={field.key} htmlFor={common.id} className="block">
                  <span className="mb-0.5 block text-[10px] font-semibold text-slate-600">{field.label}</span>
                  {field.kind === 'longText' ? (
                    <textarea {...common} rows={2} maxLength={1000} />
                  ) : (
                    <input
                      {...common}
                      type={field.kind === 'date' ? 'date' : field.kind === 'text' ? 'text' : 'number'}
                      min={field.kind === 'percent' || field.kind === 'number' ? 0 : undefined}
                      max={field.kind === 'percent' ? 100 : undefined}
                      step="any"
                      maxLength={field.kind === 'text' ? 120 : undefined}
                    />
                  )}
                </label>
              );
            })}
          </div>
        </div>
      ))}
      {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
      {!approved && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {confirmApprove ? (
            <>
              <span className="text-xs text-slate-600">
                Approve {soNumber} and e-mail the final PDF to the customer? This cannot be undone.
              </span>
              <button
                type="button"
                onClick={() => setConfirmApprove(false)}
                disabled={busy !== null}
                className="rounded-none border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="sales-order-approve-confirm"
                onClick={() => void approve()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-none bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                {busy === 'approve' ? 'Sending…' : 'Confirm & Send'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="sales-order-form-save"
                onClick={() => void save()}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-none border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                {busy === 'save' ? 'Saving…' : 'Save Form'}
              </button>
              <button
                type="button"
                data-testid="sales-order-approve"
                onClick={() => setConfirmApprove(true)}
                disabled={busy !== null || !confirmed}
                title={confirmed ? undefined : 'Create (confirm) the Sales Order first.'}
                className="inline-flex items-center gap-1.5 rounded-none bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                Approve & Send to Customer
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
