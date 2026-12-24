import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveSalesPricedByUserId, sameSellingPrice, withSalesPricedBy, type PricedByAuditReader } from './salesPricingApproval';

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

describe('resolveSalesPricedByUserId (audit fallback)', () => {
  /** A fake audit table that answers the latest Price entry and keeps the query it was asked. */
  function auditWith(latest: { actorId: string | null } | null) {
    const asked: unknown[] = [];
    const db = {
      auditEvent: {
        findFirst: async (args: unknown) => {
          asked.push(args);
          return latest;
        },
      },
    } as unknown as PricedByAuditReader;
    return { db, asked };
  }
  const draft = { id: 'q1', quotationNumber: 'QUO26-00002', versionNo: 1, commercialOfferSnapshot: {} };

  it('takes the latest Price entry whatever its actor: no actor gives null, never an older pricer', async () => {
    const { db, asked } = auditWith({ actorId: null });
    assert.equal(await resolveSalesPricedByUserId(draft, db), null);
    const where = (asked[0] as { where: Record<string, unknown> }).where;
    assert.equal('actorId' in where, false, 'the query does not skip entries without an actor');
    assert.deepEqual(where.entityId, { in: ['q1', 'QUO26-00002-V1'] });
    assert.deepEqual((asked[0] as { orderBy: unknown }).orderBy, { at: 'desc' });
  });

  it("returns the latest Price entry's actor, or null when there is none", async () => {
    assert.equal(await resolveSalesPricedByUserId(draft, auditWith({ actorId: 'u7' }).db), 'u7');
    assert.equal(await resolveSalesPricedByUserId(draft, auditWith(null).db), null);
  });

  it('the recorded pricer wins and the audit log is not read', async () => {
    const { db, asked } = auditWith({ actorId: 'u7' });
    const recorded = { ...draft, commercialOfferSnapshot: { salesPricedBy: { userId: 'u1', name: 'U', at: 'x' } } };
    assert.equal(await resolveSalesPricedByUserId(recorded, db), 'u1');
    assert.equal(asked.length, 0);
  });
});
