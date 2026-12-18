import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCostSheetEstimate } from './costSheetEstimate';
import type { CostSheetEstimateInput } from './costSheetTypes';
import { costPreviewLine, costPreviewParts, costPreviewTotal, exchangeRateSourceLabel, metalSourceLabel, metalsUsed } from './costPreview';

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
  rules: { R1: [{ kind: 'percent', value: 0.01, group: [] }] },
  tiers: [],
  bom: [
    { materialCode: 'CU', kg: 600, rule: 'R1', drum: false },
    { materialCode: 'PVC', kg: 300, rule: '', drum: false },
  ],
  drums: [{ size: 'D18', count: 2, len: 1000, cut: 1000, price: 13000 }],
  mohPct: 0.05,
  finPct: 0.02,
  gaPct: 0.03,
  margin: 0.2,
  marginMode: 'MARGIN_ON_PRICE',
  shipping: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0 },
  insuranceMap: {},
};

describe('Cost preview (pure)', () => {
  const outcome = computeCostSheetEstimate(input);
  assert.ok(outcome.ok);
  const result = outcome.result;

  it('splits the engine result into parts that add up to the engine total', () => {
    const parts = costPreviewParts({ input, result });
    assert.ok(parts.metal > 0 && parts.otherMaterials > 0 && parts.scrap > 0 && parts.drums > 0 && parts.overheads > 0);
    assert.equal(parts.shipping, 0);
    const sum = parts.metal + parts.otherMaterials + parts.scrap + parts.drums + parts.overheads + parts.shipping;
    assert.ok(Math.abs(sum - result.grandCost) < 0.05, `${sum} vs ${result.grandCost}`);
    // Only copper has a scrap rule here: the scrap part is 1 % of the copper.
    assert.ok(Math.abs(parts.scrap - parts.metal * 0.01) < 0.02);
  });

  it('a priced line has its numbers; a blocked line has its reason and no numbers', () => {
    const engine = { lineTotal: 12345.678, lengthMeters: 2000, input, result };
    const ok = costPreviewLine({ lineNumber: 1, materialNumber: 'M1', description: 'd', metres: 2000, drums: 2, engine, blocker: null });
    assert.equal(ok.lineTotal, 12345.68);
    assert.equal(ok.costPerMetre, 6.1728);
    assert.equal(ok.blocker, null);
    const blocked = costPreviewLine({ lineNumber: 2, materialNumber: 'M2', description: null, metres: 1000, drums: 1, engine, blocker: 'drum D18X has no price' });
    assert.deepEqual([blocked.lineTotal, blocked.costPerMetre, blocked.parts, blocked.blocker], [null, null, null, 'drum D18X has no price']);
    const unpriced = costPreviewLine({ lineNumber: 3, materialNumber: 'M3', description: null, metres: 1000, drums: 1, engine: null, blocker: null });
    assert.match(unpriced.blocker ?? '', /did not price/);
  });

  it('the total adds the priced lines and is complete only when every line is priced', () => {
    const engine = { lineTotal: 100, lengthMeters: 1000, input, result };
    const a = costPreviewLine({ lineNumber: 1, materialNumber: 'A', description: null, metres: 1000, drums: 1, engine, blocker: null });
    const b = costPreviewLine({ lineNumber: 2, materialNumber: 'B', description: null, metres: 1000, drums: 1, engine: { ...engine, lineTotal: 50.5 }, blocker: null });
    const c = costPreviewLine({ lineNumber: 3, materialNumber: 'C', description: null, metres: 1000, drums: 1, engine: null, blocker: 'no BOM' });
    assert.deepEqual(costPreviewTotal([a, b], null), { total: 150.5, complete: true });
    assert.deepEqual(costPreviewTotal([a, b, c], null), { total: 150.5, complete: false });
    assert.deepEqual(costPreviewTotal([], 'This quotation has no cables to cost.'), { total: null, complete: false });
  });

  it('names the metals the BOM uses and where prices and rates came from', () => {
    assert.deepEqual(metalsUsed([input]), ['CU']);
    assert.deepEqual(metalsUsed([{ ...input, bom: [{ materialCode: 'PVC', kg: 1, rule: '', drum: false }] }]), []);
    assert.equal(metalSourceLabel('INQUIRY_OVERRIDE', null), 'Set on the quotation');
    assert.equal(metalSourceLabel('SYSTEM_DEFAULT', 'x'), 'Published market price');
    assert.equal(metalSourceLabel(null, 'mp-1'), 'Published market price');
    assert.equal(metalSourceLabel(null, null), 'On the quotation');
    assert.equal(exchangeRateSourceLabel('GOVERNED_TABLE'), 'Exchange rate table');
    assert.equal(exchangeRateSourceLabel('INQUIRY_EXCHANGE_RATE'), 'Set on the quotation');
  });
});
