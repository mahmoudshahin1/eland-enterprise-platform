import { PageHeader } from '../ui/PageHeader';
import React, { useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { InquiryQuotationWorkspace } from '../inquiry-quotation/InquiryQuotationWorkspace';
import { SystemNotification } from '../../types';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { SalesWorkbench } from '../sales/SalesWorkbench';
import { RfqIntakeWorkspace } from '../inquiry-quotation/RfqIntakeWorkspace';
import type { SalesStatusCounts } from '../../domain/salesStatusGroups';

interface SalesQuotationsProps {
  onAddNotification?: (notif: SystemNotification) => void;
}

type Tab = 'requests' | 'rfq_intake' | 'custom_cables' | 'quotations';

const tabClass = (active: boolean) =>
  `border-b-[3px] px-[14px] py-3 text-[14px] tabular-nums ${
    active ? 'border-accent-500 text-brand-500 font-bold' : 'border-transparent text-black hover:text-brand-500'
  }`;

export const SalesQuotations: React.FC<SalesQuotationsProps> = ({ onAddNotification }) => {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const stateInquiryId = (location.state as { inquiryId?: string } | null)?.inquiryId;
  // Deep links: ?inquiry=<id> opens Inquiries & Quotes; ?request=<id> focuses Sales Requests / TCR.
  const inquiryParam = searchParams.get('inquiry') || undefined;
  const requestParam = searchParams.get('request');
  const tabParam = searchParams.get('tab');
  const deepInquiryId = inquiryParam || stateInquiryId;
  const [tab, setTab] = useState<Tab>(deepInquiryId && !requestParam ? 'quotations' : 'requests');
  const [quotationInquiryId, setQuotationInquiryId] = useState<string | undefined>(deepInquiryId);
  const [counts, setCounts] = useState<SalesStatusCounts | null>(null);
  const [cableCounts, setCableCounts] = useState<number | null>(null);

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        title="Sales quotations"
        description="Requests ready for Sales, custom cables back from Costing, and every inquiry and quote in one workbench."
      />
      <div role="tablist" aria-label="Sales workspace" className="flex bg-white border border-[#ccdcec]">
        <button type="button" role="tab" aria-selected={tab === 'requests'} className={tabClass(tab === 'requests')} onClick={() => setTab('requests')}>
          Sales Requests{counts ? ` (${counts.all})` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'rfq_intake'} className={tabClass(tab === 'rfq_intake')} onClick={() => setTab('rfq_intake')}>
          RFQ Intake
        </button>
        <button type="button" role="tab" aria-selected={tab === 'custom_cables'} className={tabClass(tab === 'custom_cables')} onClick={() => setTab('custom_cables')}>
          Custom Cables Ready for Sales{cableCounts !== null ? ` (${cableCounts})` : ''}
        </button>
        <button type="button" role="tab" aria-selected={tab === 'quotations'} className={tabClass(tab === 'quotations')} onClick={() => setTab('quotations')}>
          Inquiries &amp; Quotes
        </button>
      </div>

      <div hidden={tab !== 'requests'}>
        <SalesWorkbench
          focusRequestId={requestParam}
          onStatusCounts={setCounts}
          onOpenQuotation={(inquiryId) => {
            setQuotationInquiryId(inquiryId);
            setTab('quotations');
          }}
        />
      </div>
      {tab === 'rfq_intake' && (
        <RfqIntakeWorkspace
          onCancel={() => setTab('requests')}
          onCreated={(inquiry) => {
            setQuotationInquiryId(inquiry.id);
            setTab('quotations');
          }}
        />
      )}
      <div hidden={tab !== 'custom_cables'}>
        <CustomCableQueue stage="sales" onStatusCounts={(c) => setCableCounts(c.all)} />
      </div>
      {tab === 'quotations' && (
        <InquiryQuotationWorkspace
          key={quotationInquiryId ?? 'all'}
          title="Inquiries & Quotes"
          onAddNotification={onAddNotification}
          initialInquiryId={quotationInquiryId}
          initialTab={tabParam === 'workflow' || tabParam === 'workflow_status' ? 'workflow_status' : undefined}
          onNewInquiry={() => setTab('rfq_intake')}
        />
      )}
    </div>
  );
};
