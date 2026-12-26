import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { quotationLineMoney } from './quotationLineMoney';
import { offerLineQuantity } from './orderLengthPlan';

describe('quotation line money: the selling price is the total, the unit price is per km', () => {
  // One drum of 500 m, one drum of 4000 m, four drums of 250 m.
  for (const [metres, perKm] of [[500, 3000], [4000, 3000], [1000, 3000]] as const) {
    const total = (metres / 1000) * perKm;
    const line = { ...offerLineQuantity(metres), sellingPrice: total, pricingSnapshot: { unitSellingPrice: perKm, finalSellingPrice: total } };
    it(`${metres} m: the amount is the line total, never total x km`, () => {
      assert.deepEqual(quotationLineMoney(line), { unitPrice: perKm, amount: total, share: 1 });
      assert.equal(quotationLineMoney(line, line.quantity / 2).amount, total / 2);
    });
  }
  it('an earlier offer that states 4 drums as its quantity still charges its total once', () => {
    const old = { quantity: 4, sellingPrice: 3000, pricingSnapshot: { unitSellingPrice: 3000, finalSellingPrice: 3000 } };
    assert.equal(quotationLineMoney(old).amount, 3000);
  });
});
