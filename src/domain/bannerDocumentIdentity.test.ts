import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickVersionQuotation, resolveBannerDocumentIdentity, type BannerQuotationRef } from './bannerDocumentIdentity';

const INQ = 'INQ-26-11-000023';
const q = (over: Partial<BannerQuotationRef>): BannerQuotationRef => ({
  quotationNumber: 'QUO26-00004',
  versionNo: 1,
  status: 'ACCEPTED',
  createdAt: '2026-11-24T10:00:00Z',
  ...over,
});

describe('banner document identity', () => {
  it('draft_isInquiryNoSecondary', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'DRAFT', quotations: [] });
    assert.deepEqual(id, { kind: 'INQUIRY', title: `Inquiry / ${INQ}`, documentNumber: INQ, breadcrumbLeaf: 'Inquiry', secondaryRef: null });
  });

  it('submitted_isInquiry even when a quotation is being prepared', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'SUBMITTED', quotations: [q({ status: 'OPEN' })] });
    assert.equal(id.kind, 'INQUIRY');
  });

  it('approved_isQuotationWithInquiryRef', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'APPROVED', quotations: [q({})] });
    assert.equal(id.title, 'Quotation / QUO26-00004');
    assert.equal(id.breadcrumbLeaf, 'Quotation');
    assert.equal(id.secondaryRef, `Inquiry Ref: ${INQ}`);
  });

  it('approvedWithoutQuotationForVersion_fallsBackToInquiry', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 2, lifecycle: 'APPROVED', quotations: [q({ versionNo: 1 })] });
    assert.equal(id.kind, 'INQUIRY');
  });

  it('ordered_isSalesOrderWithBothRefs', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'ORDERED', quotations: [q({})], salesOrderNumber: 'SO26-00001' });
    assert.equal(id.title, 'Sales Order / SO26-00001');
    assert.equal(id.breadcrumbLeaf, 'Sales Order');
    assert.equal(id.secondaryRef, `Quotation Ref: QUO26-00004 · Inquiry Ref: ${INQ}`);
  });

  it('orderedWithoutSoNumber_fallsBackToQuotation', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'ORDERED', quotations: [q({})] });
    assert.equal(id.kind, 'QUOTATION');
    const same = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'ORDERED', quotations: [q({})], salesOrderNumber: 'QUO26-00004' });
    assert.equal(same.kind, 'QUOTATION');
  });

  it('canceledV1_showsV1IssuedQuotation_notV2', () => {
    const quotations = [q({ quotationNumber: 'QUO26-00009', versionNo: 2, status: 'SUBMITTED' }), q({ quotationNumber: 'QUO26-00004', versionNo: 1, status: 'SUPERSEDED' })];
    const v1 = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'CANCELED', quotations });
    assert.equal(v1.documentNumber, 'QUO26-00004');
    const v2 = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 2, lifecycle: 'CANCELED', quotations });
    assert.equal(v2.documentNumber, 'QUO26-00009');
  });

  it('canceled with nothing issued shows the inquiry', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'CANCELED', quotations: [q({ status: 'DRAFT' })] });
    assert.equal(id.kind, 'INQUIRY');
  });

  it('supersededV1_withSalesOrder_showsSalesOrder', () => {
    const id = resolveBannerDocumentIdentity({ inquiryNumber: INQ, versionNo: 1, lifecycle: 'SUPERSEDED', quotations: [q({ status: 'SUPERSEDED' })], salesOrderNumber: 'SO26-00001' });
    assert.equal(id.kind, 'SALES_ORDER');
    assert.equal(id.documentNumber, 'SO26-00001');
  });

  it('pickVersionQuotation_ignoresArrayOrder: accepted beats submitted, newest wins a tie', () => {
    const list = [
      q({ quotationNumber: 'V2', versionNo: 2, status: 'SUBMITTED' }),
      q({ quotationNumber: 'V1-old', versionNo: 1, status: 'SUBMITTED', createdAt: '2026-11-20T00:00:00Z' }),
      q({ quotationNumber: 'V1-new', versionNo: 1, status: 'SUBMITTED', createdAt: '2026-11-23T00:00:00Z' }),
      q({ quotationNumber: 'V1-draft', versionNo: 1, status: 'DRAFT' }),
    ];
    assert.equal(pickVersionQuotation(list, 1)?.quotationNumber, 'V1-new');
    assert.equal(pickVersionQuotation([...list].reverse(), 1)?.quotationNumber, 'V1-new');
    assert.equal(pickVersionQuotation([...list, q({ quotationNumber: 'V1-acc', versionNo: 1 })], 1)?.quotationNumber, 'V1-acc');
    assert.equal(pickVersionQuotation(list, 3), null);
  });

  it('a quotation Sales made reads "Quotation QUO… · Vn" with the customer reference (Block 2)', () => {
    const id = resolveBannerDocumentIdentity({
      inquiryNumber: 'QUO26-00002',
      versionNo: 1,
      lifecycle: 'DRAFT',
      quotations: [],
      salesQuotation: { customerReference: 'PO-7781' },
    });
    assert.equal(id.title, 'Quotation QUO26-00002 · V1');
    assert.equal(id.secondaryRef, 'Customer ref: PO-7781');
    assert.equal(id.kind, 'QUOTATION');
    const noRef = resolveBannerDocumentIdentity({ inquiryNumber: 'QUO26-00002', versionNo: 2, lifecycle: 'APPROVED', quotations: [], salesQuotation: {} });
    assert.equal(noRef.title, 'Quotation QUO26-00002 · V2');
    assert.equal(noRef.secondaryRef, null);
    const ordered = resolveBannerDocumentIdentity({
      inquiryNumber: 'QUO26-00002',
      versionNo: 1,
      lifecycle: 'ORDERED',
      quotations: [],
      salesOrderNumber: 'SO26-00001',
      salesQuotation: { customerReference: 'PO-7781' },
    });
    assert.equal(ordered.title, 'Sales Order / SO26-00001');
    assert.equal(ordered.secondaryRef, 'Quotation Ref: QUO26-00002 · V1 · Customer ref: PO-7781');
  });
});
