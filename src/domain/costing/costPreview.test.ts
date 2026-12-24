import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeCostSheetEstimate } from './costSheetEstimate';
import type { CostSheetEstimateInput } from './costSheetTypes';
import {
  costPreviewLine,
  costPreviewParts,
  costPreviewTotal,
  costPreviewWarnings,
  costingDoneFix,
  costingDoneWouldPass,
  exchangeRateSourceLabel,
  metalSourceLabel,
  metalsUsed,
} from './costPreview';
import { NO_CABLES_TO_COST } from '../costingDonePlan';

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
    assert.equal(ok.costPerKm, 6172.84, 'per km: the line total over 2 km');
    assert.equal(ok.blocker, null);
    assert.deepEqual(ok.warnings, []);
    const blocked = costPreviewLine({ lineNumber: 2, materialNumber: 'M2', description: null, metres: 1000, drums: 1, engine, blocker: 'drum D18X has no price' });
    assert.deepEqual([blocked.lineTotal, blocked.costPerMetre, blocked.costPerKm, blocked.parts, blocked.blocker], [null, null, null, null, 'drum D18X has no price']);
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

  it('keeps the engine warnings that matter, once each, apart from its standing note and what already blocks', () => {
    const warnings = costPreviewWarnings(
      [
        'Logistics and packing come from the CostSheet estimate (freight, drums); separate extension-layer charges are not added.',
        'Raw material PVC price is in kg; BOM uses m.',
        'Raw material PVC price is in kg; BOM uses m.',
      ],
      [
        { status: 'PASS', message: 'Exchange rates are configured.', codes: [] },
        { status: 'WARN', message: 'Drum plan is assumed and at least one drum has no price; packing was treated as 0.', codes: ['DRUM_PRICE_MISSING'] },
        { status: 'WARN', message: 'Drum plan is assumed (no Technical Office drum plan on this line).', codes: ['ASSUMED_DRUM_PLAN'] },
      ]
    );
    assert.deepEqual(warnings, ['Raw material PVC price is in kg; BOM uses m.', 'Drum plan is assumed (no Technical Office drum plan on this line).']);
    assert.deepEqual(costPreviewWarnings(undefined, null), []);
    const engine = { lineTotal: 100, lengthMeters: 1000, input, result };
    const line = costPreviewLine({ lineNumber: 1, materialNumber: 'A', description: null, metres: 1000, drums: 1, engine, blocker: null, warnings: ['w', 'w'] });
    assert.deepEqual(line.warnings, ['w']);
  });

  it('Costing done passes only with cables and no refused line (the same decision as its checks)', () => {
    assert.equal(costingDoneWouldPass(null, [null, null]), true);
    assert.equal(costingDoneWouldPass(null, [null, 'cable X has no BOM']), false);
    assert.equal(costingDoneWouldPass(NO_CABLES_TO_COST, []), false);
    assert.equal(costingDoneWouldPass(null, []), false);
  });

  it('says what to fix for every reason Costing done gives', () => {
    const cases: Array<[string, RegExp]> = [
      [NO_CABLES_TO_COST, /Technical Office to add its cables/],
      ["the new cable NC-1 is waiting for the Technical Office manager's approval", /manager to approve the new cable/],
      ['the Technical Office has not chosen a cable for this line', /choose the cable/],
      ['cable M1 is not in the Cable Master', /Add the cable to the Cable Master/],
      ['cable M1 is not approved (DRAFT)', /Approve the cable in the Cable Master/],
      ['cable M1 has no BOM', /Import the BOM/],
      ['cable M1 has 2 unresolved BOM conflicts', /Resolve the BOM conflicts/],
      ['cable M1 has no diameter and weight, so its drums cannot be checked', /diameter and weight/],
      ['the Technical Office saved no drums (Cutting & Drums) for this cable', /save the Cutting & Drums/],
      ['Cutting & Drums: drum D1 is not in the Drum Master', /correct the Cutting & Drums/],
      ['cutting length 1000 m is not valid: too long', /correct the Cutting & Drums/],
      ['the drums for 1000 m cannot be planned: no plan', /correct the Cutting & Drums/],
      ['the drums do not hold the cable: drum D1 is too small', /correct the Cutting & Drums/],
      ['no approved raw material price for RM-1, RM-2', /Raw material prices/],
      ['drum D18 has no price in the Drum Master, so its packing cannot be costed', /drum price in the Drum Master/],
      ['drums D18, D20 have no price in the Drum Master, so their packing cannot be costed', /drum price in the Drum Master/],
      ['the costing engine gave a material cost of 0', /BOM and its raw material prices/],
      ['costing cannot start: no currency', /currency, date and incoterms/],
      ['costing is not ready: Gate 1 Failed: mapping rejected', /costing master data/],
    ];
    for (const [reason, fix] of cases) assert.match(costingDoneFix(reason), fix, reason);
    assert.equal(costingDoneFix('something new'), 'Fix this, then run the preview again.');
  });
});
