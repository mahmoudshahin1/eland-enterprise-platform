import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { Badge } from './Badge';

/**
 * rc7 full-screen task workspace (replaces the narrow side drawers for Sales, Technical Office and Costing tasks).
 *
 *   ┌ Back to queue · DEPARTMENT TASK ─────────────────────────── badges · × ┐
 *   │ TITLE  subtitle                                                         │
 *   ├ What to do now: status + the 1-click actions (sticky) ──────────────────┤
 *   │ section chips (jump)                                                    │
 *   │ ┌ main: the facts needed to do the job ┐ ┌ side: timeline / messages ┐ │
 *   └─────────────────────────────────────────────────────────────────────────┘
 * Esc or "Back to queue" closes it; the queue underneath keeps its filters.
 */
export interface TaskWorkspaceProps {
  testId: string;
  ariaLabel: string;
  /** Department kicker, e.g. "Sales task". */
  kicker: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  badges?: React.ReactNode;
  onClose: () => void;
  /** The "What to do now" bar (ActionBar). */
  actionBar?: React.ReactNode;
  /** Section titles for the jump chips (ids are derived from the titles). */
  sections?: string[];
  main: React.ReactNode;
  side?: React.ReactNode;
  footer?: React.ReactNode;
}

export const sectionId = (title: string) => `task-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

export function TaskWorkspace({ testId, ariaLabel, kicker, title, subtitle, badges, onClose, actionBar, sections, main, side, footer }: TaskWorkspaceProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div role="dialog" aria-modal="true" aria-label={ariaLabel} data-testid={testId} className="fixed inset-0 z-40 flex flex-col bg-brand-surface">
      <header className="shrink-0 border-b border-line bg-white">
        <div className="mx-auto flex max-w-[1440px] items-start justify-between gap-3 px-5 py-3.5">
          <div className="min-w-0">
            <button type="button" onClick={onClose} className="eq-link text-[13px]">
              ← Back to queue
            </button>
            <h1 className="mt-1 break-words text-[21px] font-bold leading-tight text-ink">{title}</h1>
            {subtitle ? <p className="mt-1 break-words text-[14px] text-muted">{subtitle}</p> : null}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge>{kicker}</Badge>
              {badges}
            </div>
          </div>
          <button
            type="button"
            aria-label="Close details"
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
      </header>

      {actionBar ? (
        <div className="shrink-0 border-b border-line bg-white">
          <div className="mx-auto max-w-[1440px] px-5">{actionBar}</div>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1440px] px-5 py-4">
          {sections && sections.length > 1 && (
            <nav aria-label="Sections" className="mb-4 flex flex-wrap gap-1.5">
              {sections.map((s) => (
                <a
                  key={s}
                  href={`#${sectionId(s)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(sectionId(s))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="rounded-chip border border-line-strong bg-white px-3 py-1 text-[13px] font-semibold text-brand-500 hover:bg-tint"
                >
                  {s}
                </a>
              ))}
            </nav>
          )}
          <div className={side ? 'grid grid-cols-1 items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_400px]' : ''}>
            <div className="min-w-0 space-y-[18px]">{main}</div>
            {side ? <aside className="min-w-0 space-y-[18px] xl:sticky xl:top-0">{side}</aside> : null}
          </div>
        </div>
      </div>

      {footer ? (
        <footer className="shrink-0 border-t border-line bg-white">
          <div className="mx-auto max-w-[1440px] px-5 py-3">{footer}</div>
        </footer>
      ) : null}
    </div>
  );
}

/** A card section of the task workspace (title bar + body), anchor target of the jump chips. */
export function TaskSection({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section id={sectionId(title)} className="eq-panel min-w-0 scroll-mt-4">
      <header className="flex flex-wrap items-center justify-between gap-2 px-[18px] pt-4">
        <h2 className="eq-h2">{title}</h2>
        {aside}
      </header>
      <div className="space-y-2 px-[18px] pb-[18px] pt-3 text-[14px]">{children}</div>
    </section>
  );
}
