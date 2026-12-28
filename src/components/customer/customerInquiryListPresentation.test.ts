import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CommercialInquiryDto } from '../../services/commercialInquiryApiService';
import {
  buildCustomerInquiryListRow,
  customerCableTypeLabel,
  customerApplicationLabel,
  customerFacingInquiryStatusLabel,
  customerFacingLineStatusLabel,
  customerInquiryRowActions,
  customerInquiryTimelineState,
  exportInquiryListCsv,
  formatCustomerQuantityMeters,
  inquiryMatchesCableTypeFilter,
  presentationContainsCostingLeak,
  CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER,
  CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS,
  CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER,
  CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS,
  customerStatusFilterFromLegacyCode,
  sanitizeCustomerQuotationListItem,
} from './customerInquiryListPresentation';

function inquiry(overrides: Partial<CommercialInquiryDto> = {}): CommercialInquiryDto {
  return {
    id: 'inq-1',
    inquiryNumber: 'INQ-2026-0012',
    customerId: 'cust-a',
    customerName: 'ELAND Cables',
    inquiryDate: '2026-09-15T00:00:00.000Z',
    currency: 'USD',
    status: 'DRAFT',
    projectName: 'New Port Project',
    customerReference: 'NP-2026-001',
    updatedAt: '2026-09-15T12:00:00.000Z',
    lines: [
      {
        id: 'line-1',
        lineNumber: 1,
        cableDescription: 'CU/XLPE/PVC Power Cable 4C x 240 mm² 0.6/1 kV',
        requestedQuantity: 5,
        requestedLengthMeters: 5000,
        quantityUom: 'm',
        status: 'DRAFT',
      },
    ],
    ...overrides,
  };
}

