import React from 'react';
import { Modal } from '../ui/Modal';

/** "Discard the unsaved changes?" for a cutting row that is being closed (R13-6): Keep editing leaves it, Discard changes closes it. */
export const TechQuoteDiscardDialog: React.FC<{ lineNumber: number | string; onKeep: () => void; onDiscard: () => void }> = ({ lineNumber, onKeep, onDiscard }) => (
  <Modal
    open
    onClose={onKeep}
    title="Discard the unsaved changes?"
    widthClassName="max-w-[500px]"
    footer={
      <>
        <button type="button" className="eq-btn" onClick={onKeep} data-testid="techquote-discard-keep">
          Keep editing
        </button>
        <button type="button" className="eq-btn2 !border-transparent !text-late" onClick={onDiscard} data-testid="techquote-discard-confirm">
          Discard changes
        </button>
      </>
    }
  >
    <p className="text-[13px] text-slate-700" data-testid="techquote-discard-message">
      Line {lineNumber} has cutting lengths or drums that are not saved. Closing the row loses them.
    </p>
  </Modal>
);
