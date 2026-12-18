import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sameSellingPrice, withSalesPricedBy } from './salesPricingApproval';

/** D2 without a database: who priced is always overwritten or cleared on a Sales quotation, never left stale. */
describe('withSalesPricedBy', () => {
  const sales = { id: 'inq1', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } };
  const vip = { id: 'inq2', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } };
  const previous = { keep: 1, salesPricedBy: { userId: 'old', name: 'Old', at: '2026-12-01T00:00:00.000Z' } };
  const at = new Date('2026-12-18T10:00:00.000Z');

  it('records the new pricer over the previous one, keeping the rest of the snapshot', () => {
    assert.deepEqual(withSalesPricedBy(sales, previous, { id: 'u2', name: 'New' }, at), {
      keep: 1,
      salesPricedBy: { userId: 'u2', name: 'New', at: '2026-12-18T10:00:00.000Z' },
    });
  });

  it('clears the previous pricer when the actor has no id, so the approval waits for a known pricer', () => {
    assert.deepEqual(withSalesPricedBy(sales, previous, { name: 'Unknown' }, at), { keep: 1 });
    assert.ok('salesPricedBy' in previous, 'the stored snapshot object itself is not changed');
    assert.deepEqual(withSalesPricedBy(sales, null, {}, at), {});
  });

  it('leaves an Eland (VIP) snapshot alone', () => {
    assert.equal(withSalesPricedBy(vip, previous, { id: 'u2' }, at), null);
    assert.equal(withSalesPricedBy(vip, previous, {}, at), null);
  });
});

describe('sameSellingPrice', () => {
  it('compares Decimal, number and null as text', () => {
    assert.equal(sameSellingPrice('1200.5', 1200.5), true);
    assert.equal(sameSellingPrice({ toString: () => '1200.5' }, '1200.5'), true);
    assert.equal(sameSellingPrice(null, undefined), true);
    assert.equal(sameSellingPrice('1200.5', '1300'), false);
    assert.equal(sameSellingPrice(null, '0'), false);
  });
});
