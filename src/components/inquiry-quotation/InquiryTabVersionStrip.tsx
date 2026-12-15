import React from 'react';
import { VersionLabel } from '../ui/VersionLabel';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import type { InquiryWorkspaceTab } from './inquiryWorkspaceTabs';

const DOCUMENT_TABS: InquiryWorkspaceTab[] = ['documents', 'quotation', 'technical_offer', 'contract'];

/** Item 4: the line under the tab strip that says which version every tab, document and offer belongs to. */
export const InquiryTabVersionStrip: React.FC<{
  inquiry: CommercialInquiryDto;
  tab: InquiryWorkspaceTab;
  readOnlyEarlier: boolean;
}> = ({ inquiry, tab, readOnlyEarlier }) => (
  <div
    className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-slate-50/60 px-4 py-2 text-[11px] text-slate-600"
    data-testid="inquiry-tab-version"
  >
    <span className="font-semibold">
      {DOCUMENT_TABS.includes(tab) ? 'Documents and offer for' : 'Showing'}{' '}
      <span className="font-mono">{inquiry.inquiryNumber}</span>
    </span>
    <VersionLabel version={inquiry} />
    {readOnlyEarlier && <span className="font-semibold text-amber-700">Read-only earlier version</span>}
  </div>
);
