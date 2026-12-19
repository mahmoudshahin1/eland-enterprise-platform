/**
 * The freight at cost inside a priced line, read back for the staff Sales offer: the same amount the Price step put
 * on top of the price (freightForPrice), from the run and calculation the pricing snapshot recorded. No database.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freightForPrice, freightInFinalPrice, salesPriceCostBase } from '../domain/costing/salesPriceCostBase';
import { loadLinesFreightAtCost, withLinesFreightAtCost } from './v2QuotationFreightAtCost';

const insured = {
  costingEngine: 'COSTSHEET',
  freightIncluded: true,
  resultCurrency: 'USD',
  costSheet: { input: { shipping: { ins: 0.011 } }, result: { shipping: 3410.37, insuranceCharged: true, totalPrice: 12345.67, quoteCurrency: 'USD' } },
};
const flat = { costingEngine: 'COSTSHEET', freightIncluded: true, resultCurrency: 'USD', costSheet: { result: { shipping: 900, insuranceCharged: false, quoteCurrency: 'USD' } } };
const noFreight = { costingEngine: 'COSTSHEET', freightIncluded: false, costSheet: { result: { shipping: 0 } } };
const run = { materialCost: '7000', manufacturingCost: '9500', currency: 'USD' };

test('freightInFinalPrice is the inverse of freightForPrice (insurance on the price before freight)', () => {
  const base = salesPriceCostBase({ ...run, costingEngine: 'COSTSHEET', costingOutputSnapshot: insured }, 'USD');
  assert.ok(base.freightParts && base.freightParts.insuranceRate > 0);
  for (const price of [1, 999.99, 12500, 12500.37, 48213.05, 1234567.89]) {
    const freight = freightForPrice(base, price);
    const final = (Math.round((price + freight) * 100) / 100).toFixed(2);
    assert.equal(freightInFinalPrice(base, final), freight, `price ${price}`);
  }
  const flatBase = salesPriceCostBase({ ...run, costingEngine: 'COSTSHEET', costingOutputSnapshot: flat }, 'USD');
  assert.equal(freightInFinalPrice(flatBase, '15000'), 900, 'no insurance: the container freight');
  assert.equal(freightInFinalPrice({ freight: 120, freightParts: null }, '15000'), 120, 'no split: the frozen freight');
  assert.equal(freightInFinalPrice({ freight: 0, freightParts: null }, '15000'), 0);
});

function fakeDb(rows: { runs: Array<Record<string, unknown>>; calcs: Array<{ id: string; outputSnapshot: unknown }> }) {
  const db = {
    costingRun: { findMany: async (a: { where: { id: { in: string[] } } }) => rows.runs.filter((r) => a.where.id.in.includes(r.id as string)) },
    costingCalculation: { findMany: async (a: { where: { id: { in: string[] } } }) => rows.calcs.filter((c) => a.where.id.in.includes(c.id)) },
  };
  return db as unknown as Parameters<typeof loadLinesFreightAtCost>[0];
}

test('each priced line gets the freight its price carries; others get null', async () => {
  const base = salesPriceCostBase({ ...run, costingEngine: 'COSTSHEET', costingOutputSnapshot: insured }, 'USD');
  const priceBeforeFreight = 14321.5;
  const freight = freightForPrice(base, priceBeforeFreight);
  const db = fakeDb({
    runs: [{ id: 'R1', ...run }, { id: 'R2', ...run }, { id: 'R3', ...run }, { id: 'R4', materialCost: '7000', manufacturingCost: null, currency: 'USD' }],
    calcs: [
      { id: 'C1', outputSnapshot: insured },
      { id: 'C2', outputSnapshot: noFreight },
      { id: 'C3', outputSnapshot: { ...flat, resultCurrency: 'EUR' } },
      { id: 'C4', outputSnapshot: flat },
    ],
  });
  const quotation = {
    currency: 'USD',
    lines: [
      { id: 'a', pricingSnapshot: { costingRunId: 'R1', v2CostingCalculationId: 'C1', finalSellingPrice: (priceBeforeFreight + freight).toFixed(2) } },
      { id: 'b', pricingSnapshot: { costingRunId: 'R2', v2CostingCalculationId: 'C2', finalSellingPrice: '9000' } },
      { id: 'c', pricingSnapshot: { costingRunId: 'R3', v2CostingCalculationId: 'C3', finalSellingPrice: '9000' } },
      { id: 'd', pricingSnapshot: { costingRunId: 'R4', v2CostingCalculationId: 'C4', finalSellingPrice: '9000' } },
      { id: 'e', pricingSnapshot: null },
    ],
  };
  assert.deepEqual(await loadLinesFreightAtCost(db, quotation), [freight, null, null, null, null]);
  const view = await withLinesFreightAtCost(db, quotation);
  assert.deepEqual(view.lines.map((l) => [l.id, l.freightAtCost]), [['a', freight], ['b', null], ['c', null], ['d', null], ['e', null]]);
  assert.equal(view.currency, 'USD');
});

test('nothing priced: nothing read', async () => {
  let asked = 0;
  const db = {
    costingRun: { findMany: async () => (asked++, []) },
    costingCalculation: { findMany: async () => (asked++, []) },
  } as unknown as Parameters<typeof loadLinesFreightAtCost>[0];
  assert.deepEqual(await loadLinesFreightAtCost(db, { currency: 'USD', lines: [{ pricingSnapshot: null }, {}] }), [null, null]);
  assert.equal(asked, 0);
});
