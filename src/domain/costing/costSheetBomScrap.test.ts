/**
 * Costing's scrap choice per BOM line (rule override and "scrap from drums"), and a BOM line that is not in kg.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { buildCostSheetGates } from './costSheetGates';
import { approvalRequiredAlarms, pricingAlarmsFromCostGates } from '../pricingAlarms';
import { costPreviewBomLines, costingDoneFix, scrapRuleNames } from './costPreview';
import { csAutoRule } from './costSheetScrap';
import {
  BOM_SCRAP_META_KEY,
  bomLineKgPerKm, bomUnitNotKgError,
  checkBomScrapInput,
  readBomScrapChoices,
  resolveBomLineScrap,
  withBomScrapChoice,
} from './costSheetBomScrap';
import type { CostSheetEstimateInput } from './costSheetTypes';

const RULES = {
  CONDUCTOR: [{ kind: 'percent' as const, value: 0.002, group: [] }],
  SHEATH: [{ kind: 'percent' as const, value: 0.01, group: [] }],
  OTHER: [{ kind: 'percent' as const, value: 0.006, group: [] }],
};

function input(bom: CostSheetEstimateInput['bom'], drums: CostSheetEstimateInput['drums']): CostSheetEstimateInput {
  return {
    orderMeters: 2000,
    cutMeters: 1000,
    quoteCurrency: 'USD',
    basis: 'SELL',
    fx: { USD: { sell: 50, buy: 49.5 } },
    lme: { AL: 2500, CU: 0 },
    metalBase: { mode: 'current' },
    materials: [
      { code: 'AL1', description: 'Aluminium rod', price: null, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: 'AL' },
      { code: 'SH1', description: 'PVC sheath compound', price: 1500, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: '' },
    ],
    rules: RULES,
    tiers: [],
    bom,
    drums,
    mohPct: 0,
    finPct: 0,
    gaPct: 0,
    margin: 0,
    marginMode: 'MARGIN_ON_PRICE',
    shipping: { c20: 0, c40: 0, r20: null, r40: null, term: 'EXW', ins: 0 },
    insuranceMap: {},
  };
}

test('stored choices are read per quotation line, by material code', () => {
  const meta = { quotationFlowLock: { stage: 'COSTING' }, [BOM_SCRAP_META_KEY]: { 'line-1': { sh1: { rule: 'OTHER', drum: false }, AL1: { rule: null, drum: true } } } };
  assert.deepEqual(readBomScrapChoices(meta, 'line-1'), { SH1: { rule: 'OTHER', drum: false }, AL1: { rule: null, drum: true } });
  assert.deepEqual(readBomScrapChoices(meta, 'line-2'), {});
  assert.deepEqual(readBomScrapChoices(null, 'line-1'), {});
  const choices = readBomScrapChoices(meta, 'line-1');
  assert.deepEqual(resolveBomLineScrap('SH1', 'SHEATH', choices), { rule: 'OTHER', drum: false, chosen: true });
  assert.deepEqual(resolveBomLineScrap('AL1', 'CONDUCTOR', choices), { rule: 'CONDUCTOR', drum: true, chosen: true }, 'null rule = automatic');
  assert.deepEqual(resolveBomLineScrap('XX', 'OTHER', choices), { rule: 'OTHER', drum: false, chosen: false });
});

test('a choice is kept when the cable is loaded again: the BOM is rebuilt, the choice applies by material code', () => {
  const meta = withBomScrapChoice({}, 'line-1', 'sh1', { rule: '', drum: false });
  const choices = readBomScrapChoices(meta, 'line-1');
  // A fresh load (as costSheetInputRepository does on every costing) takes the automatic rule, then the choice.
  const auto = csAutoRule({ description: 'PVC sheath compound', metal: '' }, 'SH1', RULES);
  assert.equal(auto, 'SHEATH');
  assert.deepEqual(resolveBomLineScrap('SH1', auto, choices), { rule: '', drum: false, chosen: true });
});

test('the server checks the change: material in the BOM, an active rule, a boolean tick', () => {
  const ctx = { bomCodes: ['AL1', 'SH1'], ruleNames: Object.keys(RULES) };
  assert.deepEqual(checkBomScrapInput({ materialCode: 'sh1', rule: 'OTHER', drum: false }, ctx), { ok: true, materialCode: 'SH1', choice: { rule: 'OTHER', drum: false } });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'AL1', rule: null, drum: true }, ctx), { ok: true, materialCode: 'AL1', choice: { rule: null, drum: true } });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'AL1', rule: null, drum: false }, ctx), { ok: true, materialCode: 'AL1', choice: null }, 'back to automatic');
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: '', drum: false }, ctx), { ok: true, materialCode: 'SH1', choice: { rule: '', drum: false } }, 'no rule');
  assert.equal(checkBomScrapInput({ materialCode: 'ZZ9', rule: null }, ctx).ok, false);
  assert.match((checkBomScrapInput({ materialCode: 'SH1', rule: 'MADE_UP' }, ctx) as { error: string }).error, /not an active scrap rule/);
  assert.match((checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: 'yes' }, ctx) as { error: string }).error, /true or false/);
  assert.match((checkBomScrapInput(null, ctx) as { error: string }).error, /material code/);
});

test('saving a choice changes only its own key and keeps the rest of the metadata (the path lock too)', () => {
  const before = { quotationFlowLock: { stage: 'COSTING' }, other: 1 };
  const once = withBomScrapChoice(before, 'line-1', 'SH1', { rule: 'OTHER', drum: false });
  assert.deepEqual(before, { quotationFlowLock: { stage: 'COSTING' }, other: 1 }, 'not mutated');
  const twice = withBomScrapChoice(once, 'line-1', 'AL1', { rule: null, drum: true });
  assert.deepEqual(twice[BOM_SCRAP_META_KEY], { 'line-1': { SH1: { rule: 'OTHER', drum: false }, AL1: { rule: null, drum: true } } });
  const cleared = withBomScrapChoice(withBomScrapChoice(twice, 'line-1', 'SH1', null), 'line-1', 'AL1', null);
  assert.equal(BOM_SCRAP_META_KEY in cleared, false, 'nothing left: the key goes');
  assert.deepEqual(cleared.quotationFlowLock, { stage: 'COSTING' });
});

test('the engine costs the chosen rule, and drum scrap from the standard production length when it is longer', () => {
  const drums = [{ size: 'D1', count: 2, len: 1000, cut: 1100, price: 0 }];
  const auto = computeCostSheetEstimate(input([{ materialCode: 'SH1', kg: 200, rule: 'SHEATH', drum: false }], drums));
  const other = computeCostSheetEstimate(input([{ materialCode: 'SH1', kg: 200, rule: 'OTHER', drum: false }], drums));
  const drum = computeCostSheetEstimate(input([{ materialCode: 'SH1', kg: 200, rule: 'SHEATH', drum: true }], drums));
  assert.ok(auto.ok && other.ok && drum.ok);
  assert.equal(auto.result.lines[0].scrapFraction, 0.01);
  assert.equal(other.result.lines[0].scrapFraction, 0.006);
  // (cut - len) x count / order = 100 x 2 / 2000 = 10 %
  assert.ok(Math.abs(drum.result.lines[0].scrapFraction - 0.1) < 1e-12);
  assert.equal(drum.result.lines[0].scrapSource, 'DRUM_PLAN');
  // With cut equal to the drum length, as our drum plans carry today, drum scrap is 0.
  const flat = computeCostSheetEstimate(input([{ materialCode: 'SH1', kg: 200, rule: '', drum: true }], [{ ...drums[0], cut: 1000 }]));
  assert.ok(flat.ok);
  assert.equal(flat.result.lines[0].scrapFraction, 0);
});

test('the cost preview lists each BOM line with its rule, the automatic rule, the tick and the scrap', () => {
  const i = input(
    [
      { materialCode: 'AL1', kg: 150, rule: 'CONDUCTOR', drum: false },
      { materialCode: 'SH1', kg: 200, rule: 'OTHER', drum: false },
    ],
    [{ size: 'D1', count: 2, len: 1000, cut: 1000, price: 0 }]
  );
  const out = computeCostSheetEstimate(i);
  assert.ok(out.ok);
  const bom = costPreviewBomLines(i, out.result, { SH1: { rule: 'OTHER', drum: false } });
  assert.deepEqual(bom, [
    { materialCode: 'AL1', description: 'Aluminium rod', kgPerKm: 150, rule: 'CONDUCTOR', autoRule: 'CONDUCTOR', drum: false, chosen: false, scrapPercent: 0.2 },
    { materialCode: 'SH1', description: 'PVC sheath compound', kgPerKm: 200, rule: 'OTHER', autoRule: 'SHEATH', drum: false, chosen: true, scrapPercent: 0.6 },
  ]);
  assert.deepEqual(scrapRuleNames([i]), ['CONDUCTOR', 'OTHER', 'SHEATH']);
});

test('an m2 line is its m2 times the weight of one m2; without the weight it is named, never counted as 0', () => {
  assert.equal(bomLineKgPerKm({ uom: 'kg', consumption: 12.5 }, null), 12.5);
  for (const uom of ['m2', 'M2', 'm²', 'sqm', 'm2/km', 'm2 per km']) assert.equal(bomLineKgPerKm({ uom, consumption: 35 }, 0.12), 4.2, uom);
  for (const weight of [null, undefined, 0]) assert.equal(bomLineKgPerKm({ uom: 'm2', consumption: 35 }, weight), null);
  assert.equal(bomLineKgPerKm({ uom: 'pcs', consumption: 2 }, 0.12), null, 'a piece is not an m2');
  const err = bomUnitNotKgError('WS9', 'Tape', 'm2');
  assert.match(err.message, /^BOM line WS9 \(Tape\) is in m2 and the weight of one m2 is not entered: it is left out of the cost\./);
  assert.match(costingDoneFix(`costing is not ready: BOM_UNIT_NOT_KG: ${err.message}`), /weight of one m2/);
});

test('a BOM line not in kg is out of the cost, raises an alarm on the BOM gate (never a block), and says what to fix', () => {
  const err = bomUnitNotKgError('TP7', 'Copper tape', 'pcs');
  assert.equal(err.code, 'BOM_UNIT_NOT_KG');
  assert.equal(err.message, 'BOM line TP7 (Copper tape) is in pcs, not kg: it is left out of the cost. Change it to kg per km in the BOM.');
  assert.match(bomUnitNotKgError('X1', null, '').message, /^BOM line X1 is in no unit, not kg/);
  const { gates, bomStatus } = buildCostSheetGates({
    legacyBlockingReasons: [],
    engineErrors: [],
    loadErrors: [err],
    assumedDrumPlan: false,
    drumPriceMissing: false,
  });
  const bomGate = gates.find((g) => g.gate === 'bom')!;
  assert.deepEqual([bomGate.status, bomGate.codes, bomGate.message], ['WARN', ['BOM_UNIT_NOT_KG'], `ALARM: ${err.message}`]);
  assert.equal(bomStatus, 'READY');
  // The alarm is what stops the offer: Issue needs a Sales manager's approval with a reason (pricingAlarms.ts).
  assert.deepEqual(approvalRequiredAlarms(pricingAlarmsFromCostGates(gates)), ['BOM_UNIT_NOT_KG']);
  assert.equal(gates.find((g) => g.gate === 'prices')!.status, 'PASS', 'not a price problem');
  assert.equal(
    costingDoneFix(`costing is not ready: BOM_UNIT_NOT_KG: ${err.message}`),
    'Change the unit of this BOM line to kg (kg per km) in the BOM of the cable.'
  );
});
