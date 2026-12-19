/**
 * Owner decision: the Sales price is built on (materials + drums) x (1 + MOH + finance + G&A), as OneFlow does,
 * instead of the material cost alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCommercialSellingPrice, type StoredPricingRule } from '../commercialPricingEngine';
import { roundMoney } from '../inquiryLineValue';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { costBaseLabel, costingEngineOf, costSheetFreight, costSheetFreightParts, freightForPrice, isRunOfCalculation, pricingBoundaryNote, quotationLineCostBase, salesPriceCostBase, withFreightOnTop } from './salesPriceCostBase';
import type { CostSheetEstimateInput } from './costSheetTypes';

const input: CostSheetEstimateInput = {
  orderMeters: 2000,
  cutMeters: 1000,
  quoteCurrency: 'USD',
  basis: 'SELL',
  fx: { USD: { sell: 50, buy: 50 } },
  lme: { AL: 0, CU: 9000 },
  metalBase: { mode: 'current' },
  materials: [
    { code: 'CU', price: null, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: 'CU' },
    { code: 'PVC', price: 1600, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: '' },
  ],
  rules: {},
  tiers: [],
  bom: [
    { materialCode: 'CU', kg: 600, rule: '', drum: false },
    { materialCode: 'PVC', kg: 300, rule: '', drum: false },
  ],
  drums: [{ size: 'D18', count: 2, len: 1000, cut: 1000, price: 13000 }],
  mohPct: 0.05,
  finPct: 0.02,
  gaPct: 0.03,
  margin: 0,
  marginMode: 'MARGIN_ON_PRICE',
  shipping: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0 },
  insuranceMap: {},
};

const MARGIN_20: StoredPricingRule = {
  id: 'R-20',
  ruleCode: 'R-20',
  ruleName: 'Global 20 % margin',
  scope: 'GLOBAL',
  ruleType: 'GROSS_MARGIN',
  percentageValue: 20,
  customerId: null,
  customerGroupId: null,
  customerTierCode: null,
  cableMaterialNumber: null,
  cableFamily: null,
  currency: 'USD',
  priority: 10,
  effectiveFrom: new Date('2026-01-01'),
  effectiveTo: null,
  workflowStatus: 'APPROVED',
  isCurrent: true,
  revision: 1,
  minMarginThreshold: null,
  maxDiscountAllowed: null,
} as StoredPricingRule;

test('a CostSheet run is priced on materials + drums with the overheads (its manufacturingCost)', () => {
  const out = computeCostSheetEstimate(input);
  assert.ok(out.ok);
  const r = out.result;
  // What applyCostSheetEngine saves on the run: materialCost = materials + drums, manufacturingCost = totalCost.
  const materialCost = roundMoney(r.materialPerKmQuote * r.km);
  const manufacturingCost = roundMoney(r.totalCost);
  assert.equal(manufacturingCost, roundMoney(r.materialPerKmQuote * (1 + 0.05 + 0.02 + 0.03) * r.km), '(materials + drums) x (1 + MOH + Fin + G&A)');

  const base = salesPriceCostBase({ materialCost, manufacturingCost, costingEngine: 'COSTSHEET' });
  assert.deepEqual(base, { cost: manufacturingCost, basis: 'COSTSHEET_COST', freight: 0, freightParts: null });

  const price = (cost: number) =>
    calculateCommercialSellingPrice(
      { materialCost: cost, currency: 'USD', quantity: 1, lengthMeters: 2000, pricingDate: new Date('2026-12-19') },
      { approvedPricingRules: [MARGIN_20] }
    );
  const before = price(materialCost);
  const after = price(base.cost);
  assert.ok(before.success && after.success);
  assert.equal(after.baseSellingPrice, roundMoney(manufacturingCost / 0.8), 'a 20 % margin on the new base');
  assert.ok((after.baseSellingPrice as number) > (before.baseSellingPrice as number), 'the overheads are now in the price');
  assert.equal(roundMoney((after.baseSellingPrice as number) / (before.baseSellingPrice as number)), 1.1, 'by exactly 1 + 10 % overheads');
});

test('with no overheads the base is the same number as before', () => {
  const out = computeCostSheetEstimate({ ...input, mohPct: 0, finPct: 0, gaPct: 0 });
  assert.ok(out.ok);
  const materialCost = roundMoney(out.result.materialPerKmQuote * out.result.km);
  const base = salesPriceCostBase({ materialCost, manufacturingCost: roundMoney(out.result.totalCost), costingEngine: 'COSTSHEET' });
  assert.equal(base.cost, materialCost);
});

test('runs of another engine, or without a manufacturing cost, keep the material cost as the base', () => {
  assert.deepEqual(salesPriceCostBase({ materialCost: 1000, manufacturingCost: 1500, costingEngine: null }), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null });
  assert.deepEqual(salesPriceCostBase({ materialCost: '1000', manufacturingCost: 1500, costingEngine: 'LAYERED' }), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null });
  assert.deepEqual(salesPriceCostBase({ materialCost: 1000, manufacturingCost: null, costingEngine: 'COSTSHEET' }), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null });
  assert.deepEqual(salesPriceCostBase({ materialCost: undefined, manufacturingCost: 0, costingEngine: 'COSTSHEET' }), { cost: 0, basis: 'MATERIAL_COST', freight: 0, freightParts: null });
  assert.equal(costingEngineOf({ costingEngine: 'COSTSHEET', totals: {} }), 'COSTSHEET');
  assert.equal(costingEngineOf(null), null);
  assert.equal(costingEngineOf([]), null);
});

test('every price path (legacy quotation price too) uses the manufacturing cost of the CostSheet run of the line calculation', () => {
  const run = { materialCost: 1000, manufacturingCost: 1150, inquiryLineId: 'L1', materialNumber: 'CAB-1' };
  const calc = (costingEngine: string | null, over: Record<string, unknown> = {}) => ({
    inquiryLineId: 'L1',
    materialNumber: 'CAB-1',
    outputSnapshot: costingEngine ? { costingEngine } : {},
    ...over,
  });
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET')), { cost: 1150, basis: 'COSTSHEET_COST', freight: 0, freightParts: null });
  assert.deepEqual(quotationLineCostBase(1000, run, calc('LEGACY')), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'another engine');
  assert.deepEqual(quotationLineCostBase(1000, run, calc(null)), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'engine unknown');
  assert.deepEqual(quotationLineCostBase(1000, null, calc('COSTSHEET')), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'no run');
  assert.deepEqual(quotationLineCostBase(1000, run, null), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'no calculation');
  assert.deepEqual(quotationLineCostBase(1000, { ...run, manufacturingCost: null }, calc('COSTSHEET')), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null });
  // A run of another inquiry line or another cable than the calculation is not the line's costing.
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET', { inquiryLineId: 'L2' })), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'another line');
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET', { materialNumber: 'CAB-2' })), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'another cable');
  assert.deepEqual(quotationLineCostBase(1000, { ...run, inquiryLineId: null }, calc('COSTSHEET', { inquiryLineId: null })), { cost: 1000, basis: 'MATERIAL_COST', freight: 0, freightParts: null }, 'no line link');
  assert.equal(isRunOfCalculation(run, calc('COSTSHEET', { materialNumber: ' cab-1 ' })), true, 'cable compared as text');
});

test('a quotation made from the inquiry prices on the run manufacturing cost and keeps the freight the costing included, on top', () => {
  // createQuotationFromInquiry copies inquiryLine.materialCost, which the line costing sets to grandCost
  // (manufacturing cost + freight). The base is the run's manufacturing cost; the freight comes back apart, so the
  // price is price(manufacturing cost) + shipping (OneFlow gp = tp + ship), never price(manufacturing cost) alone.
  const run = { materialCost: 1000, manufacturingCost: 1150, inquiryLineId: 'L1', materialNumber: 'CAB-1', currency: 'USD' };
  const calculation = {
    inquiryLineId: 'L1',
    materialNumber: 'CAB-1',
    outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true, resultCurrency: 'USD', costSheet: { result: { shipping: 120, quoteCurrency: 'USD' } } },
  };
  const grandCostWithFreight = 1270;
  const base = quotationLineCostBase(grandCostWithFreight, run, calculation, 'USD');
  assert.deepEqual(base, { cost: 1150, basis: 'COSTSHEET_COST', freight: 120, freightParts: null }, 'no insurance recorded: the frozen freight');
  assert.deepEqual(
    base,
    salesPriceCostBase(
      { materialCost: run.materialCost, manufacturingCost: run.manufacturingCost, costingEngine: 'COSTSHEET', costingOutputSnapshot: calculation.outputSnapshot, currency: 'USD' },
      'USD'
    ),
    'the same base and freight as the V2 Price'
  );
  const priced = calculateCommercialSellingPrice(
    { materialCost: base.cost, currency: 'USD', quantity: 1, lengthMeters: 2000, pricingDate: new Date('2026-12-19') },
    { approvedPricingRules: [MARGIN_20] }
  );
  assert.ok(priced.success);
  const withFreight = withFreightOnTop(priced, base.freight);
  assert.equal(withFreight.finalSellingPrice, roundMoney(1150 / 0.8) + 120, 'price(manufacturing cost) + shipping');
  assert.equal(withFreight.baseSellingPrice, roundMoney(1150 / 0.8) + 120);
  assert.equal(withFreight.finalSellingPriceExact, String(roundMoney(1150 / 0.8) + 120));
  assert.equal(withFreight.unitSellingPrice, roundMoney((roundMoney(1150 / 0.8) + 120) / 2), 'per km over 2 km');
  assert.equal(withFreight.discountAmount, priced.discountAmount, 'the discount stays on the price without freight');

  // Without freight in the costing: nothing is added.
  const noFreight = { ...calculation, outputSnapshot: { ...calculation.outputSnapshot, freightIncluded: false } };
  assert.equal(quotationLineCostBase(grandCostWithFreight, run, noFreight, 'USD').freight, 0);
  assert.equal(withFreightOnTop(priced, 0), priced, 'freight 0 returns the result as it is');
  // The line keeps its own material cost (another engine): that copied total already carries the freight.
  assert.deepEqual(quotationLineCostBase(grandCostWithFreight, run, { ...calculation, outputSnapshot: { costingEngine: 'LEGACY', freightIncluded: true } }, 'USD'), {
    cost: grandCostWithFreight,
    basis: 'MATERIAL_COST',
    freight: 0,
    freightParts: null,
  });
});

test('freight on top matches OneFlow: price(total cost) + ship equals the CostSheet grand price at the same margin', () => {
  const shipped = { ...input, margin: 0.2, shipping: { c20: 1, c40: 0, r20: 1500, r40: null, term: 'CFR', ins: 0 } };
  const out = computeCostSheetEstimate(shipped);
  assert.ok(out.ok);
  const r = out.result;
  assert.ok(r.shipping > 0);
  const outputSnapshot = { costingEngine: 'COSTSHEET', freightIncluded: true, resultCurrency: 'USD', costSheet: { result: r } };
  const base = salesPriceCostBase({ materialCost: 1, manufacturingCost: r.totalCost, costingEngine: 'COSTSHEET', costingOutputSnapshot: outputSnapshot, currency: 'USD' }, 'USD');
  assert.equal(base.freight, roundMoney(r.shipping));
  const priced = calculateCommercialSellingPrice(
    { materialCost: base.cost, currency: 'USD', quantity: 1, lengthMeters: 2000, pricingDate: new Date('2026-12-19') },
    { approvedPricingRules: [MARGIN_20] }
  );
  assert.ok(priced.success);
  const final = withFreightOnTop(priced, base.freight).finalSellingPrice as number;
  assert.ok(Math.abs(final - r.grandPrice) <= 0.02, `${final} vs OneFlow grand price ${r.grandPrice}`);
});

test('freight is refused in another currency, or when the costing says it is included but records none', () => {
  const snap = (over: Record<string, unknown> = {}, result: Record<string, unknown> = { shipping: 50, quoteCurrency: 'USD' }) => ({
    costingEngine: 'COSTSHEET',
    freightIncluded: true,
    resultCurrency: 'USD',
    costSheet: { result },
    ...over,
  });
  assert.equal(costSheetFreight(snap(), 'USD', 'USD'), 50);
  assert.equal(costSheetFreight(snap({ resultCurrency: 'EGP' }, { shipping: 50, quoteCurrency: 'LE' }), 'LE', 'EGP'), 50, 'EGP and LE are one currency');
  assert.equal(costSheetFreight(snap({}, { shipping: 12.345, quoteCurrency: 'USD' }), 'USD', 'USD'), 12.35, 'money, 2 decimals');
  assert.equal(costSheetFreight({ costingEngine: 'COSTSHEET', freightIncluded: false }, 'EUR', 'USD'), 0, 'no freight: no currency check');
  assert.throws(
    () => costSheetFreight(snap(), 'EUR', 'USD'),
    (e: Error & { code?: string }) => e.code === 'PRICING_CURRENCY_MISMATCH' && /in EUR, but the quotation is in USD/.test(e.message)
  );
  assert.throws(
    () => costSheetFreight(snap({ resultCurrency: 'EUR' }), null, 'USD'),
    (e: Error & { code?: string }) => e.code === 'PRICING_CURRENCY_MISMATCH'
  );
  assert.throws(
    () => costSheetFreight(snap({}, { quoteCurrency: 'USD' }), 'USD', 'USD'),
    (e: Error & { code?: string }) => e.code === 'PRICE_NOT_READY' && /records no freight amount/.test(e.message)
  );
  assert.throws(
    () => quotationLineCostBase(1270, { manufacturingCost: 1150, inquiryLineId: 'L1', currency: 'EUR' }, { inquiryLineId: 'L1', outputSnapshot: snap() }, 'USD'),
    (e: Error & { code?: string }) => e.code === 'PRICING_CURRENCY_MISMATCH'
  );
});

test('freight on top: per km over the priced length, exact values kept', () => {
  const priced = calculateCommercialSellingPrice(
    { materialCost: 1000, currency: 'USD', quantity: 3, lengthMeters: 500, pricingDate: new Date('2026-12-19'), requestedDiscountPercentage: 10 },
    { approvedPricingRules: [MARGIN_20] }
  );
  assert.ok(priced.success);
  const out = withFreightOnTop(priced, 30);
  assert.equal(out.baseSellingPrice, 1250 + 30);
  assert.equal(out.finalSellingPrice, 1125 + 30, 'after the 10 % discount, freight not discounted');
  assert.equal(out.unitSellingPrice, roundMoney(1155 / 1.5), '3 x 500 m = 1.5 km');
});

test('the cost base is labelled and the boundary note says what the price is built on', () => {
  assert.equal(costBaseLabel('COSTSHEET_COST'), 'Cost base (manufacturing cost)');
  assert.equal(costBaseLabel('MATERIAL_COST'), 'Cost base (material cost)');
  assert.match(pricingBoundaryNote('COSTSHEET_COST'), /manufacturing cost .*materials and drums with the overheads/);
  assert.match(pricingBoundaryNote('MATERIAL_COST'), /frozen material cost/);
  assert.doesNotMatch(pricingBoundaryNote('COSTSHEET_COST'), /materialCost only/);
});

test('insurance follows the final price (OneFlow insures the price): freight on top = containers x rate + final price x insurance', () => {
  // CIF charges insurance: the costing recorded ship = containers + its own price x ins.
  const shipped = { ...input, margin: 0.2, shipping: { c20: 1, c40: 0, r20: 1500, r40: null, term: 'CIF', ins: 0.01 } };
  const out = computeCostSheetEstimate(shipped);
  assert.ok(out.ok);
  const r = out.result;
  assert.equal(r.insuranceCharged, true);
  const outputSnapshot = { costingEngine: 'COSTSHEET', freightIncluded: true, resultCurrency: 'USD', costSheet: { input: shipped, result: r } };
  const base = salesPriceCostBase({ materialCost: 1, manufacturingCost: r.totalCost, costingEngine: 'COSTSHEET', costingOutputSnapshot: outputSnapshot, currency: 'USD' }, 'USD');
  const containerFreight = r.shipping - r.totalPrice * 0.01;
  assert.ok(base.freightParts);
  assert.ok(Math.abs(base.freightParts.container - containerFreight) <= 0.01, 'the container part is the freight less the costing-time insurance');
  assert.equal(base.freightParts.insuranceRate, 0.01);

  // Same margin as the costing: the price matches OneFlow's grand price.
  const priced = calculateCommercialSellingPrice(
    { materialCost: base.cost, currency: 'USD', quantity: 1, lengthMeters: 2000, pricingDate: new Date('2026-12-19') },
    { approvedPricingRules: [MARGIN_20] }
  );
  assert.ok(priced.success);
  const freight = freightForPrice(base, priced.finalSellingPriceExact || priced.finalSellingPrice);
  const final = withFreightOnTop(priced, freight).finalSellingPrice as number;
  assert.ok(Math.abs(final - r.grandPrice) <= 0.03, `${final} vs OneFlow grand price ${r.grandPrice}`);

  // A discount lowers the price, so the insurance on it drops too; the container freight stays.
  const discounted = calculateCommercialSellingPrice(
    { materialCost: base.cost, currency: 'USD', quantity: 1, lengthMeters: 2000, pricingDate: new Date('2026-12-19'), requestedDiscountPercentage: 10 },
    { approvedPricingRules: [{ ...MARGIN_20, maxDiscountAllowed: 50 } as StoredPricingRule] }
  );
  assert.ok(discounted.success);
  const discountedFreight = freightForPrice(base, discounted.finalSellingPrice);
  assert.equal(discountedFreight, roundMoney(base.freightParts.container + (discounted.finalSellingPrice as number) * 0.01));
  assert.ok(discountedFreight < freight, 'less insurance on a lower price');
});

test('freight parts: no insurance charged keeps the whole freight; no recorded rate or price keeps the frozen freight', () => {
  const snap = (result: Record<string, unknown>, shipping?: Record<string, unknown>) => ({
    costingEngine: 'COSTSHEET',
    freightIncluded: true,
    costSheet: { result, ...(shipping ? { input: { shipping } } : {}) },
  });
  assert.deepEqual(costSheetFreightParts(snap({ shipping: 300, insuranceCharged: false, totalPrice: 5000 }, { ins: 0.01 }), 300), { container: 300, insuranceRate: 0 });
  assert.deepEqual(costSheetFreightParts(snap({ shipping: 300, insuranceCharged: true, totalPrice: 10000 }, { ins: 0.01 }), 300), { container: 200, insuranceRate: 0.01 });
  assert.equal(costSheetFreightParts(snap({ shipping: 300, insuranceCharged: true, totalPrice: 10000 }), 300), null, 'no insurance rate recorded');
  assert.equal(costSheetFreightParts(snap({ shipping: 300, insuranceCharged: true }, { ins: 0.01 }), 300), null, 'no costing price recorded');
  assert.equal(costSheetFreightParts(snap({ shipping: 300 }, { ins: 0.01 }), 300), null, 'not said whether insurance was charged');
  assert.equal(costSheetFreightParts(snap({ shipping: 0, insuranceCharged: true, totalPrice: 1 }, { ins: 0.01 }), 0), null, 'no freight');

  // Without a split, the frozen freight is used as is.
  assert.equal(freightForPrice({ freight: 120, freightParts: null }, 9999), 120);
  assert.equal(freightForPrice({ freight: 300, freightParts: { container: 200, insuranceRate: 0.01 } }, 12000), 320);
  assert.equal(freightForPrice({ freight: 300, freightParts: { container: 300, insuranceRate: 0 } }, 12000), 300);
  assert.equal(freightForPrice({ freight: 0, freightParts: null }, 12000), 0);
  assert.equal(freightForPrice(null, 12000), 0);
  assert.equal(freightForPrice({ freight: 300, freightParts: { container: 200, insuranceRate: 0.01 } }, null), 300, 'no price: the frozen freight');
});
