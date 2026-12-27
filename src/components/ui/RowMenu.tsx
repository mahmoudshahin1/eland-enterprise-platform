import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

/** The classes of one choice in a RowMenu. Give the choice role="menuitem": picking it closes the menu. */
export const ROW_MENU_ITEM =
  'flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] font-semibold text-ink hover:bg-tint disabled:cursor-not-allowed disabled:opacity-50';

/**
 * The "⋯" menu of a row or a card: the one main button stays outside, everything else sits in here.
 * The choices stay in the page while the menu is closed (only hidden). The popup is fixed to the window, so a
 * table that scrolls does not cut it.
 */
export const RowMenu: React.FC<{
  label: string;
  children: React.ReactNode;
  /** Words on the button instead of the three dots. */
  text?: React.ReactNode;
  /** The button's look when it has words. */
  textClassName?: string;
  testId?: string;
}> = ({ label, children, text, textClassName = '', testId }) => {
  const [at, setAt] = useState<React.CSSProperties | null>(null);
  const box = useRef<HTMLSpanElement | null>(null);
  const popup = useRef<HTMLDivElement | null>(null);
  const open = at !== null;

  // The browser's top layer: no row, table or card can cover the popup or move it off its place.
  useEffect(() => {
    if (!open) return undefined;
    const el = popup.current;
    el?.showPopover?.();
    // Beside a button at the left of a phone the menu would run off the screen: it is kept inside.
    const shown = el?.getBoundingClientRect();
    if (shown && shown.width > 0 && shown.left < 14) setAt((now) => now && { ...now, right: 'auto', left: 14 });
    return () => {
      if (el?.isConnected) el.hidePopover?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const close = () => setAt(null);
    const onDown = (e: Event) => {
      if (box.current && !box.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  const toggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (open) return setAt(null);
    const r = e.currentTarget.getBoundingClientRect();
    const height = window.innerHeight;
    const right = Math.max(8, window.innerWidth - r.right);
    // Opens upwards near the bottom of the window.
    setAt(r.bottom > height - 260 ? { right, bottom: height - r.top + 4 } : { right, top: r.bottom + 4 });
  };

  return (
    <span ref={box} className="inline-block" data-row-click="ignore">
      <button type="button" className={text ? `eq-btn2 inline-flex items-center gap-1 ${textClassName}` : 'inline-grid h-9 w-9 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500'} aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={toggle} data-testid={testId}>
        {text ?? <MoreHorizontal className="h-4 w-4" aria-hidden />}
      </button>
      <div
        ref={popup}
        popover="manual"
        role="menu"
        aria-label={label}
        hidden={!open}
        style={at ? { top: 'auto', bottom: 'auto', left: 'auto', ...at } : undefined}
        className="fixed m-0 min-w-[220px] rounded-field border border-line bg-white py-1 text-left shadow-overlay"
        onClick={(e) => {
          // A file choice closes after the file is picked (onChange), not on the press that opens the file window.
          if ((e.target as HTMLElement).closest('button[role="menuitem"]')) setAt(null);
        }}
        onChange={(e) => {
          if ((e.target as HTMLInputElement).type === 'file') setAt(null);
        }}
      >
        {children}
      </div>
    </span>
  );
};
