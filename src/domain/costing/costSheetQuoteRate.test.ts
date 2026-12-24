/**
 * Owner decision 24 Dec: when the quotation currency has no exchange rate the estimate still converts at 1 (the
 * figures do not move) and raises a named alarm, naming the currency, that travels like the other pricing alarms.
 * The figures below were worked out by the engine before the alarm was added.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { buildCostSheetGates } from './costSheetGates';
import type { CostSheetEstimateInput, CostSheetEstimateResult } from './costSheetTypes';
import {
  ALARM_QUOTE_FX_NOT_CONFIGURED,
  isPricingAlarmApprovalRequired,
  isPricingAlarmHardBlock,
  pricingAlarmLabel,
  pricingAlarmsFromCostGates,
  pricingAlarmText,
} from '../pricingAlarms';

const USD = { USD: { sell: 50.1, buy: 49.9 } };
const EUR = { EUR: { sell: 58.3, buy: 57.9 } };

const INPUT: CostSheetEstimateInput = {
  orderMeters: 5000,
  cutMeters: 1000,
  quoteCurrency: 'EUR',
  basis: 'SELL',
  fx: USD,
  lme: { AL: 2970.25, CU: 9812.5 },
  metalBase: { mode: 'current' },
  materials: [
    { code: 'CU01', price: null, currency: 'USD', addon: 250, clr: 10, clrPct: 0.01, factor: 1.02, metal: 'CU' },
    { code: 'XL01', price: 1800, currency: 'USD', addon: 60, clr: 25, clrPct: 0.02, factor: 1.03, metal: '' },
  ],
  rules: { SHEATH: [{ kind: 'percent', value: 0.02, group: [] }] },
  tiers: [{ min: 5000, adj: -0.02 }],
  bom: [
    { materialCode: 'CU01', kg: 900, rule: '', drum: true },
    { materialCode: 'XL01', kg: 140, rule: 'SHEATH', drum: false },
  ],
  drums: [{ size: 'D-1800', count: 5, len: 1000, cut: 1050, price: 8000 }],
  mohPct: 0.03,
  finPct: 0.01,
  gaPct: 0.02,
  margin: 0.12,
  marginMode: 'MARGIN_ON_PRICE',
  shipping: { c20: 1, c40: 1, r20: 1800, r40: 3100, term: 'CIF', ins: 0.003 },
  insuranceMap: { CIF: true },
};

function estimate(input: CostSheetEstimateInput): CostSheetEstimateResult {
  const out = computeCostSheetEstimate(input);
  assert.equal(out.ok, true);
  return (out as Extract<typeof out, { ok: true }>).result;
}

const quoteAlarms = (r: CostSheetEstimateResult) => r.priceAlarms.filter((a) => a.code === 'QUOTE_FX_NOT_CONFIGURED');
const gatesOf = (r: CostSheetEstimateResult) =>
  buildCostSheetGates({ legacyBlockingReasons: [], engineErrors: r.priceAlarms, loadErrors: [], assumedDrumPlan: false, drumPriceMissing: false }).gates;

describe('no exchange rate for the quotation currency', () => {
  it('is raised as a named alarm that names the currency', () => {
    assert.deepEqual(estimate(INPUT).priceAlarms, [{ code: 'QUOTE_FX_NOT_CONFIGURED', message: 'No exchange rate for EUR: amounts were converted at 1.' }]);
    const zero = estimate({ ...INPUT, quoteCurrency: ' gbp ', fx: { ...USD, GBP: { sell: 0, buy: 0 } } });
    assert.deepEqual(quoteAlarms(zero).map((a) => a.message), ['No exchange rate for GBP: amounts were converted at 1.']);
  });

  it('is not raised when the rate is there, or when the quotation is in the base currency', () => {
    assert.deepEqual(estimate({ ...INPUT, fx: { ...USD, ...EUR } }).priceAlarms, []);
    assert.deepEqual(estimate({ ...INPUT, quoteCurrency: 'LE' }).priceAlarms, []);
    assert.deepEqual(estimate({ ...INPUT, quoteCurrency: 'EGP' }).priceAlarms, []);
  });

  it('a material currency without a rate stays the material alarm, not this one', () => {
    const r = estimate({ ...INPUT, quoteCurrency: 'USD', materials: [INPUT.materials[0], { ...INPUT.materials[1], currency: 'EUR' }] });
    assert.deepEqual(r.priceAlarms.map((a) => a.code), ['FX_NOT_CONFIGURED']);
    assert.equal(quoteAlarms(r).length, 0);
  });

  it('changes no figure: the same as converting at 1, and the same as before the alarm existed', () => {
    const missing = estimate(INPUT);
    const atOne = estimate({ ...INPUT, fx: { ...USD, EUR: { sell: 1, buy: 1 } } });
    const figures = (r: CostSheetEstimateResult) => ({ ...r, priceAlarms: [], ratesUsed: { USD: r.ratesUsed.USD } });
    assert.deepEqual(figures(missing), figures(atOne));
    assert.equal(missing.quoteRate, 1);
    assert.equal(missing.costPerKm, 543977.1298502594);
    assert.equal(missing.pricePerKm, 618155.8293752947);
    assert.equal(missing.totalPrice, 3090779.146876474);
    assert.equal(missing.shipping, 254762.33744062943);
    assert.equal(missing.grandPrice, 3345541.4843171034);
    assert.equal(missing.grandCost, 2974647.9866919266);
  });

  it('reaches the costing gates and the line alarms, needs approval like the other pricing alarms, and never hard-blocks', () => {
    const gates = gatesOf(estimate(INPUT));
    const fx = gates.find((g) => g.gate === 'fx')!;
    assert.equal(fx.status, 'WARN');
    assert.equal(fx.message, 'ALARM: No exchange rate for EUR: amounts were converted at 1.');
    assert.deepEqual(fx.codes, ['QUOTE_FX_NOT_CONFIGURED']);
    assert.deepEqual(pricingAlarmsFromCostGates(gates), [ALARM_QUOTE_FX_NOT_CONFIGURED]);
    assert.equal(isPricingAlarmApprovalRequired(ALARM_QUOTE_FX_NOT_CONFIGURED), true);
    assert.equal(isPricingAlarmHardBlock(ALARM_QUOTE_FX_NOT_CONFIGURED), false);
  });

  it('with the rate there, the fx gate passes and no alarm is added', () => {
    const gates = gatesOf(estimate({ ...INPUT, fx: { ...USD, ...EUR } }));
    assert.equal(gates.find((g) => g.gate === 'fx')!.status, 'PASS');
    assert.deepEqual(pricingAlarmsFromCostGates(gates), []);
  });

  it('reads in words, naming the quotation currency where it is known', () => {
    assert.equal(pricingAlarmLabel(ALARM_QUOTE_FX_NOT_CONFIGURED), 'No exchange rate for the quotation currency: amounts were converted at 1.');
    assert.equal(pricingAlarmText(ALARM_QUOTE_FX_NOT_CONFIGURED, 'EUR'), 'No exchange rate for EUR: amounts were converted at 1.');
    assert.equal(pricingAlarmText(ALARM_QUOTE_FX_NOT_CONFIGURED, null), pricingAlarmLabel(ALARM_QUOTE_FX_NOT_CONFIGURED));
    assert.equal(pricingAlarmText('FALLBACK_0PCT_MARGIN', 'EUR'), pricingAlarmLabel('FALLBACK_0PCT_MARGIN'));
  });
});
