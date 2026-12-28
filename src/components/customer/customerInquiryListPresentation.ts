import { csvSafeText } from '../../domain/csvCell';
import type { BadgeTone } from '../ui';
import { rowTone, type RowTone } from '../ui/rowTone';
import { quotationExtrasTotal } from '../../domain/salesTerms';
import { customerRequestStageListLabel } from '../../domain/customerRequestStage';
import {
  displayInquiryNumber,
  portalInquiryEditable,
  isInquirySentOrSubmitted,
  portalCanceledSubtitle,
  portalLifecycleFromInquiry,
  portalLifecycleLabel,
} from '../../domain/inquiryPortalLifecycle';
import { inquiryVersionLabel, quotationVersionRow, type InquiryVersionRow } from '../../domain/inquiryVersioning';
import {
  INQUIRY_KPI_CARDS,
  QUOTATION_KPI_CARDS,
  inquiryKpiBucketLabel,
  inquiryKpiBucketOf,
  quotationKpiBucketLabel,
  quotationKpiBucketOf,
  type InquiryKpiBucket,
  type QuotationKpiBucket,
} from '../../domain/customerListKpi';
import {
  inquiryApplicationLabel,
  inquiryCableTypeLabel,
  inquiryMatchesCableTypeFilter,
} from '../../domain/inquiryCableTypeFilter';
import {
  resolveInquiryLineTotalLengthMeters,
  type CommercialInquiryDto,
  type CommercialInquiryLineDto,
  type CommercialQuotationListDto,
} from '../../services/commercialInquiryApiService';

export type CustomerInquiryWorkspaceTab = 'inquiries' | 'quotations';

export type CustomerInquiryRowAction = 'view' | 'copy' | 'edit' | 'continue' | 'view_quotation' | 'download_pdf';

type StatusFilterOption = { value: string; label: string };

function statusFilterOptions(cards: ReadonlyArray<{ bucket: string; label: string }>): StatusFilterOption[] {
  return [
    { value: '', label: 'All' },
    ...cards.filter((card) => card.bucket !== 'TOTAL').map((card) => ({ value: card.bucket, label: card.label })),
  ];
}

/** Status dropdown values are the KPI bucket codes, so a card and the dropdown filter identically. */
export const CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS: StatusFilterOption[] = statusFilterOptions(INQUIRY_KPI_CARDS);
export const CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS: StatusFilterOption[] = statusFilterOptions(QUOTATION_KPI_CARDS);

export const CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER = 'Search by Inquiry No., Project, Customer Reference...';
export const CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER = 'Search by Quotation No., Inquiry No., Project...';

/** Older deep links used portal lifecycle codes; map them onto the bucket codes. */
export function customerStatusFilterFromLegacyCode(code: string | undefined): string {
  switch (code) {
    case 'OPEN':
      return 'DRAFT';
    case 'NOT_SUBMITTED':
      return 'SUBMITTED';
    case 'ACCEPTED':
      return 'APPROVED';
    case 'CANCELED':
      return 'CANCELED';
    default:
      return code && INQUIRY_KPI_CARDS.some((card) => card.bucket === code) ? code : '';
  }
}

export function inquiryBucketTone(bucket: InquiryKpiBucket): BadgeTone {
  switch (bucket) {
    case 'DRAFT':
      return 'neutral';
    case 'SUBMITTED':
      return 'info';
    case 'APPROVED':
      return 'success';
    case 'ORDERED':
      return 'success';
    case 'CANCELED':
      return 'neutral';
    case 'SUPERSEDED':
      return 'neutral';
  }
}

/** The edge colour of a register row, from the tone of its status chip. */
export function customerRowTone(tone: BadgeTone): RowTone {
  return rowTone({ done: tone === 'success', active: tone === 'info' });
}

