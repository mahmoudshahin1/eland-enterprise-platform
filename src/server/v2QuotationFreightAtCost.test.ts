/**
 * The freight at cost inside a priced line, for the staff Sales offer: the Price step records the amount
 * withFreightOnTop added (priceWithFreightOnTop -> pricingSnapshot.freightAtCost), and the read shows that recorded
 * amount only, never one worked out again from the costing run or calculation. No database.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Prisma } from '@prisma/client';
import { freightForPrice, priceWithFreightOnTop, salesPriceCostBase } from '../domain/costing/salesPriceCostBase';
import { pricingSnapshotFreightAtCostData, recordedFreightAtCost, withLinesFreightAtCost } from './v2QuotationFreightAtCost';

const insured = {
  costingEngine: 'COSTSHEET',
  freightIncluded: true,
  resultCurrency: 'USD',
  costSheet: { input: { shipping: { ins: 0.011 } }, result: { shipping: 3410.37, insuranceCharged: true, totalPrice: 12345.67, quoteCurrency: 'USD' } },
};
const run = { materialCost: '7000', manufacturingCost: '9500', currency: 'USD' };
const priced = {
  success: true,
  baseSellingPrice: 14321.5,
  baseSellingPriceExact: '14321.5',
  finalSellingPrice: 14321.5,
  finalSellingPriceExact: '14321.5',
  unitSellingPrice: 14321.5,
  lengthMeters: 1000,
  quantity: 1,
};

test('priceWithFreightOnTop: the price with the freight on top, and exactly the freight it added', () => {
  const base = salesPriceCostBase({ ...run, costingEngine: 'COSTSHEET', costingOutputSnapshot: insured }, 'USD');
  const freight = freightForPrice(base, priced.finalSellingPriceExact);
  assert.ok(freight > 0);
  const out = priceWithFreightOnTop(priced, freight);
  assert.equal(out.freightAtCost, freight);
  assert.equal(new Prisma.Decimal(out.result.finalSellingPriceExact).sub(new Prisma.Decimal(priced.finalSellingPriceExact)).toNumber(), freight, 'recorded = what the price carries');
});

test('priceWithFreightOnTop: nothing added, nothing recorded', () => {
  const none = priceWithFreightOnTop(priced, 0);
  assert.equal(none.result, priced);
  assert.equal(none.freightAtCost, null);
  const unpriced = { ...priced, finalSellingPrice: null, baseSellingPrice: null };
  const blocked = priceWithFreightOnTop(unpriced, 120);
  assert.equal(blocked.result, unpriced, 'no price: withFreightOnTop adds nothing');
  assert.equal(blocked.freightAtCost, null);
});

test('the write field: the amount as a Decimal, null clears an earlier price', () => {
  const data = pricingSnapshotFreightAtCostData(3567.91);
  assert.ok(data.freightAtCost instanceof Prisma.Decimal);
  assert.equal(String(data.freightAtCost), '3567.91');
  assert.deepEqual(pricingSnapshotFreightAtCostData(null), { freightAtCost: null });
  assert.deepEqual(pricingSnapshotFreightAtCostData(0), { freightAtCost: null });
});

test('the read shows the recorded amount only; snapshots without it show nothing (no recomputation)', () => {
  const quotation = {
    currency: 'USD',
    lines: [
      { id: 'a', pricingSnapshot: { costingRunId: 'R1', v2CostingCalculationId: 'C1', finalSellingPrice: '18000', freightAtCost: new Prisma.Decimal('3567.91') } },
      // Priced before the amount was recorded: the run and calculation are there, but nothing is worked out from them.
      { id: 'b', pricingSnapshot: { costingRunId: 'R1', v2CostingCalculationId: 'C1', finalSellingPrice: '18000' } },
      { id: 'c', pricingSnapshot: { costingRunId: 'R2', v2CostingCalculationId: 'C2', finalSellingPrice: '9000', freightAtCost: null } },
      { id: 'd', pricingSnapshot: { freightAtCost: '120.5' } },
      { id: 'e', pricingSnapshot: { freightAtCost: '0' } },
      { id: 'f', pricingSnapshot: null },
      { id: 'g' },
    ],
  };
  const view = withLinesFreightAtCost(quotation);
  assert.deepEqual(
    view.lines.map((l) => [l.id, l.freightAtCost]),
    [['a', 3567.91], ['b', null], ['c', null], ['d', 120.5], ['e', null], ['f', null], ['g', null]]
  );
  assert.equal(view.currency, 'USD');
  assert.equal(recordedFreightAtCost({ pricingSnapshot: { freightAtCost: 'not a number' } }), null);
});
