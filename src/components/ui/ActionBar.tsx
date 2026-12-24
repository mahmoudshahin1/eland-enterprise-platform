import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, Zap } from 'lucide-react';

export type ActionKind = 'primary' | 'secondary' | 'danger' | 'accent';

export interface ActionBarAction {
  id: string;
  label: string;
  kind?: ActionKind;
  onClick?: () => void | Promise<unknown>;
  disabled?: boolean;
  /** Why the action is disabled (shown as tooltip). */
  hint?: string;
  /** Asks for an inline reason first (return / reject flows); `onConfirm` receives the trimmed text. */
  reason?: {
    label?: string;
    placeholder?: string;
    minLength?: number;
    confirmLabel: string;
    onConfirm: (reason: string) => void | Promise<unknown>;
  };
  /** Custom control (e.g. an "Assign to…" select) rendered in place of a button. */
  render?: React.ReactNode;
  hidden?: boolean;
  /**
   * Item 16: a secondary action that lives in the "More actions" menu instead of the bar, so the bar
   * shows one primary button. An action with `reason` still asks for its reason after it is picked.
   */
  inMenu?: boolean;
  /** Starts a group pushed to the end of the bar (e.g. Cancel), so it sits apart from the other actions. */
  pushRight?: boolean;
  /** Anchor for the customer product tour (rendered as data-tour on the button or menu item). */
  tour?: string;
}

const KIND_CLASS: Record<ActionKind, string> = {
  primary: 'border-[#0050a2] bg-[#0050a2] text-white hover:bg-[#003d7c] hover:border-[#003d7c]',
  secondary: 'border-[#0050a2] bg-white text-[#0050a2] hover:bg-[#eef4fa]',
  danger: 'border-[#c93a20] bg-white text-[#c93a20] hover:bg-[#fef1ee]',
  accent: 'border-[#f05335] bg-[#f05335] text-black hover:bg-[#f37058]',
};

/** Item 16: which actions show on the bar and which sit in the "More actions" menu. */
export function splitActionBarActions(actions: ActionBarAction[]): { inBar: ActionBarAction[]; inMenu: ActionBarAction[] } {
  const visible = actions.filter((a) => !a.hidden);
  return { inBar: visible.filter((a) => !a.inMenu), inMenu: visible.filter((a) => a.inMenu) };
}

export const actionButtonClass = (kind: ActionKind = 'secondary') =>
  `inline-flex min-h-[36px] items-center justify-center gap-1.5 border px-3 py-1.5 text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${KIND_CLASS[kind]}`;

interface Props {
  /** Small caps label, e.g. "Technical Office · 1-click actions". */
  title: string;
  /** Current state of the record ("Awaiting approval"). */
  status?: string | null;
  actions: ActionBarAction[];
  busy?: boolean;
  error?: string | null;
  notice?: string | null;
  /** Message when no action is available for the user in this state. */
  emptyText?: string;
  sticky?: boolean;
  testId?: string;
  /** Label of the secondary-actions menu button. */
  menuLabel?: string;
}

/**
 * Energya 1-click action bar ("1-Click Decision"): every decision a role can take on the open record,
 * at the top of the drawer / page, with inline reasons for return and reject.
 */
