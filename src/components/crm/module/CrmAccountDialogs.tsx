import React, { useState } from 'react';
import { CRM_ACTIVITY_TYPES } from '../../../domain/crmDomain';
import type { CrmOpportunityDto } from '../../../services/crmApiService';
import { Button, ErrorState, Field, Input, FormModal, Select } from '../../ui';
import { words } from './crmUi';

/** A small form in a dialog; the browser itself asks for the required fields. */
const FormDialog: React.FC<{ id: string; title: string; about: string; saveLabel: string; danger?: boolean; error: string | null; onClose: () => void; onSubmit: () => void; children: React.ReactNode }> = ({ id, title, about, saveLabel, danger, error, onClose, onSubmit, children }) => (
  <FormModal
    open
    onClose={onClose}
    title={<>{title}<span className="block font-normal text-muted">{about}</span></>}
    widthClassName="max-w-[500px]"
    footer={
      // What takes something away stands after Cancel, in red words; saving stands first.
      danger ? (
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form={id} variant="tertiary" className="!text-error-600 hover:!bg-error-50">{saveLabel}</Button>
        </>
      ) : (
        <>
          <Button type="submit" form={id}>{saveLabel}</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      )
    }
  >
    {error ? <ErrorState title={error} /> : null}
    <form
      id={id}
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  </FormModal>
);

export function AccountOpportunityDialog({ customer, error, onClose, onSave }: { customer: string; error: string | null; onClose: () => void; onSave: (f: { name: string; value: string; close: string }) => void }) {
  const [f, setF] = useState({ name: '', value: '', close: '' });
  return (
    <FormDialog id="account-opportunity" title="New opportunity" about={customer} saveLabel="Save" error={error} onClose={onClose} onSubmit={() => onSave(f)}>
      <Field label="Name" required htmlFor="account-opp-name"><Input id="account-opp-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Estimated value" htmlFor="account-opp-value"><Input id="account-opp-value" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
      <Field label="Expected close" htmlFor="account-opp-close"><Input id="account-opp-close" type="date" value={f.close} onChange={(e) => setF({ ...f, close: e.target.value })} /></Field>
    </FormDialog>
  );
}

export function AccountActivityDialog({ customer, error, onClose, onSave }: { customer: string; error: string | null; onClose: () => void; onSave: (f: { type: string; subject: string; due: string }) => void }) {
  const [f, setF] = useState({ type: 'CALL', subject: '', due: '' });
  return (
    <FormDialog id="account-activity" title="Log activity" about={customer} saveLabel="Save" error={error} onClose={onClose} onSubmit={() => onSave(f)}>
      <Field label="Type" htmlFor="account-act-type"><Select id="account-act-type" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{CRM_ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{words(t)}</option>)}</Select></Field>
      <Field label="Due" htmlFor="account-act-due"><Input id="account-act-due" type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
      <Field label="What happened / to do" required htmlFor="account-act-subject"><Input id="account-act-subject" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
    </FormDialog>
  );
}

export function AccountLostDialog({ opportunity, reasons, error, onClose, onSave }: { opportunity: CrmOpportunityDto; reasons: string[]; error: string | null; onClose: () => void; onSave: (f: { reason: string; note: string }) => void }) {
  const [f, setF] = useState({ reason: reasons[0] || '', note: '' });
  return (
    <FormDialog id="account-lost" title="Close as lost" about={`${opportunity.number} · ${opportunity.name}`} saveLabel="Close as lost" danger error={error} onClose={onClose} onSubmit={() => onSave(f)}>
      <Field label="Why was it lost?" htmlFor="account-lost-reason"><Select id="account-lost-reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{reasons.map((r) => <option key={r}>{r}</option>)}</Select></Field>
      <Field label="Note (who won, at what price)" htmlFor="account-lost-note"><Input id="account-lost-note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </FormDialog>
  );
}
