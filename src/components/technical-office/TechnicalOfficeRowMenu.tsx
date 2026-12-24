import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';

/**
 * Item 12: the "More actions" menu on a Technical Office row (Open, Chase, Escalate…). An action that
 * needs a reason asks for it inside the menu, so no action needs a second screen or a browser prompt.
 */
export interface RowMenuItem {
  id: string;
  label: string;
  hidden?: boolean;
  onSelect?: () => void | Promise<unknown>;
  reason?: { label: string; confirmLabel: string; onConfirm: (reason: string) => void | Promise<unknown> };
}

export const TechnicalOfficeRowMenu: React.FC<{ label: string; items: RowMenuItem[] }> = ({ label, items }) => {
  const [open, setOpen] = useState(false);
  const [reasonFor, setReasonFor] = useState<RowMenuItem | null>(null);
  const [text, setText] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  const visible = items.filter((i) => !i.hidden);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    setReasonFor(null);
    setText('');
  };

  if (visible.length === 0) return null;

  return (
    <div className="relative" ref={ref} data-row-click="ignore">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title="More actions"
        onClick={() => (open ? close() : setOpen(true))}
        className="inline-flex h-8 w-8 items-center justify-center border border-[#ccdcec] bg-white text-[#0050a2] hover:bg-[#eef4fa]"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </button>
      {open && (
        <div role="menu" aria-label={label} className="absolute right-0 z-20 mt-1 w-64 border border-[#99b9da] bg-white py-1 shadow-[var(--panel-shadow)]">
          {!reasonFor &&
            visible.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                data-action={item.id}
                className="block w-full px-3 py-2 text-left text-[13px] font-semibold text-[#0050a2] hover:bg-[#eef4fa]"
                onClick={() => {
                  if (item.reason) {
                    setReasonFor(item);
                    return;
                  }
                  close();
                  void item.onSelect?.();
                }}
              >
                {item.label}
                {item.reason ? '…' : ''}
              </button>
            ))}
          {reasonFor?.reason && (
            <div className="p-2">
              <label className="block text-[12px] font-semibold text-[#003d7c]">
                {reasonFor.reason.label}
                <textarea
                  autoFocus
                  rows={2}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  className="mt-1 w-full border border-[#99b9da] p-2 text-[13px]"
                />
              </label>
              <div className="mt-1.5 flex gap-1.5">
                <button
                  type="button"
                  className="eq-btn2 px-2 py-1 text-[12px]"
                  disabled={!text.trim()}
                  data-action={`${reasonFor.id}-confirm`}
                  onClick={async () => {
                    const value = text.trim();
                    const target = reasonFor;
                    close();
                    await target.reason!.onConfirm(value);
                  }}
                >
                  {reasonFor.reason.confirmLabel}
                </button>
                <button type="button" className="eq-btn2 px-2 py-1 text-[12px]" onClick={close}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
