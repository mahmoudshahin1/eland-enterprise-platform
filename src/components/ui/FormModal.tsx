import React, { useEffect, useRef } from 'react';
import { Modal, type OverlayProps } from './Modal';

/**
 * A Modal that holds a form. A press beside it or on its cross asks before typed values are lost;
 * a Cancel button in the footer calls the page's own close and does not ask.
 */
export const FormModal: React.FC<OverlayProps> = ({ open, onClose, children, ...rest }) => {
  const typed = useRef(false);
  useEffect(() => {
    if (!open) typed.current = false;
  }, [open]);
  return (
    <Modal
      open={open}
      onClose={() => {
        if (typed.current && !window.confirm('Close this form and lose what you typed?')) return;
        onClose();
      }}
      {...rest}
    >
      <div className="space-y-3" onChange={() => { typed.current = true; }}>{children}</div>
    </Modal>
  );
};
