import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INQUIRY_KPI_BUCKETS,
  INQUIRY_KPI_CARDS,
  QUOTATION_KPI_BUCKETS,
  QUOTATION_KPI_CARDS,
  countKpiBuckets,
  inquiryKpiBucketOf,
  quotationKpiBucketOf,
  type InquiryKpiRow,
  type QuotationKpiRow,
} from './customerListKpi';
import { isInquiryOrdered } from './inquiryOrderState';

const NOW = new Date('2026-11-24T10:00:00Z');

function inquiry(over: Partial<InquiryKpiRow> & { portalLifecycle?: string; meta?: Record<string, unknown> }): InquiryKpiRow {
  const { portalLifecycle, meta, ...rest } = over;
  return {
    status: 'DRAFT',
    isCurrent: true,
    commercialMetadata: { ...(portalLifecycle ? { portalLifecycle } : {}), ...(meta || {}) },
    ...rest,
  };
}

function quotation(over: Partial<QuotationKpiRow> & { inquiryMeta?: Record<string, unknown> }): QuotationKpiRow {
  const { inquiryMeta, ...rest } = over;
  return {
    status: 'SUBMITTED',
    isCurrent: true,
    validUntil: '2026-12-24T00:00:00Z',
    inquiryStatus: 'QUOTED',
    inquiryCommercialMetadata: inquiryMeta || {},
    ...rest,
  };
}

const MIXED_INQUIRIES: InquiryKpiRow[] = [
  inquiry({ status: 'DRAFT' }),
  inquiry({ status: 'DRAFT' }),
  inquiry({ status: 'SUBMITTED' }),
  inquiry({ status: 'UNDER_REVIEW' }),
  inquiry({ status: 'QUOTED', portalLifecycle: 'ACCEPTED' }),
  inquiry({ status: 'QUOTED', portalLifecycle: 'ACCEPTED', meta: { releasedSalesOrderId: 'so-1' } }),
  inquiry({ status: 'CANCELLED' }),
  inquiry({ status: 'QUOTED', portalLifecycle: 'ACCEPTED', isCurrent: false }),
  inquiry({ status: 'DRAFT', isCurrent: false }),
];

const MIXED_QUOTATIONS: QuotationKpiRow[] = [
  quotation({ status: 'SUBMITTED' }),
  quotation({ status: 'SUBMITTED', validUntil: '2026-11-01T00:00:00Z' }),
  quotation({ status: 'ACCEPTED' }),
  quotation({ status: 'ACCEPTED', inquiryMeta: { releasedSalesOrderId: 'so-9' } }),
  quotation({ status: 'SUPERSEDED' }),
  quotation({ status: 'REJECTED' }),
  quotation({ status: 'CANCELLED' }),
  quotation({ status: 'OPEN' }),
  quotation({ status: 'DRAFT' }),
  quotation({ status: 'SUBMITTED', isCurrent: false }),
  quotation({ status: 'SUBMITTED', inquiryStatus: 'CANCELLED' }),
];

describe('isInquiryOrdered', () => {
  it('detects a released sales order, agreement, or production release', () => {
    assert.equal(isInquiryOrdered({ releasedSalesOrderId: 'so-1' }), true);
    assert.equal(isInquiryOrdered({ releasedAgreementId: 'ag-1' }), true);
    assert.equal(isInquiryOrdered({ productionStatus: 'RELEASED_TO_PRODUCTION' }), true);
  });
  it('is false for empty, awaiting or malformed metadata', () => {
    assert.equal(isInquiryOrdered(null), false);
    assert.equal(isInquiryOrdered([]), false);
    assert.equal(isInquiryOrdered({ releasedSalesOrderId: '  ' }), false);
    assert.equal(isInquiryOrdered({ productionStatus: 'AWAITING_SALES_SIGN_OFF' }), false);
  });
});