describe('customer inquiry list presentation', () => {
  it('maps backend statuses to customer-facing labels without costing language', () => {
    assert.equal(customerFacingInquiryStatusLabel('ENGINEERING_REVIEW'), 'Submitted');
    assert.equal(customerFacingInquiryStatusLabel('ENGINEERING_BLOCKED'), 'Submitted');
    assert.equal(customerFacingInquiryStatusLabel('READY_FOR_COMMERCIAL'), 'Submitted');
    assert.equal(customerFacingInquiryStatusLabel('QUOTED'), 'Submitted');
    assert.equal(customerFacingInquiryStatusLabel('DRAFT'), 'Draft');
    assert.equal(customerFacingInquiryStatusLabel('DRAFT', { portalLifecycle: 'NOT_SUBMITTED' }), 'Calculated');
    assert.equal(
      customerFacingInquiryStatusLabel('DRAFT', { portalLifecycle: 'NOT_SUBMITTED', submittedToSales: true }),
      'Sent to Sales'
    );
    assert.equal(customerFacingInquiryStatusLabel('CANCELLED'), 'Canceled');
    assert.equal(customerFacingInquiryStatusLabel('CLOSED'), 'Approved');
    assert.equal(customerFacingLineStatusLabel('COSTING_NOT_READY'), 'In Progress');
    assert.equal(customerFacingLineStatusLabel('COSTING_READY'), 'Ready for Quotation');
    assert.equal(presentationContainsCostingLeak(customerFacingLineStatusLabel('COSTING_NOT_READY')), false);
  });

  it('builds the status dropdown of each tab from its KPI cards', () => {
    assert.deepEqual(
      CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS.map((option) => option.value),
      ['', 'DRAFT', 'SUBMITTED', 'APPROVED', 'ORDERED', 'CANCELED']
    );
    assert.deepEqual(
      CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS.map((option) => option.value),
      ['', 'IN_PREPARATION', 'SUBMITTED', 'APPROVED', 'ORDERED', 'CLOSED']
    );
    assert.equal(
      CUSTOMER_INQUIRY_STATUS_FILTER_OPTIONS.find((option) => option.value === 'ORDERED')?.label,
      'Converted to Order'
    );
  });

  it('uses quotation wording on the Quotations tab', () => {
    assert.equal(CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER, 'Search by Quotation No., Inquiry No., Project...');
    assert.match(CUSTOMER_INQUIRY_SEARCH_PLACEHOLDER, /Inquiry No\./);
    assert.doesNotMatch(CUSTOMER_QUOTATION_SEARCH_PLACEHOLDER, /Product|Customer Reference/);
    assert.equal(
      CUSTOMER_QUOTATION_STATUS_FILTER_OPTIONS.some((option) => option.label === 'Draft' || option.label === 'Canceled'),
      false
    );
  });

  it('maps older lifecycle deep links onto bucket codes', () => {
    assert.equal(customerStatusFilterFromLegacyCode('OPEN'), 'DRAFT');
    assert.equal(customerStatusFilterFromLegacyCode('NOT_SUBMITTED'), 'SUBMITTED');
    assert.equal(customerStatusFilterFromLegacyCode('ACCEPTED'), 'APPROVED');
    assert.equal(customerStatusFilterFromLegacyCode('CANCELED'), 'CANCELED');
    assert.equal(customerStatusFilterFromLegacyCode('ORDERED'), 'ORDERED');
    assert.equal(customerStatusFilterFromLegacyCode('ENGINEERING_REVIEW'), '');
    assert.equal(customerStatusFilterFromLegacyCode(undefined), '');
  });

  it('labels inquiry rows from the same bucket the KPI cards count', () => {
    assert.equal(buildCustomerInquiryListRow(inquiry()).statusLabel, 'Draft');
    assert.equal(
      buildCustomerInquiryListRow(inquiry({ status: 'QUOTED', commercialMetadata: { portalLifecycle: 'ACCEPTED' } })).statusLabel,
      'Approved'
    );
    assert.equal(
      buildCustomerInquiryListRow(
        inquiry({ status: 'QUOTED', commercialMetadata: { portalLifecycle: 'ACCEPTED', releasedSalesOrderId: 'so-1' } })
      ).statusLabel,
      'Converted to Order'
    );
    assert.equal(buildCustomerInquiryListRow(inquiry({ status: 'CANCELLED' })).statusLabel, 'Canceled');
    assert.equal(buildCustomerInquiryListRow(inquiry({ isCurrent: false })).statusLabel, 'Superseded');
  });

  it('derives cable type, application and quantity from live line data', () => {
    const row = buildCustomerInquiryListRow(inquiry());
    assert.equal(row.inquiryNumber, 'INQ-2026-0012');
    assert.equal(row.projectName, 'New Port Project');
    assert.equal(customerCableTypeLabel(inquiry()), 'Power Cable');
    assert.equal(customerApplicationLabel(inquiry()), 'LV');
    assert.equal(row.quantityLabel, formatCustomerQuantityMeters(5000));
    assert.equal(inquiryMatchesCableTypeFilter(inquiry(), 'power'), true);
    assert.equal(inquiryMatchesCableTypeFilter(inquiry(), 'mv'), false);
  });

  it('only offers quotation actions when a quotation exists', () => {
    assert.deepEqual(customerInquiryRowActions(inquiry()), ['view', 'copy', 'continue', 'edit']);
    assert.deepEqual(
      customerInquiryRowActions(inquiry({ status: 'SUBMITTED' })),
      ['view', 'copy', 'continue', 'edit']
    );
    assert.deepEqual(
      customerInquiryRowActions(inquiry({ status: 'CANCELLED' })),
      ['view', 'copy']
    );
    assert.deepEqual(
      customerInquiryRowActions(
        inquiry({
          status: 'QUOTED',
          quotations: [{ quotationNumber: 'QUO-26-00015', status: 'SUBMITTED' }],
        })
      ),
      ['view', 'copy', 'continue', 'edit', 'view_quotation', 'download_pdf']
    );
  });

  it('builds a customer timeline without a costing stage', () => {
    const steps = customerInquiryTimelineState('ENGINEERING_REVIEW');
    assert.deepEqual(
      steps.map((step) => step.label),
      ['Draft', 'Submitted', 'Technical Review', 'Quotation', 'Closed']
    );
    assert.equal(
      steps.some((step) => presentationContainsCostingLeak(step.label)),
      false
    );
    assert.equal(steps.find((step) => step.id === 'review')?.state, 'current');
  });

  it('sanitizes quotation list rows to commercial-offer fields', () => {
    const row = sanitizeCustomerQuotationListItem({
      id: 'q-1',
      quotationNumber: 'QUO-26-00015',
      inquiryId: 'inq-1',
      status: 'ACCEPTED',
      versionNo: 2,
      issuedAt: '2026-09-15T00:00:00.000Z',
      validUntil: '2026-10-15T00:00:00.000Z',
      sellingPrice: 12500,
      currency: 'USD',
      commercialOfferStatus: 'ISSUED',
      inquiry: {
        inquiryNumber: 'INQ-2026-0012',
        projectName: 'New Port Project',
        status: 'DRAFT',
        commercialMetadata: { portalLifecycle: 'ACCEPTED' },
      },
    });
    assert.equal(row.quotationNumber, 'QUO-26-00015');
    assert.equal(row.statusLabel, 'Approved');
    assert.equal(row.versionLabel, 'V2 · Approved');
    assert.match(row.totalLabel, /12,500/);
    assert.equal('materialCostTotal' in row, false);
  });

  it('exports the visible list as CSV without inventing rows', () => {
    const csv = exportInquiryListCsv([buildCustomerInquiryListRow(inquiry())]);
    assert.match(csv, /INQ-2026-0012/);
    assert.match(csv, /New Port Project/);
    assert.equal(csv.split('\n').length, 2);
  });
});

describe('a quotation that is not issued, in the customer list', () => {
  it('shows a dash for the issue date and for the validity', () => {
    const row = sanitizeCustomerQuotationListItem({
      id: 'q', inquiryId: 'i', quotationNumber: 'Draft', versionNo: 1, status: 'DRAFT', currency: 'USD', sellingPrice: 10,
      createdAt: '2026-12-26T10:00:00Z', validUntil: '2027-02-24T00:00:00Z', issuedAt: null,
    } as never);
    assert.equal(row.issuedDate, '—');
    assert.equal(row.validUntil, '—');
  });
});
