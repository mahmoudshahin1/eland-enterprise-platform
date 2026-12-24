import React, { useState } from 'react';
import { Send } from 'lucide-react';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import { PageHeader } from '../ui/PageHeader';
import { useNewQuotation } from './new-quotation/useNewQuotation';
import { NewQuotationDetailsForm } from './new-quotation/NewQuotationDetailsForm';
import { NewQuotationLinesSection } from './new-quotation/NewQuotationLinesSection';
import { AgentKeyPanel, CustomerQuestionsPanel, ReadinessPanel } from './new-quotation/NewQuotationSidePanel';
import type { IntakeSubmitMode } from './new-quotation/newQuotationModel';

export { intakeSendBlocker, saveIntakeExtras, sendCreatedQuotation, type IntakeSubmitMode } from './new-quotation/newQuotationModel';

/**
 * Energya Quotation — New Quotation: Sales makes a quotation for a customer (Standard path) with the RFQ
 * intake agent, then saves it as a draft or sends it to the Technical Office or to Costing. The quotation is
 * created by Sales directly (CREATED_BY_SALES). Internal users only; the VIP self-service flow in the
 * customer portal is not changed by this screen.
 */

interface Props {
  onCancel: () => void;
  /**
   * Called once the quotation and its lines exist. `mode` is the button Sales pressed and `sent` whether
   * the send went through. `notice` is set when something did not save or the send failed, so the page
   * can tell Sales.
   */
  onCreated: (inquiry: CommercialInquiryDto, result: { mode: IntakeSubmitMode; sent: boolean; notice?: string }) => void;
}

export const RfqIntakeWorkspace: React.FC<Props> = ({ onCancel, onCreated }) => {
  const nq = useNewQuotation(onCreated);
  const { ready, canSend, marketRegion, busy, stillNeeded, chosen, submit } = nq;
  const [askCosting, setAskCosting] = useState(false);

  const actions = (
    <>
      {nq.lines.length > 0 && (
        <span className="text-xs tabular-nums text-[#3373b5]" aria-live="polite">
          {chosen.length} line{chosen.length === 1 ? '' : 's'} chosen
        </span>
      )}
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
          setAskCosting((v) => !v);
        }}
        title={!canSend ? 'Only Sales sends quotations.' : stillNeeded}
        aria-expanded={askCosting}
        data-testid="intake-send-costing"
      >
        Send to Costing
      </button>
      <button
        type="button"
        className="eq-btn"
        disabled={!ready || !canSend || !marketRegion || busy !== 'none'}
        onClick={() => void submit('technical_office')}
        title={!canSend ? 'Only Sales sends quotations.' : stillNeeded ?? (!marketRegion ? 'Choose the region first.' : undefined)}
        data-testid="intake-send-technical-office"
      >
        <Send className="h-4 w-4" aria-hidden />
        {busy === 'technical_office' ? 'Sending…' : 'Send to Technical Office'}
      </button>
    </>
  );

  return (
    <div className="space-y-4 text-black" data-testid="new-quotation">
      <PageHeader
        className="mb-0"
        breadcrumbs={[{ label: 'Sales quotations', onClick: onCancel }, { label: 'New quotation' }]}
        title={<>NEW QUOTATION</>}
        description="Choose the customer, attach the request and send it to the Technical Office. They add the cables from your files."
        actions={actions}
      />

      {askCosting && (
        <section className="eq-card space-y-2 bg-[#f4f8fc] p-4" data-testid="intake-costing-question">
          <label className="eq-label">
            <span className="font-semibold">QUESTION FOR COSTING *</span>
            <textarea
              rows={3}
              className="eq-input"
              value={nq.question}
              onChange={(e) => nq.setQuestion(e.target.value)}
              placeholder="What do you need Costing to answer?"
            />
          </label>
          <p className="m-0 text-xs text-slate-600">Costing answers you. The quotation still goes to the Technical Office before pricing.</p>
          <div className="flex gap-2">
            <button type="button" className="eq-btn" disabled={!ready || !nq.question.trim() || busy !== 'none'} onClick={() => void submit('costing')}>
              {busy === 'costing' ? 'Sending…' : 'Create and send to Costing'}
            </button>
            <button type="button" className="eq-btn2" disabled={busy !== 'none'} onClick={() => setAskCosting(false)}>
              Cancel
            </button>
          </div>
        </section>
      )}

      {nq.error && (
        <div role="alert" className="border border-[#f05335] bg-[#fcddd7] px-4 py-3 text-sm">
          {nq.error}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 space-y-4" style={{ flex: '999 1 620px' }}>
          <NewQuotationDetailsForm
            details={nq.details}
            dispatch={nq.dispatch}
            customerQuery={nq.customerQuery}
            onCustomerQuery={nq.setCustomerQuery}
            customerOptions={nq.customerOptions}
            customerSearchState={nq.customerSearchState}
            onRetryCustomerSearch={nq.retryCustomerSearch}
          />
          <NewQuotationLinesSection
            files={nq.files}
            onFiles={nq.setFiles}
            pasted={nq.pasted}
            onPasted={nq.setPasted}
            preview={nq.preview}
            lines={nq.lines}
            catalogNotice={nq.catalogNotice}
            onAddFromCatalog={nq.addFromCatalog}
            choices={nq.choices}
            onChoice={nq.setChoice}
            onAcceptExact={nq.acceptExact}
            reading={busy === 'reading'}
            disabled={busy !== 'none'}
            onRead={() => void nq.readWithAgent()}
          />
        </div>
        <aside className="space-y-4" style={{ flex: '1 1 280px' }}>
          <ReadinessPanel checks={nq.checks} />
          <CustomerQuestionsPanel questions={nq.preview?.questions || []} />
          {nq.preview && <AgentKeyPanel />}
        </aside>
      </div>
    </div>
  );
};