export function quotationBucketTone(bucket: QuotationKpiBucket): BadgeTone {
  switch (bucket) {
    case 'IN_PREPARATION':
      return 'neutral';
    case 'SUBMITTED':
      return 'info';
    case 'APPROVED':
      return 'success';
    case 'ORDERED':
      return 'success';
    case 'CLOSED':
      return 'neutral';
  }
}

export const CUSTOMER_CABLE_TYPE_FILTERS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'power', label: 'Power Cable' },
  { value: 'control', label: 'Control Cable' },
  { value: 'instrumentation', label: 'Instrumentation' },
  { value: 'lv', label: 'LV' },
  { value: 'mv', label: 'MV' },
];

export const CUSTOMER_INQUIRY_TIMELINE = [
  { id: 'draft', label: 'Draft' },
  { id: 'submitted', label: 'Submitted' },
  { id: 'review', label: 'Technical Review' },
  { id: 'quotation', label: 'Quotation' },
  { id: 'closed', label: 'Closed' },
] as const;

const COSTING_LEAK_RE = /costing|raw material|manufacturing cost|g&a|margin|formula/i;

export function customerFacingInquiryStatusLabel(status: string, metadata?: unknown): string {
  const lifecycle = portalLifecycleFromInquiry({ status, commercialMetadata: metadata });
  // A VIP draft is "Calculated" after Calculate (still the customer's to edit) and "Sent to Sales" once the
  // customer pressed Approve & Send to Sales. Other statuses keep the shared label.
  if (lifecycle === 'NOT_SUBMITTED' && String(status || '').toUpperCase() === 'DRAFT') {
    return isInquirySentOrSubmitted({ status, commercialMetadata: metadata }) ? 'Sent to Sales' : 'Calculated';
  }
  const label = portalLifecycleLabel(lifecycle);
  // Customer-facing list copy follows the portal KPI vocabulary (Canceled).
  // Keep the shared lifecycle helper's existing operational spelling isolated here.
  return label === 'Cancelled' ? 'Canceled' : label;
}

export function customerFacingInquiryStatusTone(status: string, metadata?: unknown): BadgeTone {
  switch (portalLifecycleFromInquiry({ status, commercialMetadata: metadata })) {
    case 'OPEN':
      return 'neutral';
    case 'NOT_SUBMITTED':
      return 'info';
    case 'CANCELED':
      return 'neutral';
    case 'ACCEPTED':
      return 'copper';
  }
}

export function customerFacingLineStatusLabel(status?: string | null): string {
  switch ((status || '').toUpperCase()) {
    case 'DRAFT':
      return 'Draft';
    case 'CONFIGURATION_REQUIRED':
      return 'Configuration Required';
    case 'TECHNICAL_OFFICE_REQUIRED':
      return 'Under Review';
    case 'CABLE_VALIDATED':
      return 'Reviewed';
    case 'COSTING_NOT_READY':
      return 'In Progress';
    case 'COSTING_READY':
    case 'READY_FOR_QUOTATION':
      return 'Ready for Quotation';
    case 'CANCELLED':
      return 'Cancelled';
    default:
      return status ? customerFacingInquiryStatusLabel(status) : 'Draft';
  }
}

export function formatCustomerListDate(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value).slice(0, 10);
  return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatCustomerQuantityMeters(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '—';
  return `${Math.round(meters).toLocaleString('en-GB')} m`;
}

export function inquiryTotalQuantityMeters(inquiry: CommercialInquiryDto): number {
  const lines = inquiry.lines || [];
  if (!lines.length) return 0;
  return lines.reduce((sum, line) => sum + resolveInquiryLineTotalLengthMeters(line), 0);
}

export function lineQuantityMeters(line: CommercialInquiryLineDto): number {
  return resolveInquiryLineTotalLengthMeters(line);
}

export function customerCableTypeLabel(inquiry: CommercialInquiryDto): string {
  return inquiryCableTypeLabel(inquiry);
}

export function customerApplicationLabel(inquiry: CommercialInquiryDto): string {
  return inquiryApplicationLabel(inquiry);
}

