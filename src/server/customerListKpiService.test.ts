import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INQUIRY_KPI_BUCKETS, QUOTATION_KPI_BUCKETS } from '../domain/customerListKpi';
import {
  filterQuotationsByBucket,
  getInquiryKpis,
  getQuotationKpis,
  listInquiryPage,
  type InquiryKpiSourceRow,
  type QuotationSourceRow,
} from './customerListKpiService';

const NOW = new Date('2026-11-24T10:00:00Z');

function row(id: string, over: Partial<InquiryKpiSourceRow> & { lifecycle?: string }): InquiryKpiSourceRow {
  const { lifecycle, ...rest } = over;
  return {
    id,
    status: 'DRAFT',
    isCurrent: true,
    commercialMetadata: lifecycle ? { portalLifecycle: lifecycle } : {},
    projectName: null,
    notes: null,
    lines: [],
    ...rest,
  };
}

const DATASET: InquiryKpiSourceRow[] = [
  row('i1', { projectName: 'Power feeder LV plant' }),
  row('i2', { status: 'SUBMITTED', lifecycle: 'NOT_SUBMITTED', lines: [{ cableDescription: 'Cu XLPE MV power cable' }] }),
  row('i3', { lifecycle: 'ACCEPTED', lines: [{ cableDescription: 'Control cable 12c' }] }),
  row('i4', { commercialMetadata: { portalLifecycle: 'ACCEPTED', releasedSalesOrderId: 'so-1' } }),
  row('i5', { lifecycle: 'CANCELED' }),
  row('i6', { lifecycle: 'CANCELED', isCurrent: false }),
  row('i7', { projectName: 'Power station', lines: [{ cableDescription: 'LV power cable' }] }),
];

const deps = {
  loadKpiRows: async () => DATASET,
  loadByIds: async (ids: string[]) => ids.map((id) => ({ id })),
};

describe('customer list KPI service (inquiries)', () => {
  it('buckets sum to the total', async () => {
    const counts = await getInquiryKpis({}, deps);
    assert.equal(counts.total, DATASET.length);
    assert.equal(Object.values(counts.buckets).reduce((a, b) => a + b, 0), counts.total);
  });

  it('kpiParity_withSearchAndCableType', async () => {
    for (const cableType of ['', 'power', 'control', 'lv', 'mv']) {
      const filter = { q: 'x', cableType };
      const counts = await getInquiryKpis(filter, deps);
      const everything = await listInquiryPage({ ...filter, page: 1, pageSize: 100 }, deps);
      assert.equal(everything.total, counts.total, `total / ${cableType || 'all'}`);
      for (const bucket of INQUIRY_KPI_BUCKETS) {
        const listed = await listInquiryPage({ ...filter, bucket, page: 1, pageSize: 100 }, deps);
        assert.equal(listed.total, counts.buckets[bucket], `${bucket} / ${cableType || 'all'}`);
        assert.equal(listed.inquiries.length, counts.buckets[bucket]);
      }
    }
  });

  it('cable type narrows the counts', async () => {
    const all = await getInquiryKpis({}, deps);
    const power = await getInquiryKpis({ cableType: 'power' }, deps);
    assert.ok(power.total > 0 && power.total < all.total);
    const control = await getInquiryKpis({ cableType: 'control' }, deps);
    assert.equal(control.total, 1);
    assert.equal(control.buckets.APPROVED, 1);
  });

  it('pages the matching rows and keeps the total', async () => {
    const first = await listInquiryPage({ bucket: 'DRAFT', page: 1, pageSize: 1 }, deps);
    const second = await listInquiryPage({ bucket: 'DRAFT', page: 2, pageSize: 1 }, deps);
    assert.equal(first.total, 2);
    assert.equal(first.inquiries.length, 1);
    assert.equal(second.inquiries.length, 1);
    assert.notEqual(first.inquiries[0].id, second.inquiries[0].id);
  });
});

describe('customer list KPI service (quotations)', () => {
  const quotation = (over: Partial<QuotationSourceRow> & { meta?: Record<string, unknown> }): QuotationSourceRow => {
    const { meta, ...rest } = over;
    return {
      status: 'SUBMITTED',
      isCurrent: true,
      validUntil: '2026-12-24T00:00:00Z',
      inquiry: { status: 'QUOTED', commercialMetadata: meta || {} },
      ...rest,
    };
  };
  const rows = [
    quotation({}),
    quotation({ status: 'ACCEPTED' }),
    quotation({ status: 'ACCEPTED', meta: { releasedSalesOrderId: 'so-1' } }),
    quotation({ status: 'SUPERSEDED', isCurrent: false }),
    quotation({ status: 'OPEN' }),
  ];

  it('counts and filter agree for every bucket', () => {
    const counts = getQuotationKpis(rows, NOW);
    assert.equal(counts.total, 5);
    for (const bucket of QUOTATION_KPI_BUCKETS) {
      assert.equal(filterQuotationsByBucket(rows, bucket, NOW).length, counts.buckets[bucket], bucket);
    }
    assert.deepEqual(counts.buckets, { IN_PREPARATION: 1, SUBMITTED: 1, APPROVED: 1, ORDERED: 1, CLOSED: 1 });
  });
});
