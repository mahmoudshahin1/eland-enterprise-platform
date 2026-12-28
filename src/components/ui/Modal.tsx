import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

/**
 * Design-system overlays: Modal (centered dialog) and Drawer (right side sheet),
 * both with a consistent header (title + close) and optional footer.
 * Rendering is null when `open` is false; nothing is portalled to keep this
 * self-contained and dependency-free.
 */
export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** Something is typed in it: a press outside or Escape does not close it, only its buttons do (Modal only). */
  keepOnOutsidePress?: boolean;
  /** Max width class for the modal panel (Modal only). */
  widthClassName?: string;
}

/**
 * The keyboard in a dialog: focus moves into it when it opens (unless a field of it took it already) and goes back
 * where it was when it closes; Escape closes this dialog only, and first closes a list that is open in it.
 */
function useDialogKeys(open: boolean, onClose: () => void) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const node = panel.current;
    if (node && !node.contains(before)) node.focus({ preventScroll: true });
    return () => {
      if (before && before !== document.body && before.isConnected) before.focus({ preventScroll: true });
    };
  }, [open]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if ((event.target as HTMLElement).closest('[role="combobox"][aria-expanded="true"]')) return;
    event.stopPropagation();
    onClose();
  };
  return { ref: panel, tabIndex: -1, onKeyDown };
}

const CloseButton: React.FC<{ onClose: () => void }> = ({ onClose }) => (
  <button
    type="button"
    onClick={onClose}
    aria-label="Close"
    className="grid h-9 w-9 shrink-0 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
  >
    <X className="h-5 w-5" />
  </button>
);

/** A table of a window that reads on a phone as a list of "label: value" lines (each cell names itself with data-label). */
export const WINDOW_PHONE_LIST = 'eq-stack-phone eq-stack-plain max-sm:[&_td]:!px-[15px] max-sm:[&_td]:!h-auto';

export const ModalHeader: React.FC<{ title?: React.ReactNode; onClose: () => void; id?: string }> = ({
  title,
  onClose,
  id,
}) => (
  <div className="px-[22px] pt-[18px] pb-3.5 border-b border-line flex items-start justify-between gap-3">
    {/* The line a window puts under its title (a block span) is 15px, the same in every window. */}
    <h2 id={id} className="text-[19px] font-semibold leading-snug text-ink [&>span.block]:text-[15px] [&>span.block]:leading-[1.45]">{title}</h2>
    <CloseButton onClose={onClose} />
  </div>
);

export const Modal: React.FC<OverlayProps> = ({
  open,
  onClose,
  title,
  footer,
  children,
  widthClassName = 'max-w-lg',
  keepOnOutsidePress = false,
}) => {
  const titleId = useId();
  const leave = keepOnOutsidePress ? () => undefined : onClose;
  const keys = useDialogKeys(open, leave);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 max-sm:items-end max-sm:p-0">
      <button type="button" className="absolute inset-0 bg-brand-900/50" onClick={(e) => e.detail < 2 && leave()} aria-label="Close" tabIndex={-1} />
      <div
        {...keys}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`relative w-full ${widthClassName} bg-white outline-none rounded-dialog shadow-overlay flex flex-col max-h-[calc(100vh-2rem)] max-sm:rounded-b-none`}
      >
        <ModalHeader id={titleId} title={title} onClose={onClose} />
        {/* The fields of a window: 12.9px / 600 in the muted blue, 44px high on a phone. */}
        <div className="flex-1 overflow-auto px-[22px] py-5 space-y-3 [&_.eq-input]:text-[12.9px] [&_.eq-input]:font-semibold [&_.eq-input]:text-muted max-sm:[&_input.eq-input]:h-11 max-sm:[&_select.eq-input]:h-11 [&_.eq-btn2]:gap-2 [&_.eq-btn2_svg]:h-[18px] [&_.eq-btn2_svg]:w-[18px] [&_.eq-btn2_svg]:flex-none">{children}</div>
        {footer && (
          // On a phone the buttons stand two to a row, equally wide; anything else, and an odd last button, takes the row.
          <div className="px-[22px] py-3.5 border-t border-line flex flex-wrap justify-end gap-2 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 max-sm:[&>:not(button)]:col-span-2 max-sm:[&>button]:justify-center max-sm:[&>button]:min-h-11 max-sm:[&>button]:!h-auto max-sm:[&>button]:!whitespace-normal max-sm:[&>button]:!px-3 max-sm:[&>button]:text-center max-sm:[&>button:last-of-type:nth-of-type(odd)]:col-span-2 [&_.eq-btn2]:gap-2 [&_.eq-btn2_svg]:h-[18px] [&_.eq-btn2_svg]:w-[18px] [&_.eq-btn2_svg]:flex-none">{footer}</div>
        )}
      </div>
    </div>
  );
};

export const Drawer: React.FC<OverlayProps> = ({ open, onClose, title, footer, children }) => {
  const titleId = useId();
  const keys = useDialogKeys(open, onClose);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* The second click of a double click on the button that opened it must not close it. */}
      <button type="button" className="absolute inset-0 bg-brand-900/50" onClick={(e) => e.detail < 2 && onClose()} aria-label="Close" />
      <div {...keys} role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} className="relative w-full max-w-md bg-white outline-none h-full rounded-s-dialog shadow-overlay flex flex-col">
        <ModalHeader id={titleId} title={title} onClose={onClose} />
        <div className="flex-1 overflow-auto px-[22px] py-5 space-y-3">{children}</div>
        {footer && (
          <div className="px-[22px] py-3.5 border-t border-line flex flex-wrap justify-end gap-2">{footer}</div>
        )}
      </div>
    </div>
  );
};
