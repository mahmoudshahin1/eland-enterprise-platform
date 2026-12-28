import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDefaultDrumPlan, type DefaultDrumCandidate } from './defaultDrumPlan';
import { computeCostSheetEstimate } from './costSheetEstimate';

const BIG: DefaultDrumCandidate = {
  id: 'd1',
  drumCode: 'D-BIG',
  flange: 2000,
  barrel: 1000,
  innerWidth: 1200,
  outerWidth: 1300,
  maxWeight: 6000,
  clearanceMm: 50,
  status: 'ACTIVE',
  unitPrice: 30000,
  priceCurrency: 'LE',
};
const SMALL: DefaultDrumCandidate = { ...BIG, id: 'd2', drumCode: 'D-SMALL', flange: 1000, barrel: 500, innerWidth: 700, outerWidth: 800, maxWeight: 1500, unitPrice: null, priceCurrency: null };
const cable = { diameterMm: 30, weightKgKm: 1500 };

test('default drum plan is always flagged as assumed and cut equals length', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 2000, cable, drums: [BIG, SMALL] });
  assert.equal(plan.assumedDrumPlan, true);
  assert.ok(plan.rows.length > 0);
  for (const r of plan.rows) assert.equal(r.cut, r.len);
  assert.ok(plan.warnings[0].includes('assumed'));
});

test('a missing drum price is not blocking: packing is 0 and the plan reports it', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 800, cable, drums: [{ ...BIG, unitPrice: null }] });
  assert.equal(plan.priceMissing, true);
  assert.ok(plan.rows.every((r) => r.price === 0));
  assert.ok(plan.warnings.some((w) => w.includes('packing was treated as 0')));
});

test('a priced drum carries its price and currency into the rows', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 800, cable, drums: [BIG], preferredDrumCode: 'd-big' });
  assert.equal(plan.source, 'OPTIMIZER');
  assert.equal(plan.priceMissing, false);
  assert.ok(plan.rows.every((r) => r.size === 'D-BIG' && r.price === 30000 && r.priceCurrency === 'LE'));
});

test('a preferred code that is not in Drum Master falls back to the best-fitting drum and says so', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 500, cable, drums: [BIG], preferredDrumCode: 'Wood Reel 220' });
  assert.equal(plan.source, 'OPTIMIZER');
  assert.ok(plan.warnings.some((w) => w.includes('not a Drum Master code')));
});

test('without cable data or drums it falls back to one length of the whole order', () => {
  const noCable = buildDefaultDrumPlan({ orderMeters: 1200, cable: { diameterMm: null, weightKgKm: null }, drums: [BIG] });
  assert.equal(noCable.source, 'SINGLE_LENGTH');
  assert.deepEqual(noCable.rows.map((r) => [r.count, r.len, r.cut, r.price]), [[1, 1200, 1200, 0]]);
  const none = buildDefaultDrumPlan({ orderMeters: 500, cable, drums: [] });
  assert.equal(none.source, 'SINGLE_LENGTH');
  assert.deepEqual(none.rows.map((r) => [r.count, r.len, r.price]), [[1, 500, 0]]);
  assert.ok(none.warnings.some((w) => w.includes('no drums') || w.includes('No suitable drum')));
});

test('an assumed plan with cut = len adds no drum scrap and feeds the estimate engine', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 1000, cable, drums: [BIG] });
  const out = computeCostSheetEstimate({
    orderMeters: 1000,
    cutMeters: 1000,
    quoteCurrency: 'LE',
    basis: 'SELL',
    fx: { USD: { sell: 50, buy: 49 } },
    lme: { AL: 0, CU: 0 },
    metalBase: { mode: 'current' },
    materials: [{ code: 'M1', price: 1000, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: '' }],
    rules: {},
    tiers: [],
    bom: [{ materialCode: 'M1', kg: 100, rule: '', drum: true }],
    drums: plan.rows,
    mohPct: 0,
    finPct: 0,
    gaPct: 0,
    margin: 0,
    marginMode: 'MARGIN_ON_PRICE',
    shipping: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0.003 },
    insuranceMap: {},
  });
  assert.equal(out.ok, true);
  if (out.ok) assert.equal(out.result.lines[0].scrapFraction, 0);
});

test('a missing rate or price is a named alarm on a cost worked out without it; a wrong margin is still refused', () => {
  const input = {
    orderMeters: 1000,
    cutMeters: 1000,
    quoteCurrency: 'LE',
    basis: 'SELL' as const,
    fx: {},
    lme: { AL: 0, CU: 0 },
    metalBase: { mode: 'current' as const },
    materials: [{ code: 'M1', price: 1000, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: '' as const }],
    rules: {},
    tiers: [],
    bom: [{ materialCode: 'M1', kg: 10, rule: '', drum: false }],
    drums: [{ size: 'X', count: 1, len: 1000, cut: 1000, price: 0 }],
    mohPct: 0,
    finPct: 0,
    gaPct: 0,
    margin: 0,
    marginMode: 'MARGIN_ON_PRICE' as const,
    shipping: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0.003 },
    insuranceMap: {},
  };
  const noFx = computeCostSheetEstimate(input);
  // Owner decision, 24 Dec: the costing goes on and says what is missing; Issue then needs a Sales manager's approval.
  assert.equal(noFx.ok, true);
  if (noFx.ok) {
    assert.deepEqual(noFx.result.priceAlarms?.map((a) => a.code), ['FX_NOT_CONFIGURED']);
    assert.equal(noFx.result.materialPerKmBase, 0, 'the material without a rate is not in the cost, never converted at 1');
  }
  const noPrice = computeCostSheetEstimate({ ...input, fx: { USD: { sell: 50, buy: 50 } }, materials: [{ ...input.materials[0], price: null }] });
  assert.equal(noPrice.ok, true);
  if (noPrice.ok) {
    assert.deepEqual(noPrice.result.priceAlarms?.map((a) => a.code), ['MISSING_PRICE']);
    assert.equal(noPrice.result.materialPerKmBase, 0);
  }
  // No drums: no drum cost here. Costing done itself refuses a cable whose drums were not saved (costingPreview.db.test.ts).
  const noDrums = computeCostSheetEstimate({ ...input, fx: { USD: { sell: 50, buy: 50 } }, drums: [] });
  assert.equal(noDrums.ok, true);
  if (noDrums.ok) assert.equal(noDrums.result.drumCostPerKm, 0);
  const badMargin = computeCostSheetEstimate({ ...input, fx: { USD: { sell: 50, buy: 50 } }, margin: 1.2 });
  if (badMargin.ok === false) assert.equal(badMargin.errors[0].code, 'MARGIN_INVALID');
  else assert.fail('expected MARGIN_INVALID');
});
