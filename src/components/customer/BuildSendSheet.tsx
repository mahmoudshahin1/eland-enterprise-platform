import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { customerInquiryDetailPath } from '../../app/shellRoutes';
import { autoFillTotal, evaluateLengthPlan } from '../../domain/orderLengthPlan';
import { Button, Modal } from '../ui';
import { QtyPlanText, type DesignPick } from './BuildLineQuantity';

export interface SendForm {
  name: string;
  email: string;
  company: string;
  requiredBy: string;
  notes: string;
  file: File | null;
}

/** All new designs in one request to the Technical Office, then the numbers of what was sent. */
export function SendToTechnicalOfficeSheet({
  designs,
  setDesigns,
  targetLabel,
  defaults,
  onClose,
  onSend,
}: {
  designs: DesignPick[];
  setDesigns: React.Dispatch<React.SetStateAction<DesignPick[]>>;
  targetLabel: string | null;
  defaults: { name: string; email: string; company: string };
  onClose: () => void;
  onSend: (form: SendForm) => Promise<{ inquiryId: string; inquiryNumber: string; sent: string[] }>;
}) {
  const [form, setForm] = useState<SendForm>({ ...defaults, requiredBy: '', notes: '', file: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Once something is typed, only the buttons and the cross close the window with it: a press beside it must not lose the text.
  const typed = Boolean(form.requiredBy || form.notes || form.file) || form.name !== defaults.name || form.email !== defaults.email || form.company !== defaults.company;
  const [done, setDone] = useState<{ inquiryId: string; inquiryNumber: string; sent: string[] } | null>(null);
  const valid = useMemo(() => Boolean(form.name.trim() && form.email.trim() && form.company.trim() && designs.length > 0), [form, designs.length]);
  const plans = designs.map((d) => evaluateLengthPlan(d));
  const qtyBlocked = plans.some((p) => p.status !== 'TOTAL_ONLY' && p.status !== 'PLANNED');

  return (
    <Modal
      open
      onClose={() => {
        if (!busy) onClose();
      }}
      keepOnOutsidePress={typed && !done}
      title={done ? `${done.sent.length} request${done.sent.length === 1 ? '' : 's'} sent under ${done.inquiryNumber}` : 'Send to Technical Office'}
      widthClassName="max-w-4xl"
      footer={
        done ? (
          <>
            <Link to={customerInquiryDetailPath(done.inquiryId)} className="eq-btn2">
              Back to my inquiry
            </Link>
            <Button variant="secondary" onClick={onClose}>
              Build more cables
            </Button>
            <Link to="/customer/cable-requests" className="eq-btn">
              Track my request
            </Link>
          </>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Back to parameters
            </Button>
            <Button
              disabled={!valid || busy || qtyBlocked}
              title={qtyBlocked ? 'Fix the drum plan of the highlighted lines first.' : undefined}
              onClick={async () => {
                setBusy(true);
                setError(null);
                try {
                  setDone(await onSend(form));
                } catch (err) {
                  setError(err instanceof Error && err.message ? err.message : 'The request was not sent. Try again.');
                } finally {
                  setBusy(false);
                }
              }}
            >
              {busy ? 'Sending…' : `Send request with ${designs.length} cable${designs.length === 1 ? '' : 's'}`}
            </Button>
          </>
        )
      }
    >
      <div data-testid={done ? 'send-to-technical-office-done' : 'send-to-technical-office'}>
        {!done ? (
          <div className="space-y-4">
            {error && (
              <p role="alert" className="rounded-field bg-error-50 px-3 py-2 text-[14px] text-error-600">
                {error}
              </p>
            )}
            <p className="text-[14px]">
              Send all the cables that have no released match together. Each cable becomes its own request (TCR) under your inquiry, so each one is tracked and priced on its own.
            </p>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="eq-h2">Requested cables ({designs.length})</h3>
              <span className="text-[13px] text-muted">
                For inquiry <strong className="text-ink">{targetLabel || 'a new inquiry'}</strong>
              </span>
            </div>
            <div className="-mx-[22px] overflow-x-auto">
              <table className="eq-table min-w-[760px]">
                <thead>
                  <tr>
                    <th>Line</th>
                    <th>Requested cable (from parameters)</th>
                    <th>Total length (m)</th>
                    <th>Drums</th>
                    <th>Cutting (m)</th>
                    <th>Drum plan</th>
                    <th><span className="sr-only">Action</span></th>
                  </tr>
                </thead>
                <tbody>
                  {designs.map((d, i) => (
                    <tr key={d.id}>
                      <td>
                        <strong>L{i + 1}</strong>
                      </td>
                      <td>{d.construction}</td>
                      {(['totalM', 'drums', 'cutM'] as const).map((k) => (
                        <td key={k}>
                          <input
                            className="eq-input w-24 tabular-nums"
                            inputMode={k === 'drums' ? 'numeric' : 'decimal'}
                            value={d[k]}
                            placeholder={k === 'totalM' ? '' : 'optional'}
                            aria-label={`${k === 'totalM' ? 'Total length' : k === 'drums' ? 'Drums' : 'Cutting length'} L${i + 1}`}
                            onChange={(e) => setDesigns((prev) => prev.map((x) => (x.id === d.id ? autoFillTotal({ ...x, [k]: e.target.value }, k) : x)))}
                          />
                        </td>
                      ))}
                      <td className="min-w-[12rem]">
                        <QtyPlanText value={d} />
                      </td>
                      <td>
                        <button type="button" className="text-[13px] font-semibold text-error-600 hover:underline" onClick={() => setDesigns((p) => p.filter((x) => x.id !== d.id))}>
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button type="button" className="eq-link text-[13px]" onClick={onClose}>
              + Add another cable via parameters
            </button>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="eq-label">
                Requester name *
                <input className="eq-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </label>
              <label className="eq-label">
                Requester email *
                <input className="eq-input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </label>
              <label className="eq-label">
                Client / company name *
                <input className="eq-input" value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
              </label>
              <label className="eq-label">
                Required by
                <input className="eq-input" type="date" value={form.requiredBy} onChange={(e) => setForm({ ...form, requiredBy: e.target.value })} />
              </label>
            </div>
            <label className="eq-label">
              Project &amp; engineering notes
              <textarea
                className="eq-input"
                rows={4}
                placeholder="Installation (duct, direct buried, tray), required tests and standards, drum lengths…"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
              />
            </label>
            <label className="eq-label">
              Attach specification (optional)
              <input type="file" className="eq-input" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] || null })} />
            </label>
            <p className="rounded-field bg-tint px-3 py-2.5 text-[13px]">
              Each line becomes one request: Technical Office → Costing → Sales / Quotation → Sales order. A line is priced as soon as its cable is released, without waiting for the others.
            </p>
          </div>
        ) : (
          <p className="text-[14px]">
            {done.sent.join(', ') || 'No request could be sent.'} Follow them under <strong>Custom cable requests</strong>; you are notified when an engineer is assigned, if we need more
            information, and when the cable is ready.
          </p>
        )}
      </div>
    </Modal>
  );
}
