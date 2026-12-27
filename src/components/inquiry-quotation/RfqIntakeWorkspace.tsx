import React, { useState } from 'react';
import { Send } from 'lucide-react';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { Modal } from '../ui/Modal';
import { PageHeader } from '../ui/PageHeader';
import { useNewQuotation } from './new-quotation/useNewQuotation';
import { NewQuotationDetailsForm } from './new-quotation/NewQuotationDetailsForm';
import { NewQuotationRequestSection } from './new-quotation/NewQuotationRequestSection';
import { ReadinessPanel } from './new-quotation/NewQuotationSidePanel';
import type { IntakeSubmitMode } from './new-quotation/newQuotationModel';

export { intakeSendBlocker, saveIntakeExtras, sendCreatedQuotation, type IntakeSubmitMode } from './new-quotation/newQuotationModel';

/**
 * Energya Quotation — New Quotation: Sales makes a quotation for a customer (Standard path): the customer, the
 * details and the customer's request as files or pasted text, then saves it as a draft or sends it to the Technical
 * Office or to Costing. Sales adds no cables and no quantities; the Technical Office does. The quotation is created by
 * Sales directly (CREATED_BY_SALES). Internal users only; the VIP self-service flow in the
 * customer portal is not changed by this screen.
 */

interface Props {
  onCancel: () => void;
  /**
   * Called once the quotation exists. `mode` is the button Sales pressed and `sent` whether
   * the send went through. `notice` is set when something did not save or the send failed, so the page
   * can tell Sales.
   */
  onCreated: (inquiry: CommercialInquiryDto, result: { mode: IntakeSubmitMode; sent: boolean; notice?: string }) => void;
}

export const RfqIntakeWorkspace: React.FC<Props> = ({ onCancel, onCreated }) => {
  const nq = useNewQuotation(onCreated);
  const { ready, canSend, marketRegion, busy, stillNeeded, submit } = nq;
  const [askCosting, setAskCosting] = useState(false);

  const actions = (
    <>
      <button
        type="button"
        className="eq-btn max-sm:w-full max-sm:justify-center"
        disabled={!ready || !canSend || !marketRegion || busy !== 'none'}
        onClick={() => void submit('technical_office')}
        title={!canSend ? 'Only Sales sends quotations.' : stillNeeded ?? (!marketRegion ? 'Choose the region first.' : undefined)}
        data-testid="intake-send-technical-office"
      >
        <Send className="h-4 w-4" aria-hidden />
        {busy === 'technical_office' ? 'Sending…' : 'Send to Technical Office'}
      </button>
      <button
        type="button"
        className="eq-btn2"
        disabled={!ready || busy !== 'none'}
        onClick={() => void submit('draft')}
        title={stillNeeded}
        data-testid="intake-save-draft"
      >
        {busy === 'draft' ? 'Saving…' : 'Save draft'}
      </button>
      <button
        type="button"
        className="eq-btn2"
        disabled={!ready || !canSend || busy !== 'none'}
        onClick={() => {
          nq.setError(null);
          setAskCosting(true);
        }}
        title={!canSend ? 'Only Sales sends quotations.' : stillNeeded}
        aria-haspopup="dialog"
        data-testid="intake-send-costing"
      >
        Send to Costing
      </button>
    </>
  );

  return (
    <div className="space-y-[18px] text-ink" data-testid="new-quotation">
      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'Sales quotations', onClick: onCancel }, { label: 'New quotation' }]}
        title="New quotation"
        description={<span className="block max-w-[52ch]">Choose the customer, attach the request and send it to the Technical Office. They add the cables from your files.</span>}
        actions={actions}
      />

      {nq.error && !askCosting && <ErrorNote text={nq.error} />}

      <div className="grid items-start gap-[18px] xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 space-y-[18px]">
          <NewQuotationDetailsForm
            details={nq.details}
            dispatch={nq.dispatch}
            customerQuery={nq.customerQuery}
            onCustomerQuery={nq.setCustomerQuery}
            customerOptions={nq.customerOptions}
            customerSearchState={nq.customerSearchState}
            onRetryCustomerSearch={nq.retryCustomerSearch}
          />
          <NewQuotationRequestSection files={nq.files} onFiles={nq.setFiles} pasted={nq.pasted} onPasted={nq.setPasted} />
        </div>
        <aside>
          <ReadinessPanel checks={nq.checks} />
        </aside>
      </div>

      <Modal
        open={askCosting}
        onClose={() => busy === 'none' && setAskCosting(false)}
        title="Send to Costing"
        footer={
          <>
            <button type="button" className="eq-btn" disabled={!ready || !nq.question.trim() || busy !== 'none'} onClick={() => void submit('costing')}>
              {busy === 'costing' ? 'Sending…' : 'Create and send to Costing'}
            </button>
            <button type="button" className="eq-btn2" disabled={busy !== 'none'} onClick={() => setAskCosting(false)}>
              Cancel
            </button>
          </>
        }
      >
        <div className="space-y-2" data-testid="intake-costing-question">
          <label className="eq-label">
            <span>Question for Costing *</span>
            <textarea
              rows={5}
              className="eq-input"
              value={nq.question}
              onChange={(e) => nq.setQuestion(e.target.value)}
              placeholder="What do you need Costing to answer?"
            />
          </label>
          <p className="m-0 text-[13px] text-muted">Costing answers you. The quotation still goes to the Technical Office before pricing.</p>
          {nq.error && <ErrorNote text={nq.error} />}
        </div>
      </Modal>
    </div>
  );
};

const ErrorNote: React.FC<{ text: string }> = ({ text }) => (
  <div role="alert" className="rounded-field border border-error-500 bg-error-50 px-4 py-3 text-sm text-error-600">
    {text}
  </div>
);