export { inquiryMatchesCableTypeFilter };

export function inquiryHasCustomerQuotation(inquiry: CommercialInquiryDto): boolean {
  if ((inquiry.status || '').toUpperCase() === 'QUOTED') return true;
  return (inquiry.quotations || []).some((quotation) => Boolean(quotation.quotationNumber));
}

export function customerInquiryRowActions(inquiry: CommercialInquiryDto): CustomerInquiryRowAction[] {
  const actions: CustomerInquiryRowAction[] = ['view', 'copy'];
  if (portalInquiryEditable(inquiry)) {
    actions.push('continue');
    actions.push('edit');
  }
  if (inquiryHasCustomerQuotation(inquiry)) {
    actions.push('view_quotation');
    actions.push('download_pdf');
  }
  return actions;
}

export function customerInquiryDestination(inquiry: CommercialInquiryDto): string {
  const meta =
    inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object'
      ? (inquiry.commercialMetadata as Record<string, unknown>)
      : {};
  const destination = String(meta.deliveryDestination || meta.destinationPortCode || '').trim();
  const incoterm = String(inquiry.incoterms || meta.incoterms || '').trim();
  if (destination && incoterm) return `${destination}, ${incoterm}`;
  return destination || incoterm || '—';
}

export function customerInquiryTimelineState(status: string): Array<{
  id: string;
  label: string;
  state: 'complete' | 'current' | 'upcoming';
}> {
  const s = (status || '').toUpperCase();
  let currentIndex = 0;
  if (s === 'DRAFT') currentIndex = 0;
  else if (s === 'SUBMITTED') currentIndex = 1;
  else if (s === 'UNDER_REVIEW' || s === 'ENGINEERING_REVIEW' || s === 'ENGINEERING_BLOCKED') currentIndex = 2;
  else if (s === 'READY_FOR_COMMERCIAL' || s === 'QUOTED') currentIndex = 3;
  else if (s === 'CLOSED' || s === 'CANCELLED') currentIndex = 4;
  else currentIndex = 1;

  return CUSTOMER_INQUIRY_TIMELINE.map((step, index) => ({
    id: step.id,
    label: step.label,
    state: index < currentIndex ? 'complete' : index === currentIndex ? 'current' : 'upcoming',
  }));
}

export type CustomerInquiryListRow = {
  id: string;
  inquiryNumber: string;
  /** Item 10.3: the version text comes from the one shared label (inquiryVersionLabel / VersionLabel). */
  versionLabel: string;
  versionRow: InquiryVersionRow;
  createdDate: string;
  projectName: string;
  cableType: string;
  application: string;
  quantityLabel: string;
  status: string;
  statusLabel: string;
  statusDetail: string | null;
  statusTone: BadgeTone;
  lastUpdated: string;
  lineCount: number;
  actions: CustomerInquiryRowAction[];
};

export function buildCustomerInquiryListRow(inquiry: CommercialInquiryDto): CustomerInquiryListRow {
  const bucket = inquiryKpiBucketOf({
    status: inquiry.status,
    isCurrent: inquiry.isCurrent !== false,
    commercialMetadata: inquiry.commercialMetadata,
  });
  return {
    id: inquiry.id,
    inquiryNumber: displayInquiryNumber(inquiry),
    versionLabel: inquiryVersionLabel(inquiry).text,
    versionRow: inquiry,
    createdDate: formatCustomerListDate(inquiry.inquiryDate || inquiry.createdAt),
    projectName: inquiry.projectName || inquiry.customerReference || '—',
    cableType: customerCableTypeLabel(inquiry),
    application: customerApplicationLabel(inquiry),
    quantityLabel: formatCustomerQuantityMeters(inquiryTotalQuantityMeters(inquiry)),
    status: inquiry.status,
    // The Submitted card also holds a calculated draft: the row says what its page says, "Calculated" until it is sent.
    statusLabel: bucket === 'SUBMITTED' ? customerFacingInquiryStatusLabel(inquiry.status, inquiry.commercialMetadata) : inquiryKpiBucketLabel(bucket),
    // Where the request is (Technical review, Costing, ...) when the server sent it; a cancellation note first.
    statusDetail: portalCanceledSubtitle(inquiry.commercialMetadata) ?? customerRequestStageListLabel(inquiry.customerStage),
    statusTone: inquiryBucketTone(bucket),
    lastUpdated: formatCustomerListDate(inquiry.updatedAt || inquiry.inquiryDate),
    lineCount: inquiry.lines?.length || 0,
    actions: customerInquiryRowActions(inquiry),
  };
}

