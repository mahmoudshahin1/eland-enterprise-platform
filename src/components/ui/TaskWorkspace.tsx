import React, { useEffect } from 'react';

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
    <div role="dialog" aria-modal="true" aria-label={ariaLabel} data-testid={testId} className="fixed inset-0 z-40 flex flex-col bg-[#f4f7fb]">
      <header className="shrink-0 bg-[#0050a2] text-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-start justify-between gap-3 px-5 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-3 text-[12px] text-[#ccdcec]">
              <button type="button" onClick={onClose} className="font-semibold text-white hover:underline">
                ← Back to queue
              </button>
              <span aria-hidden>·</span>
              <span className="uppercase tracking-[0.12em]">{kicker}</span>
            </div>
            <h1 className="mt-1 truncate font-mono text-[22px] font-bold leading-tight">{title}</h1>
            {subtitle ? <p className="mt-0.5 truncate text-[13px] text-white/85">{subtitle}</p> : null}
          </div>
          <div className="flex items-center gap-2">
            {badges}
            <button type="button" aria-label="Close details" onClick={onClose} className="px-2 py-1 text-[20px] leading-none text-white hover:bg-white/10">
              ×
            </button>
          </div>
        </div>
      </header>

      {actionBar ? (
        <div className="shrink-0 border-b border-[#ccdcec] bg-white">
          <div className="mx-auto max-w-[1440px] px-5">{actionBar}</div>
        </div>
      ) : null}

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[1440px] px-5 py-4">
          {sections && sections.length > 1 && (
            <nav aria-label="Sections" className="mb-3 flex flex-wrap gap-1.5">
              {sections.map((s) => (
                <a
                  key={s}
                  href={`#${sectionId(s)}`}
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById(sectionId(s))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="border border-[#99b9da] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#0050a2] hover:bg-[#eef4fa]"
                >
                  {s}
                </a>
              ))}
            </nav>
          )}
          <div className={side ? 'grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_400px]' : ''}>
            <div className="min-w-0 space-y-4">{main}</div>
            {side ? <aside className="space-y-4 xl:sticky xl:top-0">{side}</aside> : null}
          </div>
        </div>
      </div>

      {footer ? (
        <footer className="shrink-0 border-t border-[#ccdcec] bg-white">
          <div className="mx-auto max-w-[1440px] px-5 py-3">{footer}</div>
        </footer>
      ) : null}
    </div>
  );
}

/** A card section of the task workspace (title bar + body), anchor target of the jump chips. */
export function TaskSection({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section id={sectionId(title)} className="scroll-mt-4 border border-[#ccdcec] bg-white">
      <header className="flex items-center justify-between gap-2 border-b border-[#ccdcec] px-4 py-2.5">
        <h2 className="eq-h2">{title}</h2>
        {aside}
      </header>
      <div className="space-y-2 px-4 py-3 text-[13px]">{children}</div>
    </section>
  );
}
