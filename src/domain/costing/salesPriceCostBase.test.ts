/**
 * Owner decision: the Sales price is built on (materials + drums) x (1 + MOH + finance + G&A), as OneFlow does,
 * instead of the material cost alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCommercialSellingPrice, type StoredPricingRule } from '../commercialPricingEngine';
import { roundMoney } from '../inquiryLineValue';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { costBaseLabel, costingEngineOf, isRunOfCalculation, pricingBoundaryNote, quotationLineCostBase, salesPriceCostBase } from './salesPriceCostBase';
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
  assert.deepEqual(base, { cost: manufacturingCost, basis: 'COSTSHEET_COST' });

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
  assert.deepEqual(salesPriceCostBase({ materialCost: 1000, manufacturingCost: 1500, costingEngine: null }), { cost: 1000, basis: 'MATERIAL_COST' });
  assert.deepEqual(salesPriceCostBase({ materialCost: '1000', manufacturingCost: 1500, costingEngine: 'LAYERED' }), { cost: 1000, basis: 'MATERIAL_COST' });
  assert.deepEqual(salesPriceCostBase({ materialCost: 1000, manufacturingCost: null, costingEngine: 'COSTSHEET' }), { cost: 1000, basis: 'MATERIAL_COST' });
  assert.deepEqual(salesPriceCostBase({ materialCost: undefined, manufacturingCost: 0, costingEngine: 'COSTSHEET' }), { cost: 0, basis: 'MATERIAL_COST' });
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
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET')), { cost: 1150, basis: 'COSTSHEET_COST' });
  assert.deepEqual(quotationLineCostBase(1000, run, calc('LEGACY')), { cost: 1000, basis: 'MATERIAL_COST' }, 'another engine');
  assert.deepEqual(quotationLineCostBase(1000, run, calc(null)), { cost: 1000, basis: 'MATERIAL_COST' }, 'engine unknown');
  assert.deepEqual(quotationLineCostBase(1000, null, calc('COSTSHEET')), { cost: 1000, basis: 'MATERIAL_COST' }, 'no run');
  assert.deepEqual(quotationLineCostBase(1000, run, null), { cost: 1000, basis: 'MATERIAL_COST' }, 'no calculation');
  assert.deepEqual(quotationLineCostBase(1000, { ...run, manufacturingCost: null }, calc('COSTSHEET')), { cost: 1000, basis: 'MATERIAL_COST' });
  // A run of another inquiry line or another cable than the calculation is not the line's costing.
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET', { inquiryLineId: 'L2' })), { cost: 1000, basis: 'MATERIAL_COST' }, 'another line');
  assert.deepEqual(quotationLineCostBase(1000, run, calc('COSTSHEET', { materialNumber: 'CAB-2' })), { cost: 1000, basis: 'MATERIAL_COST' }, 'another cable');
  assert.deepEqual(quotationLineCostBase(1000, { ...run, inquiryLineId: null }, calc('COSTSHEET', { inquiryLineId: null })), { cost: 1000, basis: 'MATERIAL_COST' }, 'no line link');
  assert.equal(isRunOfCalculation(run, calc('COSTSHEET', { materialNumber: ' cab-1 ' })), true, 'cable compared as text');
});

test('a quotation made from the inquiry (line material cost = the line total with freight) still prices on the run manufacturing cost', () => {
  // createQuotationFromInquiry copies inquiryLine.materialCost, which the line costing sets to grandCost (with freight),
  // so the line cost is above the run's materials + drums and the old "same material cost" guard missed it.
  const run = { materialCost: 1000, manufacturingCost: 1150, inquiryLineId: 'L1', materialNumber: 'CAB-1' };
  const calculation = { inquiryLineId: 'L1', materialNumber: 'CAB-1', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true } };
  const grandCostWithFreight = 1270;
  assert.deepEqual(quotationLineCostBase(grandCostWithFreight, run, calculation), { cost: 1150, basis: 'COSTSHEET_COST' });
  assert.deepEqual(
    quotationLineCostBase(grandCostWithFreight, run, calculation),
    salesPriceCostBase({ materialCost: run.materialCost, manufacturingCost: run.manufacturingCost, costingEngine: 'COSTSHEET' }),
    'the same base as the V2 Price'
  );
});

test('the cost base is labelled and the boundary note says what the price is built on', () => {
  assert.equal(costBaseLabel('COSTSHEET_COST'), 'Cost base (manufacturing cost)');
  assert.equal(costBaseLabel('MATERIAL_COST'), 'Cost base (material cost)');
  assert.match(pricingBoundaryNote('COSTSHEET_COST'), /manufacturing cost .*materials and drums with the overheads/);
  assert.match(pricingBoundaryNote('MATERIAL_COST'), /frozen material cost/);
  assert.doesNotMatch(pricingBoundaryNote('COSTSHEET_COST'), /materialCost only/);
});
