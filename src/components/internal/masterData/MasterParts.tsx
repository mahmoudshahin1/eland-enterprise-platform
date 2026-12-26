import React, { useId } from 'react';
import { AlertCircle, CheckCircle2, Info, Search, TriangleAlert } from 'lucide-react';
import { Button, Modal, Table, type ButtonProps } from '../../ui';

/** The small pieces the Master Data screens share: a message, a search box, a table inside a card and the two kinds of dialog. */

export type NoteTone = 'info' | 'success' | 'warning' | 'error';

const NOTE: Record<NoteTone, { box: string; icon: React.ComponentType<{ className?: string }> }> = {
  info: { box: 'border-info-100 bg-info-50 text-ink', icon: Info },
  success: { box: 'border-success-100 bg-success-50 text-success-700', icon: CheckCircle2 },
  warning: { box: 'border-warning-100 bg-warning-50 text-warning-700', icon: TriangleAlert },
  error: { box: 'border-error-100 bg-error-50 text-error-600', icon: AlertCircle },
};

/** A message in the page: what to know, what was saved, what was refused. An error is announced as one. */
export const Note: React.FC<{ tone?: NoteTone; role?: 'status' | 'alert'; testId?: string; children: React.ReactNode }> = ({ tone = 'info', role, testId, children }) => {
  const Icon = NOTE[tone].icon;
  return (
    <div role={role ?? (tone === 'error' ? 'alert' : undefined)} data-testid={testId} className={`flex items-start gap-2 rounded-field border px-3.5 py-2.5 text-[14px] ${NOTE[tone].box}`}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
};

export const SearchInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string; label?: string }> = ({ value, onChange, placeholder, label = placeholder }) => (
  <div className="relative w-full sm:w-72">
    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
    <input type="search" className="eq-input w-full pl-9" aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
  </div>
);

/** The search, the filters and the buttons of a list, on their own line under its title: the line wraps on a narrow screen. */
export const CardTools: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-[18px] pt-3">{children}</div>
);

/** A table that stands inside a card: the card gives the frame. With `scroll` it keeps its head in view while its rows scroll. */
export const CardTable: React.FC<{ children: React.ReactNode; minWidth?: number; scroll?: boolean }> = ({ children, minWidth, scroll = false }) => (
  <Table minWidth={minWidth} className={`!border-0 !shadow-none ${scroll ? 'max-h-[560px] [&_th]:sticky [&_th]:top-0 [&_th]:z-[1]' : ''}`}>
    {children}
  </Table>
);

/** A button in words that takes something away (retire, delete, roll back). */
export const RemoveButton: React.FC<Omit<ButtonProps, 'variant'>> = ({ className = '', ...props }) => (
  <Button variant="tertiary" size="sm" className={`!text-error-600 hover:!bg-error-50 ${className}`} {...props} />
);

/** A question before something is written or taken away. */
export const ConfirmDialog: React.FC<{ title: string; question: React.ReactNode; confirmLabel: string; onConfirm: () => void; onClose: () => void; testId?: string }> = ({ title, question, confirmLabel, onConfirm, onClose, testId }) => (
  <div data-testid={testId}>
    <Modal
      open
      onClose={onClose}
      title={title}
      widthClassName="max-w-md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => { onClose(); onConfirm(); }}>{confirmLabel}</Button>
        </>
      }
    >
      <Note tone="warning">{question}</Note>
    </Modal>
  </div>
);

/**
 * A form in a dialog. A press beside the dialog or on its cross asks before typed values are lost; Cancel closes at once.
 * `error` is the refusal, shown beside the fields and not behind the dialog.
 */
export const FormDialog: React.FC<{
  title: string;
  dirty: boolean;
  error?: string | null;
  onClose: () => void;
  footer: React.ReactNode;
  wide?: boolean;
  testId?: string;
  children: React.ReactNode;
}> = ({ title, dirty, error, onClose, footer, wide = false, testId, children }) => (
  <Modal
    open
    title={title}
    widthClassName={wide ? 'max-w-4xl' : 'max-w-2xl'}
    onClose={() => {
      if (!dirty || window.confirm('Close this form and lose what you typed?')) onClose();
    }}
    footer={footer}
  >
    <div className="space-y-5" data-testid={testId}>
      {children}
      {error && <Note tone="error">{error}</Note>}
    </div>
  </Modal>
);

/** A titled group of fields: one, two or three beside each other as the dialog allows. */
export const FieldGroup: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="eq-h2">{title}</h3>
      {hint && <p className="eq-muted mt-0.5">{hint}</p>}
      <div className="mt-2.5 grid grid-cols-1 gap-x-4 gap-y-3.5 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
    </section>
  );
};
