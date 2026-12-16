import React, { useState } from 'react';
import { Package } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { InquiryContainerStudyPanel } from '../inquiry-quotation/InquiryContainerStudyPanel';

export interface TechQuoteContainerStudyProps {
  inquiryId: string;
  /** From the flow detail: true for export regions, false for Local. */
  shownByDefault: boolean;
  regionLabel: string | null;
}

/**
 * The container study for the quotation, opened in a dialog with the existing inquiry container study
 * panel. Export quotations show the button straight away; Local ones keep it behind a small link.
 */
export const TechQuoteContainerStudy: React.FC<TechQuoteContainerStudyProps> = ({ inquiryId, shownByDefault, regionLabel }) => {
  const [revealed, setRevealed] = useState(false);
  const [open, setOpen] = useState(false);
  const visible = shownByDefault || revealed;

  return (
    <div className="eq-card space-y-2 p-4" data-testid="techquote-container">
      <h3 className="font-bold text-[#002f60]">Container</h3>
      {visible ? (
        <>
          <button type="button" className="eq-btn2 inline-flex w-full items-center justify-center gap-1.5" onClick={() => setOpen(true)} data-testid="techquote-open-container">
            <Package className="h-4 w-4" /> Container study
          </button>
          {!shownByDefault && (
            <button type="button" className="text-[12px] text-[#0050a2] underline" onClick={() => setRevealed(false)}>
              Hide container study
            </button>
          )}
        </>
      ) : (
        <>
          <p className="text-[12px] text-slate-500">
            {regionLabel ? `${regionLabel} quotations` : 'This quotation'} usually need no container study.
          </p>
          <button type="button" className="text-[12px] text-[#0050a2] underline" onClick={() => setRevealed(true)} data-testid="techquote-show-container">
            Show container study
          </button>
        </>
      )}
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Container study" widthClassName="max-w-6xl">
          <InquiryContainerStudyPanel inquiryId={inquiryId} isV2Inquiry />
        </Modal>
      )}
    </div>
  );
};
