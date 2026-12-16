import React from 'react';
import { CommercialInquiryDetail } from '../inquiry-quotation/CommercialInquiryDetail';
import { ErrorBoundary } from '../common/ErrorBoundary';

interface CustomerInquiryDetailProps {
  inquiryId: string;
  onBack: () => void;
}

/**
 * Customer portal inquiry workspace — same 8 tabs as internal; costing content is commercial-facing only.
 * Wrapper (item 10): the screen is CommercialInquiryDetail in customer mode, whose header is the shared
 * PageHeader and ActionBar (CustomerInquiryDetailChrome / CustomerInquiryPrimaryActions).
 */
export const CustomerInquiryDetail: React.FC<CustomerInquiryDetailProps> = ({ inquiryId, onBack }) => {
  return (
    <ErrorBoundary fallbackTitle="Inquiry Workspace Notice">
      <CommercialInquiryDetail inquiryId={inquiryId} onBack={onBack} portalMode="customer" />
    </ErrorBoundary>
  );
};

