export type InquiryWorkspaceTab =
  | 'overview'
  | 'workflow_status'
  | 'lines'
  | 'costing'
  | 'drum_plan'
  | 'cutting'
  | 'container_study'
  | 'documents'
  | 'quotation'
  | 'activity'
  | 'technical_offer'
  | 'notes'
  | 'history'
  | 'audit'
  | 'contract';

export const CANONICAL_INTERNAL_TABS: InquiryWorkspaceTab[] = [
  'overview',
  'lines',
  'costing',
  'drum_plan',
  'cutting',
  'container_study',
  'documents',
  'quotation',
  'activity',
];

/** Customer portal uses the same inquiry workspace shell as internal users. */
export const CUSTOMER_PORTAL_TABS: InquiryWorkspaceTab[] = [...CANONICAL_INTERNAL_TABS];

const TAB_LABELS: Record<InquiryWorkspaceTab, string> = {
  overview: 'Overview',
  workflow_status: 'Workflow',
  lines: 'Cables',
  costing: 'Costing',
  drum_plan: 'Drums',
  cutting: 'Cutting',
  container_study: 'Container Study',
  documents: 'Documents',
  quotation: 'Quotation',
  activity: 'Activity',
  technical_offer: 'Technical Offer',
  notes: 'Notes',
  history: 'Versions',
  audit: 'Audit Trail',
  contract: 'Submit & contract',
};

export const DRUMS_AND_CUTTING_LABEL = 'Drums & cutting';

export interface InquiryTabCounts {
  lineCount: number;
  documentCount: number;
  quotationCount: number;
  technicalOfferCount?: number;
  notesCount?: number;
  historyCount?: number;
  activityCount?: number;
}

export function resolveInquiryWorkspaceTabs(input: {
  isCustomer: boolean;
  canViewCosting: boolean;
  canViewExtendedInternal: boolean;
  isStandardWorkflow?: boolean;
  /** Customer step 6 (rc7): the VIP fast track ends with Submit & contract. */
  withContract?: boolean;
  /** rc7: internal users see the workflow status & lifecycle tab on every inquiry. */
  withWorkflowStatus?: boolean;
  /**
   * Block 2 (UX review), staff on a quotation Sales made: Drums and Cutting show the same page, so they are one
   * "Drums & cutting" tab. A Sales representative there also does not get the Costing workbench or the Audit Trail.
   * Never set for the customer.
   */
  salesQuotation?: { salesRepresentative: boolean } | null;
  counts: InquiryTabCounts;
}): { id: InquiryWorkspaceTab; label: string; count?: number }[] {
  const base = (input.isCustomer ? CUSTOMER_PORTAL_TABS : CANONICAL_INTERNAL_TABS).filter((tab) => {
    if (tab === 'costing' && (input.isCustomer || !input.canViewCosting)) return false;
    return true;
  });

  const tabs = [...base];
  if (input.isStandardWorkflow || (input.withWorkflowStatus && !input.isCustomer)) {
    const overviewIndex = tabs.indexOf('overview');
    if (overviewIndex >= 0) {
      tabs.splice(overviewIndex + 1, 0, 'workflow_status');
    } else {
      tabs.unshift('workflow_status');
    }
  }

  if (!input.isCustomer && input.canViewExtendedInternal) {
    tabs.push('technical_offer', 'notes', 'history', 'audit');
  } else {
    // Item 7 (decision B): the customer and every internal role see the inquiry's versions.
    tabs.push('history');
  }
  if (input.isCustomer && input.withContract) tabs.push('contract');

  const salesQuotation = !input.isCustomer ? input.salesQuotation : null;
  const shown = salesQuotation
    ? tabs.filter(
        (id) => id !== 'cutting' && !(salesQuotation.salesRepresentative && (id === 'costing' || id === 'audit'))
      )
    : tabs;

  return shown.map((id) => {
    const entry: { id: InquiryWorkspaceTab; label: string; count?: number } = {
      id,
      label: salesQuotation && id === 'drum_plan' ? DRUMS_AND_CUTTING_LABEL : TAB_LABELS[id],
    };
    if (id === 'lines') entry.count = input.counts.lineCount;
    if (id === 'documents') entry.count = input.counts.documentCount;
    if (id === 'quotation') entry.count = input.counts.quotationCount;
    if (id === 'technical_offer') entry.count = input.counts.technicalOfferCount;
    if (id === 'notes') entry.count = input.counts.notesCount;
    if (id === 'history') entry.count = input.counts.historyCount;
    if (id === 'activity') entry.count = input.counts.activityCount;
    return entry;
  });
}

export function normalizeInquiryTab(
  tab: InquiryWorkspaceTab,
  allowed: InquiryWorkspaceTab[]
): InquiryWorkspaceTab {
  if (allowed.includes(tab)) return tab;
  // One "Drums & cutting" tab (Sales quotation, staff): the Cutting tab opens it.
  if (tab === 'cutting' && allowed.includes('drum_plan')) return 'drum_plan';
  return allowed[0] ?? 'overview';
}
