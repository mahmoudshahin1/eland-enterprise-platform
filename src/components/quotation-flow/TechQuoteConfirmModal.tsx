import React from 'react';
import { Modal } from '../ui/Modal';
import type { TechQuotationPage } from './useTechQuotationPage';

/** The confirm question of a Technical Office quotation (recalculate, delete a cable, remove a TDS...): one dialog for both screens. */
export const TechQuoteConfirmModal: React.FC<{ page: Pick<TechQuotationPage, 'confirm' | 'setConfirm' | 'confirmBusy' | 'runConfirm'> }> = ({ page }) => {
  const { confirm, setConfirm, confirmBusy, runConfirm } = page;
  if (!confirm) return null;
  return (
    <Modal
      open
      onClose={confirmBusy ? () => undefined : () => setConfirm(null)}
      title={confirm.title}
      footer={
        <>
          <button type="button" className="eq-btn2" onClick={() => setConfirm(null)} disabled={confirmBusy}>
            Cancel
          </button>
          <button
            type="button"
            className={confirm.danger ? 'eq-btn border-red-700 bg-red-700 hover:bg-red-800' : 'eq-btn'}
            onClick={() => void runConfirm()}
            disabled={confirmBusy}
            data-testid="techquote-confirm"
          >
            {confirmBusy ? 'Working…' : confirm.confirmLabel}
          </button>
        </>
      }
    >
      <p className="text-[13px] text-slate-700">{confirm.message}</p>
    </Modal>
  );
};
