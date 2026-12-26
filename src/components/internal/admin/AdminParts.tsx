/** Small pieces the Administration sections and the customer master share, built from components/ui. */
import React, { useId } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { Badge, Button, ErrorState, Field, Input, Modal, Select, type BadgeTone, type RowTone } from '../../ui';
import { codeInWords } from './adminTypes';

const STATUS_TONE: Record<string, BadgeTone> = {
  ACTIVE: 'success',
  INACTIVE: 'neutral',
  LOCKED: 'error',
  DRAFT: 'neutral',
  IN_REVIEW: 'warning',
  APPROVED: 'info',
  PUBLISHED: 'success',
  REJECTED: 'error',
};

/** The state of an account, a customer, an assignment or a workflow version. */
export const StateBadge: React.FC<{ state: string | null | undefined }> = ({ state }) => (
  <Badge tone={STATUS_TONE[String(state || '').toUpperCase()] ?? 'neutral'}>{codeInWords(state)}</Badge>
);

/** The colour of a row by the same state. */
export function stateRowTone(state: string | null | undefined): RowTone {
  const s = String(state || '').toUpperCase();
  return s === 'LOCKED' ? 'bad' : s === 'ACTIVE' ? 'ok' : 'none';
}

/** The two letters beside a person's name. */
export const Initials: React.FC<{ name: string | null | undefined }> = ({ name }) => {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const letters = `${words[0]?.[0] ?? ''}${words.length > 1 ? words[words.length - 1][0] : ''}`;
  return (
    <span aria-hidden="true" data-initials={letters.toUpperCase()} className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500 before:content-[attr(data-initials)]" />
  );
};

/** A short message in its own box: something to know (blue) or something to check (amber). */
export const Note: React.FC<{ tone?: 'info' | 'check'; role?: string; testId?: string; children: React.ReactNode }> = ({ tone = 'info', role, testId, children }) => {
  const Icon = tone === 'check' ? AlertTriangle : Info;
  return (
    <div role={role} data-testid={testId} className={`flex items-start gap-2.5 rounded-panel px-4 py-3 text-[14px] text-ink ${tone === 'check' ? 'bg-near-tint' : 'bg-tint'}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone === 'check' ? 'text-near' : 'text-brand-500'}`} aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
};

/** What the server refused or could not do, in its own words. */
export const Failure: React.FC<{ message: string | null; testId?: string }> = ({ message, testId }) =>
  message ? (
    <div data-testid={testId}>
      <ErrorState title="This could not be done" message={message} />
    </div>
  ) : null;

/** What was saved. */
export const Saved: React.FC<{ message: string | null; testId?: string }> = ({ message, testId }) =>
  message ? (
    <p role="status" data-testid={testId} className="rounded-panel bg-success-50 px-4 py-2.5 text-[14px] font-semibold text-success-500">
      {message}
    </p>
  ) : null;

interface LabelProps {
  label: string;
  hint?: React.ReactNode;
  wrapClassName?: string;
}

/** A text field with its label tied to it. */
export const InputField: React.FC<LabelProps & React.InputHTMLAttributes<HTMLInputElement>> = ({ label, hint, wrapClassName, ...input }) => {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id} className={wrapClassName}>
      <Input id={id} {...input} />
    </Field>
  );
};

/** A list to choose from with its label tied to it. */
export const SelectField: React.FC<LabelProps & React.SelectHTMLAttributes<HTMLSelectElement>> = ({ label, hint, wrapClassName, children, ...select }) => {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id} className={wrapClassName}>
      <Select id={id} {...select}>
        {children}
      </Select>
    </Field>
  );
};

/** A tick box with its words beside it. */
export const CheckField: React.FC<React.InputHTMLAttributes<HTMLInputElement> & { children: React.ReactNode }> = ({ children, className = '', ...input }) => (
  <label className={`flex items-start gap-2.5 text-[14px] text-ink ${className}`}>
    <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0" {...input} />
    <span>{children}</span>
  </label>
);

/** Two or more switches for the same list, one pressed at a time. */
export const ListSwitch = <T extends string>({ label, items, value, onChange }: { label: string; items: Array<{ id: T; label: string }>; value: T; onChange: (id: T) => void }) => (
  <div role="group" aria-label={label} className="inline-flex gap-1 rounded-btn bg-brand-50 p-1">
    {items.map((item) => (
      <Button key={item.id} size="sm" variant={item.id === value ? 'secondary' : 'tertiary'} aria-pressed={item.id === value} onClick={() => onChange(item.id)}>
        {item.label}
      </Button>
    ))}
  </div>
);

export interface Question {
  title: string;
  /** Whom or what it is about. */
  subject?: string;
  body: string;
  confirmLabel?: string;
  onConfirm: () => void;
}

/** One question before a change. */
export const ConfirmDialog: React.FC<{ question: Question | null; busy?: boolean; onClose: () => void }> = ({ question, busy, onClose }) => (
  <Modal
    open={question !== null}
    onClose={onClose}
    title={question?.title}
    widthClassName="max-w-md"
    footer={
      <>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => question?.onConfirm()}>
          {question?.confirmLabel ?? 'Confirm'}
        </Button>
      </>
    }
  >
    <Note tone="check">
      {question?.subject && <p className="font-semibold">{question.subject}</p>}
      <p>{question?.body}</p>
    </Note>
  </Modal>
);