export type CustomerQuotationListRow = {
  id: string;
  inquiryId: string;
  quotationNumber: string;
  versionLabel: string;
  versionRow: InquiryVersionRow;
  inquiryNumber: string;
  projectName: string;
  issuedDate: string;
  validUntil: string;
  statusLabel: string;
  statusTone: BadgeTone;
  totalLabel: string;
  currency: string;
};

export function sanitizeCustomerQuotationListItem(
  quotation: CommercialQuotationListDto,
  now: Date = new Date()
): CustomerQuotationListRow {
  const bucket = quotationKpiBucketOf(
    {
      status: quotation.status,
      isCurrent: quotation.isCurrent !== false,
      validUntil: quotation.validUntil,
      inquiryStatus: quotation.inquiry?.status,
      inquiryCommercialMetadata: quotation.inquiry?.commercialMetadata,
    },
    now
  );
  const currency = quotation.currency || 'USD';
  // offerTotal: the issued offer's own total, when the server has one (VIP: with its sea freight).
  const selling = quotation.offerTotal != null ? Number(quotation.offerTotal) : quotation.sellingPrice != null ? Number(quotation.sellingPrice) + (quotationExtrasTotal(Number(quotation.sellingPrice), quotation.inquiry?.commercialMetadata, currency) ?? 0) : NaN;
  return {
    id: quotation.id,
    inquiryId: quotation.inquiryId,
    quotationNumber: quotation.quotationNumber,
    versionLabel: inquiryVersionLabel(quotationVersionRow(quotation)).text,
    versionRow: quotationVersionRow(quotation),
    inquiryNumber: displayInquiryNumber({
      inquiryNumber: quotation.inquiry?.inquiryNumber,
      commercialMetadata: quotation.inquiry?.commercialMetadata,
    }) || '—',
    projectName: quotation.inquiry?.projectName || quotation.inquiry?.customerReference || '—',
    // A quotation that is not issued has no issue date and no validity yet: the day it was saved is neither.
    issuedDate: formatCustomerListDate(quotation.issuedAt),
    validUntil: formatCustomerListDate(quotation.issuedAt ? quotation.validUntil : null),
    statusLabel: quotationKpiBucketLabel(bucket),
    statusTone: quotationBucketTone(bucket),
    totalLabel:
      Number.isFinite(selling) && selling > 0
        ? `${currency} ${selling.toLocaleString(undefined, { maximumFractionDigits: 2 })}`
        : '—',
    currency,
  };
}

export function exportInquiryListCsv(rows: CustomerInquiryListRow[]): string {
  const header = [
    'Inquiry No.',
    'Created Date',
    'Project Name/Reference',
    'Cable Type',
    'Application',
    'Quantity',
    'Status',
    'Last Updated',
  ];
  const body = rows.map((row) =>
    [
      row.inquiryNumber,
      row.createdDate,
      row.projectName,
      row.cableType,
      row.application,
      row.quantityLabel,
      row.statusLabel,
      row.lastUpdated,
    ]
      .map((value) => `"${csvSafeText(value).replace(/"/g, '""')}"`)
      .join(',')
  );
  return `${header.join(',')}\n${body.join('\n')}`;
}

export function presentationContainsCostingLeak(text: string): boolean {
  return COSTING_LEAK_RE.test(text);
}
