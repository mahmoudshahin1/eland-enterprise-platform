import React from 'react';
import type { FinanceImportResult, FinanceView } from '../../../services/crmModuleApiService';
import { Button, ErrorState, Field, Input, FormModal, Modal, Select, Table, TBody, Td, Th, THead, Tr } from '../../ui';
import { day, money } from './crmUi';

/** One customer's figures as Finance types them; the names are the ones the server reads. */
export const blankFigures = () => ({ customerCode: '', asOfDate: new Date().toISOString().slice(0, 10), currency: 'USD', creditLimit: '', creditUsed: '', openInvoices: '', overdueAmount: '', paymentTerms: '', note: '' });
export type Figures = ReturnType<typeof blankFigures>;

/** What the uploaded sheet holds, before anything of it is saved. */
export function CheckUploadDialog({ fileName, check, busy, error, onSave, onClose }: { fileName: string; check: FinanceImportResult; busy: boolean; error: string | null; onSave: () => void; onClose: () => void }) {
  return (
    <FormModal
      open
      onClose={onClose}
      title={`Check · ${fileName}`}
      widthClassName="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !check.valid} onClick={onSave}>Save {check.valid} rows</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <p className="text-[14px]"><strong>{check.valid}</strong> rows ready · <strong>{check.invalid}</strong> rows with problems. Nothing is saved until you confirm.</p>
      {check.invalid ? (
        <Table minWidth={420}>
          <THead><Tr><Th>Line</Th><Th>Customer code</Th><Th>Problem</Th></Tr></THead>
          <TBody>{check.results.filter((r) => !r.ok).map((r) => <Tr key={r.line}><Td>{r.line}</Td><Td>{r.customerCode || '—'}</Td><Td>{r.errors.join(' ')}</Td></Tr>)}</TBody>
        </Table>
      ) : null}
    </FormModal>
  );
}

export function EnterFiguresDialog({ form, customers, busy, error, onChange, onSave, onClose }: {
  form: Figures;
  customers: Array<{ id: string; code: string; name: string }>;
  busy: boolean;
  error: string | null;
  onChange: (form: Figures) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const amount = (key: 'creditLimit' | 'creditUsed' | 'openInvoices' | 'overdueAmount', label: string) => (
    <Field label={label} htmlFor={`figures-${key}`}><Input id={`figures-${key}`} inputMode="decimal" value={form[key]} onChange={(e) => onChange({ ...form, [key]: e.target.value })} /></Field>
  );
  return (
    <FormModal
      open
      onClose={onClose}
      title="Enter figures"
      widthClassName="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !form.customerCode} onClick={onSave}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorState title={error} /> : null}
        <section aria-label="Customer" className="space-y-2.5">
          <h3 className="eq-h2">Customer</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Customer" required htmlFor="figures-customer">
              <Select id="figures-customer" value={form.customerCode} onChange={(e) => onChange({ ...form, customerCode: e.target.value })}>
                <option value="">Choose…</option>
                {customers.map((r) => <option key={r.id} value={r.code}>{r.name} ({r.code})</option>)}
              </Select>
            </Field>
            <Field label="As of date" required htmlFor="figures-date"><Input id="figures-date" type="date" value={form.asOfDate} onChange={(e) => onChange({ ...form, asOfDate: e.target.value })} /></Field>
            <Field label="Currency" htmlFor="figures-currency"><Input id="figures-currency" value={form.currency} maxLength={3} onChange={(e) => onChange({ ...form, currency: e.target.value.toUpperCase() })} /></Field>
            <Field label="Payment terms" htmlFor="figures-terms"><Input id="figures-terms" value={form.paymentTerms} onChange={(e) => onChange({ ...form, paymentTerms: e.target.value })} placeholder="30% advance, 70% against B/L" /></Field>
          </div>
        </section>
        <section aria-label="Credit and receivables" className="space-y-2.5">
          <h3 className="eq-h2">Credit and receivables</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {amount('creditLimit', 'Credit limit')}
            {amount('creditUsed', 'Credit used')}
            {amount('openInvoices', 'Open invoices')}
            {amount('overdueAmount', 'Overdue')}
            <Field label="Note" htmlFor="figures-note" className="sm:col-span-2"><Input id="figures-note" value={form.note} onChange={(e) => onChange({ ...form, note: e.target.value })} /></Field>
          </div>
        </section>
      </div>
    </FormModal>
  );
}

export function FinanceHistoryDialog({ name, rows, onClose }: { name: string; rows: FinanceView[]; onClose: () => void }) {
  return (
    <Modal open onClose={onClose} title={`History · ${name}`} widthClassName="max-w-5xl" footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <Table minWidth={860}>
        <THead><Tr><Th>As of</Th><Th numeric>Limit</Th><Th numeric>Used</Th><Th numeric>Open invoices</Th><Th numeric>Overdue</Th><Th>Terms</Th><Th>Source</Th><Th>By</Th></Tr></THead>
        <TBody>
          {rows.map((h) => (
            <Tr key={h.id}>
              <Td className="whitespace-nowrap">{day(h.asOfDate)}</Td>
              <Td numeric>{money(h.creditLimit, h.currency)}</Td>
              <Td numeric>{money(h.creditUsed, h.currency)}</Td>
              <Td numeric>{money(h.openInvoices, h.currency)}</Td>
              <Td numeric>{money(h.overdueAmount, h.currency)}</Td>
              <Td>{h.paymentTerms || '—'}</Td>
              <Td>{h.source === 'EXCEL' ? 'Excel' : h.source === 'MANUAL' ? 'Form' : h.source}</Td>
              <Td>{h.createdBy || '—'}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </Modal>
  );
}
