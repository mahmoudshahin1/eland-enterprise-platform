import React, { useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

/**
 * rc8: the one way the app tells a person what just happened.
 *
 * Replaces the small corner toasts. A centred card with an icon, a clear title, the message and
 * (optionally) choices. Successes close by themselves after a short moment (with a visible timer) so
 * routine saves do not need a click; warnings and errors stay until the person presses a button.
 */
export type NoticeTone = 'success' | 'info' | 'warning' | 'error';

export interface NoticeAction {
  id: string;
  label: string;
  /** Short line under the label explaining what the choice does. */
  hint?: string;
  variant?: 'primary' | 'secondary' | 'danger';
}

export interface NoticeDialogProps {
  open: boolean;
  tone?: NoticeTone;
  title?: React.ReactNode;
  message?: React.ReactNode;
  /** Extra detail block (figures, lists). */
  children?: React.ReactNode;
  /** Choice buttons. When omitted a single OK button is shown. */
  actions?: NoticeAction[];
  /** Choice cards (radio style) shown above the buttons; `selected` is controlled by the caller. */
  choices?: NoticeAction[];
  selectedChoice?: string | null;
  onChoiceChange?: (id: string) => void;
  onAction?: (id: string) => void;
  onClose: () => void;
  /** Milliseconds before a success notice closes by itself. 0 disables. */
  autoCloseMs?: number;
  busy?: boolean;
  testId?: string;
  /** The design's plain question: the title and the choices, with no tone picture or label. */
  plain?: boolean;
}

const TONE_STYLE: Record<NoticeTone, { icon: React.ElementType; ring: string; iconBg: string; bar: string; label: string }> = {
  success: { icon: CheckCircle2, ring: 'border-t-emerald-500', iconBg: 'bg-emerald-50 text-emerald-600', bar: 'bg-emerald-500', label: 'Done' },
  info: { icon: Info, ring: 'border-t-brand-500', iconBg: 'bg-brand-50 text-brand-500', bar: 'bg-brand-500', label: 'For your information' },
  warning: { icon: AlertTriangle, ring: 'border-t-amber-500', iconBg: 'bg-amber-50 text-amber-600', bar: 'bg-amber-500', label: 'Please check' },
  error: { icon: XCircle, ring: 'border-t-red-600', iconBg: 'bg-red-50 text-red-600', bar: 'bg-red-600', label: 'Something went wrong' },
};

/** Guess the tone of a plain message (for old call sites that only pass text). */
export function inferNoticeTone(message: string): NoticeTone {
  const m = message.toLowerCase();
  if (/(failed|could not|cannot|can't|error|denied|forbidden|not allowed|invalid|unable)/.test(m)) return 'error';
  if (/(required|missing|not ready|please|must|warning|already)/.test(m)) return 'warning';
  return 'success';
}

export const NoticeDialog: React.FC<NoticeDialogProps> = ({
  open,
  tone = 'info',
  title,
  message,
  children,
  actions,
  choices,
  selectedChoice,
  onChoiceChange,
  onAction,
  onClose,
  autoCloseMs,
  busy = false,
  testId = 'notice-dialog',
  plain = false,
}) => {
  const style = TONE_STYLE[tone];
  const Icon = style.icon;
  const closeMs = autoCloseMs ?? (tone === 'success' && !actions?.length && !choices?.length ? 2600 : 0);
  const okRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open || !closeMs) return;
    const t = window.setTimeout(() => onCloseRef.current(), closeMs);
    return () => window.clearTimeout(t);
  }, [open, closeMs, title, message]);

  useEffect(() => {
    if (!open) return;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy]);

  if (!open) return null;
  const buttons: NoticeAction[] = actions?.length ? actions : [{ id: 'ok', label: 'OK', variant: 'primary' }];

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" data-testid={testId}>
      <button
        type="button"
        aria-label="Close"
        className="absolute inset-0 bg-brand-900/45 backdrop-blur-[1px]"
        onClick={(e) => !busy && e.detail < 2 && onClose()}
      />
      <div
        role={tone === 'error' || tone === 'warning' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        className={`relative w-full bg-white shadow-2xl animate-in fade-in zoom-in-95 ${plain ? 'max-w-[500px] overflow-hidden rounded-dialog [&_label]:rounded-field' : `max-w-md border border-slate-200 border-t-4 ${style.ring}`}`}
      >
        <div className="flex gap-3 px-5 pt-5 pb-3">
          {!plain && (
            <div className={`h-10 w-10 shrink-0 flex items-center justify-center rounded-full ${style.iconBg}`}>
              <Icon className="h-5 w-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            {!plain && <p className="text-[11px] font-bold text-slate-500">{style.label}</p>}
            <h2 className="text-[15px] font-bold text-slate-900 font-display leading-snug">{title}</h2>
            {message ? (
              <div role="status" className="mt-1.5 text-[13px] leading-relaxed text-slate-700">
                {message}
              </div>
            ) : null}
          </div>
        </div>
        {children ? <div className="px-5 pb-3 text-[13px] text-slate-700">{children}</div> : null}
        {choices?.length ? (
          <div className="px-5 pb-3 space-y-2" role="radiogroup">
            {choices.map((c) => {
              const active = selectedChoice === c.id;
              return (
                <label
                  key={c.id}
                  className={`flex cursor-pointer gap-2.5 border px-3 py-2.5 transition-colors ${
                    active ? 'border-brand-500 bg-brand-50' : 'border-slate-200 hover:border-line-strong'
                  }`}
                >
                  <input
                    type="radio"
                    name={`${testId}-choice`}
                    className="mt-0.5 accent-brand-500"
                    checked={active}
                    onChange={() => onChoiceChange?.(c.id)}
                    data-testid={`${testId}-choice-${c.id}`}
                  />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-slate-900">{c.label}</span>
                    {c.hint ? <span className="block text-[12px] text-slate-600">{c.hint}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
          {buttons.map((b, i) => {
            const cls =
              b.variant === 'primary'
                ? 'bg-brand-500 hover:bg-brand-700 text-white'
                : b.variant === 'danger'
                  ? 'bg-red-600 hover:bg-red-700 text-white'
                  : 'border border-slate-300 bg-white hover:bg-slate-100 text-slate-800';
            return (
              <button
                key={b.id}
                ref={i === buttons.length - 1 ? okRef : undefined}
                type="button"
                disabled={busy}
                className={`h-9 px-4 text-[13px] font-bold transition-colors disabled:opacity-50 ${cls}`}
                data-testid={`${testId}-${b.id}`}
                onClick={() => (onAction ? onAction(b.id) : onClose())}
              >
                {b.label}
              </button>
            );
          })}
        </div>
        {closeMs ? (
          <div className="h-1 w-full bg-slate-100 overflow-hidden">
            <div className={`h-full ${style.bar}`} style={{ animation: `eq-notice-timer ${closeMs}ms linear forwards` }} />
            <style>{'@keyframes eq-notice-timer{from{width:100%}to{width:0%}}'}</style>
          </div>
        ) : null}
      </div>
    </div>
  );
};

/** Turn a one-line message into a title + body pair for the dialog. */
export function splitNoticeMessage(message: string, tone: NoticeTone): { title: string; body?: string } {
  const text = message.trim();
  const firstStop = text.search(/[.:]\s/);
  if (firstStop > 0 && firstStop < 70 && text.length > firstStop + 2) {
    return { title: text.slice(0, firstStop + 1).replace(/:$/, ''), body: text.slice(firstStop + 2) };
  }
  if (text.length <= 70) return { title: text };
  return { title: tone === 'error' ? 'The action could not be completed' : tone === 'success' ? 'Done' : 'Please note', body: text };
}

/** Drop-in replacement for the old `{toast && <div …>{toast}</div>}` blocks. */
export const MessageNotice: React.FC<{ message: string | null; onClose: () => void; tone?: NoticeTone; testId?: string }> = ({
  message,
  onClose,
  tone,
  testId,
}) => {
  if (!message) return null;
  const t = tone ?? inferNoticeTone(message);
  const { title, body } = splitNoticeMessage(message, t);
  return <NoticeDialog open tone={t} title={title} message={body} onClose={onClose} testId={testId} />;
};