describe('inquiry KPI buckets', () => {
  it('inquiryBuckets_mixedStates_sumEqualsTotal', () => {
    const counts = countKpiBuckets(MIXED_INQUIRIES, inquiryKpiBucketOf, INQUIRY_KPI_BUCKETS);
    assert.equal(counts.total, 9);
    assert.deepEqual(counts.buckets, {
      DRAFT: 2,
      SUBMITTED: 2,
      APPROVED: 1,
      ORDERED: 1,
      CANCELED: 1,
      SUPERSEDED: 2,
    });
    const sum = Object.values(counts.buckets).reduce((a, b) => a + b, 0);
    assert.equal(sum, counts.total);
  });

  it('supersededAcceptedVersion_isSuperseded_notApproved', () => {
    const row = inquiry({ status: 'QUOTED', portalLifecycle: 'ACCEPTED', isCurrent: false });
    assert.equal(inquiryKpiBucketOf(row), 'SUPERSEDED');
  });

  it('canceled wins over ordered metadata', () => {
    const row = inquiry({ portalLifecycle: 'CANCELED', meta: { releasedSalesOrderId: 'so-1' } });
    assert.equal(inquiryKpiBucketOf(row), 'CANCELED');
  });

  it('falls back to the raw status when no portal lifecycle is stored', () => {
    assert.equal(inquiryKpiBucketOf(inquiry({ status: 'CLOSED' })), 'APPROVED');
    assert.equal(inquiryKpiBucketOf(inquiry({ status: 'ENGINEERING_REVIEW' })), 'SUBMITTED');
  });

  it('filterParity_everyBucket', () => {
    const counts = countKpiBuckets(MIXED_INQUIRIES, inquiryKpiBucketOf, INQUIRY_KPI_BUCKETS);
    for (const bucket of INQUIRY_KPI_BUCKETS) {
      const filtered = MIXED_INQUIRIES.filter((row) => inquiryKpiBucketOf(row) === bucket);
      assert.equal(filtered.length, counts.buckets[bucket], bucket);
    }
  });

  it('every card maps to a real bucket or TOTAL', () => {
    for (const card of INQUIRY_KPI_CARDS) {
      assert.ok(card.bucket === 'TOTAL' || (INQUIRY_KPI_BUCKETS as readonly string[]).includes(card.bucket));
    }
    // Every bucket but SUPERSEDED has a card, plus TOTAL (item 5: KPIs count inquiries).
    assert.equal(INQUIRY_KPI_CARDS.length, INQUIRY_KPI_BUCKETS.length);
    assert.ok(!INQUIRY_KPI_CARDS.some((card) => card.bucket === 'SUPERSEDED'));
  });
});

describe('quotation KPI buckets', () => {
  it('quotationBuckets_mixedStates_sumEqualsTotal', () => {
    const counts = countKpiBuckets(MIXED_QUOTATIONS, (row) => quotationKpiBucketOf(row, NOW), QUOTATION_KPI_BUCKETS);
    assert.equal(counts.total, 11);
    assert.deepEqual(counts.buckets, {
      IN_PREPARATION: 2,
      SUBMITTED: 1,
      APPROVED: 1,
      ORDERED: 1,
      CLOSED: 6,
    });
    const sum = Object.values(counts.buckets).reduce((a, b) => a + b, 0);
    assert.equal(sum, counts.total);
  });

  it('expired submitted quotation is closed, expired accepted one stays approved', () => {
    assert.equal(quotationKpiBucketOf(quotation({ status: 'SUBMITTED', validUntil: '2026-11-01' }), NOW), 'CLOSED');
    assert.equal(quotationKpiBucketOf(quotation({ status: 'ACCEPTED', validUntil: '2026-11-01' }), NOW), 'APPROVED');
  });

  it('a quotation without a validity date never expires', () => {
    assert.equal(quotationKpiBucketOf(quotation({ status: 'SUBMITTED', validUntil: null }), NOW), 'SUBMITTED');
  });

  it('filterParity_everyBucket', () => {
    const counts = countKpiBuckets(MIXED_QUOTATIONS, (row) => quotationKpiBucketOf(row, NOW), QUOTATION_KPI_BUCKETS);
    for (const bucket of QUOTATION_KPI_BUCKETS) {
      const filtered = MIXED_QUOTATIONS.filter((row) => quotationKpiBucketOf(row, NOW) === bucket);
      assert.equal(filtered.length, counts.buckets[bucket], bucket);
    }
  });

  it('every card maps to a real bucket or TOTAL', () => {
    for (const card of QUOTATION_KPI_CARDS) {
      assert.ok(card.bucket === 'TOTAL' || (QUOTATION_KPI_BUCKETS as readonly string[]).includes(card.bucket));
    }
    assert.equal(QUOTATION_KPI_CARDS.length, QUOTATION_KPI_BUCKETS.length + 1);
  });
});