export const ActionBar: React.FC<Props> = ({
  title,
  status,
  actions,
  busy,
  error,
  notice,
  emptyText,
  sticky = true,
  testId,
  menuLabel = 'More actions',
}) => {
  const [reasonFor, setReasonFor] = useState<{ id: string; text: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const visible = actions.filter((a) => !a.hidden);
  const { inBar, inMenu } = splitActionBarActions(actions);
  const reasonAction = reasonFor ? visible.find((a) => a.id === reasonFor.id) : null;
  const minLength = reasonAction?.reason?.minLength ?? 1;

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const run = (a: ActionBarAction) => {
    setMenuOpen(false);
    if (a.reason) setReasonFor(reasonFor?.id === a.id ? null : { id: a.id, text: '' });
    else void a.onClick?.();
  };

  return (
    <div
      className={`${sticky ? 'sticky top-0 z-10' : ''} border-b border-[#99b9da] bg-[#eef4fa] px-4 py-3`}
      role="toolbar"
      aria-label={title}
      data-testid={testId || 'action-bar'}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-[0.12em] text-[#003d7c]">
          <Zap className="h-3.5 w-3.5 text-[#f05335]" aria-hidden /> {title}
        </span>
        {status && <span className="border border-[#0050a2] bg-white px-2 py-0.5 text-[11px] font-bold text-[#0050a2]">{status}</span>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {inBar.length === 0 && inMenu.length === 0 && (
          <span className="text-[12px] text-[#3373b5]">{emptyText || 'No action is waiting for you on this record.'}</span>
        )}
        {inBar.length === 0 && inMenu.length > 0 && emptyText && <span className="text-[12px] text-[#3373b5]">{emptyText}</span>}
        {inBar.map((a) =>
          a.render ? (
            <React.Fragment key={a.id}>{a.render}</React.Fragment>
          ) : (
            <button
              key={a.id}
              type="button"
              className={`${actionButtonClass(a.kind)}${a.pushRight ? ' sm:ml-auto' : ''}`}
              disabled={busy || a.disabled}
              title={a.disabled ? a.hint : undefined}
              data-action={a.id}
              data-tour={a.tour}
              onClick={() => run(a)}
            >
              {a.label}
            </button>
          )
        )}
        {inMenu.length > 0 && (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              className={actionButtonClass('secondary')}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              disabled={busy}
              data-action="more-actions"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuLabel} <ChevronDown className="h-3.5 w-3.5" aria-hidden />
            </button>
            {menuOpen && (
              <div
                role="menu"
                aria-label={menuLabel}
                className="absolute left-0 z-20 mt-1 min-w-[220px] border border-[#99b9da] bg-white py-1 shadow-[var(--panel-shadow)]"
              >
                {inMenu.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role="menuitem"
                    data-action={a.id}
                    data-tour={a.tour}
                    disabled={busy || a.disabled}
                    title={a.disabled ? a.hint : undefined}
                    className={`block w-full px-3 py-2 text-left text-[13px] font-semibold disabled:cursor-not-allowed disabled:opacity-50 hover:bg-[#eef4fa] ${
                      a.kind === 'danger' ? 'text-[#c93a20]' : 'text-[#0050a2]'
                    }`}
                    onClick={() => run(a)}
                  >
                    {a.label}
                    {a.reason ? '…' : ''}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {reasonFor && reasonAction?.reason && (
        <div className="mt-2 border border-[#99b9da] bg-white p-2">
          <label className="block text-[12px] font-semibold text-[#003d7c]">
            {reasonAction.reason.label || 'Reason (required)'}
            <textarea
              value={reasonFor.text}
              autoFocus
              rows={2}
              placeholder={reasonAction.reason.placeholder}
              onChange={(e) => setReasonFor({ ...reasonFor, text: e.target.value })}
              className="mt-1 w-full border border-[#99b9da] p-2 text-[13px] focus:outline-2 focus:outline-[#0050a2]"
            />
          </label>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className={actionButtonClass(reasonAction.kind === 'danger' ? 'danger' : 'primary')}
              disabled={busy || reasonAction.disabled || reasonFor.text.trim().length < minLength}
              data-action={`${reasonAction.id}-confirm`}
              onClick={async () => {
                const text = reasonFor.text.trim();
                try {
                  await reasonAction.reason!.onConfirm(text);
                  setReasonFor(null);
                } catch {
                  // The action shows its own error; the reason box keeps the typed text for another try.
                }
              }}
            >
              {reasonAction.reason.confirmLabel}
            </button>
            <button type="button" className={actionButtonClass('secondary')} onClick={() => setReasonFor(null)}>
              Cancel
            </button>
            {minLength > 1 && <span className="text-[11px] text-[#3373b5]">At least {minLength} characters.</span>}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 border border-[#f05335] bg-[#fef1ee] px-2 py-1.5 text-[12px] text-[#9e2e19]">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {notice && !error && (
        <p role="status" className="mt-2 flex items-start gap-1.5 border border-[#c6e6c6] bg-[#e6f4ea] px-2 py-1.5 text-[12px] text-[#0f5a24]">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {notice}
        </p>
      )}
    </div>
  );
};
