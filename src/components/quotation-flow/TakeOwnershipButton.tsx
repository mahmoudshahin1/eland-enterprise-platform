import React, { useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type QuotationFlowDetail } from '../../services/quotationFlowApiService';

/**
 * Take (B1): a Sales representative takes an unowned quotation of their region. Shown only where the server said
 * the reader may (canTakeOwnership on a list row, canTakeSalesOwnership on the quotation); the server checks again.
 */
export const TakeOwnershipButton: React.FC<{
  token: string;
  inquiryId: string;
  /** The quotation's number and version, for the button's accessible name. */
  label: string;
  /** Smaller button for a list row. */
  compact?: boolean;
  onTaken: (detail: QuotationFlowDetail) => void;
  onFailed: (message: string) => void;
}> = ({ token, inquiryId, label, compact, onTaken, onFailed }) => {
  const [busy, setBusy] = useState(false);
  const take = async () => {
    setBusy(true);
    try {
      onTaken(await quotationFlowApi.takeSalesOwnership(token, inquiryId));
    } catch (e) {
      onFailed(flowErrorMessage(e, `${label} was not taken.`));
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      className={compact ? 'border border-brand-500 bg-white px-2 py-0.5 text-[12px] font-semibold text-brand-500 hover:bg-brand-surface disabled:opacity-50' : 'eq-btn2'}
      disabled={busy}
      aria-label={`Take ${label}`}
      title="Make yourself the Sales owner of this quotation"
      data-testid="sales-take-ownership"
      onClick={(e) => {
        e.stopPropagation();
        void take();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {busy ? 'Taking…' : 'Take'}
    </button>
  );
};
