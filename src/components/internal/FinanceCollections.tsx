import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ReleaseQueuePanel } from '../fulfillment/ReleaseQueuePanel';
import { CrmFinanceView } from '../crm/module/CrmFinanceView';
import { PageHeader } from '../ui/PageHeader';

/**
 * /internal/finance (rc6): live Finance work only — the Order release "Financial release" queue and the customer
 * finance data (credit limit / overdue, manual or Excel upload) that Order release stage 2 checks.
 * AR ledgers come from D365 F&O, which is not connected yet: no sample ledger is shown.
 */
export const FinanceCollections: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div className="space-y-5" data-testid="finance-workspace">
      <PageHeader
        title="Finance"
        description="Release orders financially and keep the customer credit data current. Order release stage 2 reads the latest credit limit and overdue amount from here."
        actions={
          <button type="button" className="eq-btn" onClick={() => navigate('/internal/order-release?stage=FINANCIAL_RELEASE')}>
            Open Financial release queue
          </button>
        }
        className="mb-0"
      />
      <ReleaseQueuePanel stage="FINANCIAL_RELEASE" title="Orders waiting for financial release" />
      <section className="eq-card p-0" aria-label="Customer finance data">
        <header className="border-b border-[#ccdcec] px-4 py-3">
          <h2 className="eq-h2">Customer finance data (credit & overdue)</h2>
          <p className="text-[13px] text-[#3373b5]">Upload the Finance Excel or enter a row manually. Source until D365 F&amp;O is connected.</p>
        </header>
        <div className="p-4">
          <CrmFinanceView />
        </div>
      </section>
      <section className="eq-card border-dashed px-4 py-3" aria-label="External integration">
        <h2 className="eq-h2">Accounts receivable ledger</h2>
        <p className="mt-1 text-[13px] text-[#3373b5]">External integration — D365 F&amp;O is not connected. Invoices and receipts are not shown here until it is.</p>
      </section>
    </div>
  );
};
