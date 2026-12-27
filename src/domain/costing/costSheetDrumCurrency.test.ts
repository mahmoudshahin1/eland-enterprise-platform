import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCostSheetEstimate } from './costSheetEstimate';
import type { CostSheetEstimateInput } from './costSheetTypes';

const input = (priceCurrency: string): CostSheetEstimateInput => ({
  orderMeters: 1000,
  cutMeters: 500,
  quoteCurrency: 'USD',
  basis: 'SELL',
  fx: { USD: { buy: 50, sell: 50 } },
  lme: { AL: 2500, CU: 9000 },
  metalBase: { mode: 'current' } as CostSheetEstimateInput['metalBase'],
  materials: [],
  rules: {},
  tiers: [],
  bom: [],
  drums: [{ size: 'D1', count: 2, len: 500, cut: 500, price: 100, priceCurrency }],
  mohPct: 0,
  finPct: 0,
  gaPct: 0,
  margin: 0,
  marginMode: 'MARKUP' as CostSheetEstimateInput['marginMode'],
  shipping: { c20: 0, c40: 0, r20: null, r40: null, term: '', ins: 0 },
  insuranceMap: {},
});

describe('a drum priced in a currency with no exchange rate', () => {
  it('raises the exchange rate alarm instead of costing the drum at 0 in silence', () => {
    const out = computeCostSheetEstimate(input('GBP'));
    assert.ok(out.ok);
    assert.deepEqual(out.result.priceAlarms.map((a) => a.code), ['FX_NOT_CONFIGURED']);
    assert.match(out.result.priceAlarms[0].message, /GBP/);
  });

  it('says nothing when the rate is there', () => {
    const out = computeCostSheetEstimate(input('USD'));
    assert.ok(out.ok);
    assert.deepEqual(out.result.priceAlarms, []);
  });
});
