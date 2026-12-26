import React, { useId } from 'react';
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
  /** Max width class for the modal panel (Modal only). */
  widthClassName?: string;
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

export const ModalHeader: React.FC<{ title?: React.ReactNode; onClose: () => void; id?: string }> = ({
  title,
  onClose,
  id,
}) => (
  <div className="px-[22px] pt-[18px] pb-3.5 border-b border-line flex items-start justify-between gap-3">
    <h2 id={id} className="text-[19px] font-semibold leading-snug text-ink">{title}</h2>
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
}) => {
  const titleId = useId();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" className="absolute inset-0 bg-brand-900/50" onClick={onClose} aria-label="Close" />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        className={`relative w-full ${widthClassName} bg-white rounded-dialog shadow-overlay flex flex-col max-h-[calc(100vh-2rem)]`}
      >
        <ModalHeader id={titleId} title={title} onClose={onClose} />
        <div className="flex-1 overflow-auto px-[22px] py-5 space-y-3">{children}</div>
        {footer && (
          <div className="px-[22px] py-3.5 border-t border-line flex flex-wrap justify-end gap-2">{footer}</div>
        )}
      </div>
    </div>
  );
};

export const Drawer: React.FC<OverlayProps> = ({ open, onClose, title, footer, children }) => {
  const titleId = useId();
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button type="button" className="absolute inset-0 bg-brand-900/50" onClick={onClose} aria-label="Close" />
      <div role="dialog" aria-modal="true" aria-labelledby={title ? titleId : undefined} className="relative w-full max-w-md bg-white h-full rounded-s-dialog shadow-overlay flex flex-col">
        <ModalHeader id={titleId} title={title} onClose={onClose} />
        <div className="flex-1 overflow-auto px-[22px] py-5 space-y-3">{children}</div>
        {footer && (
          <div className="px-[22px] py-3.5 border-t border-line flex flex-wrap justify-end gap-2">{footer}</div>
        )}
      </div>
    </div>
  );
};
