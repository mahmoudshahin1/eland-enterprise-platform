/**
 * Drum scrap as in OneFlow (drum schedule `cut`): Costing's standard production length per drum row, the scrap it
 * gives, and the refusal of "Scrap from drums" while no drum has one (C1 item A and the review's MAJOR).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCostSheetEstimate } from './costSheetEstimate';
import { checkBomScrapInput, isBomKgUnit } from './costSheetBomScrap';
import { costPreviewLine } from './costPreview';
import {
  DRUM_SCRAP_NEEDS_STANDARD_LENGTH,
  DRUM_STANDARD_LENGTH_MAX_M,
  DRUM_STANDARD_LENGTH_META_KEY,
  checkDrumStandardLengthInput,
  drumCutLength,
  drumRowKey,
  drumScrapZeroWarnings,
  hasDrumStandardLength,
  readDrumStandardLengths,
  standardLengthOf,
  withDrumStandardLength,
  withStandardLengths,
} from './costSheetDrumStandardLength';
import type { CostSheetEstimateInput } from './costSheetTypes';

const ROWS = [
  { drumCode: 'D-1400', numberOfDrums: 2, cuttingLengthM: 500 },
  { drumCode: 'd-1800', numberOfDrums: 1, cuttingLengthM: 1000.0004 },
];

test('a drum row is keyed by drum code (any case) and drum length to the millimetre', () => {
  assert.equal(drumRowKey(' d-1400 ', 500), 'D-1400|500');
  assert.equal(drumRowKey('D-1800', 1000.0004), 'D-1800|1000');
  assert.equal(drumRowKey('D-1800', 999.9996), 'D-1800|1000');
});

test('Costing sends a standard length for a row of this cable: positive, at least the drum length; empty clears it', () => {
  assert.deepEqual(checkDrumStandardLengthInput({ drumCode: 'd-1400', cuttingLengthM: 500, standardLengthM: 520 }, ROWS), {
    ok: true, key: 'D-1400|500', drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 520,
  });
  assert.deepEqual(checkDrumStandardLengthInput({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: '500' }, ROWS), {
    ok: true, key: 'D-1400|500', drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 500,
  }, 'equal to the drum length is allowed (no scrap)');
  for (const v of [null, '', undefined]) {
    const r = checkDrumStandardLengthInput({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: v }, ROWS);
    assert.ok(r.ok && r.standardLengthM === null, `clears with ${String(v)}`);
  }
  const refused = (body: unknown) => {
    const r = checkDrumStandardLengthInput(body, ROWS);
    return r.ok === false ? r.error : 'accepted';
  };
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 499.9 }), 'The standard production length must be at least the drum length (500 m).');
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 0 }), 'The standard production length must be a positive number of metres.');
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: -5 }), 'The standard production length must be a positive number of metres.');
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 'abc' }), 'The standard production length must be a positive number of metres.');
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: true }), 'The standard production length must be a positive number of metres.');
  assert.equal(refused({ drumCode: 'D-9', cuttingLengthM: 500, standardLengthM: 520 }), 'Drum D-9 with 500 m is not in the drums of this cable.');
  assert.equal(refused({ drumCode: 'D-1400', cuttingLengthM: 600, standardLengthM: 620 }), 'Drum D-1400 with 600 m is not in the drums of this cable.');
  assert.equal(refused({ cuttingLengthM: 500, standardLengthM: 520 }), 'The drum code is required.');
  assert.equal(refused({ drumCode: 'D-1400', standardLengthM: 520 }), 'The drum length is required.');
  assert.equal(refused('x'), 'Send the drum code, the drum length and the standard production length.');
});

test('the value is kept per quotation line and drum row, changing only its own key', () => {
  const start = { quotationFlowLock: { stage: 'COSTING' }, costSheetBomScrap: { 'line-1': { AL1: { rule: null, drum: true } } } };
  const set = withDrumStandardLength(start, 'line-1', 'D-1400|500', 520);
  assert.deepEqual(set, { ...start, [DRUM_STANDARD_LENGTH_META_KEY]: { 'line-1': { 'D-1400|500': 520 } } });
  assert.deepEqual(start, { quotationFlowLock: { stage: 'COSTING' }, costSheetBomScrap: { 'line-1': { AL1: { rule: null, drum: true } } } }, 'not mutated');
  const lengths = readDrumStandardLengths(set, 'line-1');
  assert.deepEqual(lengths, { 'D-1400|500': 520 });
  assert.deepEqual(readDrumStandardLengths(set, 'line-2'), {});
  assert.equal(standardLengthOf(lengths, 'd-1400', 500), 520);
  assert.equal(standardLengthOf(lengths, 'D-1400', 600), null, 'a row the Technical Office changed no longer carries it');
  assert.equal(standardLengthOf({ 'D-1400|500': 400 }, 'D-1400', 500), null, 'a value below the length is ignored');
  assert.deepEqual(withDrumStandardLength(set, 'line-1', 'D-1400|500', null), start, 'clearing the last one removes the key');
  assert.deepEqual(readDrumStandardLengths({ [DRUM_STANDARD_LENGTH_META_KEY]: { 'line-1': { a: 'x', b: -1, c: 0, d: 7 } } }, 'line-1'), { d: 7 });
});

test('rows show their standard length; drum scrap is available only once one row has one', () => {
  const none = withStandardLengths(ROWS, {});
  assert.deepEqual(none.map((r) => r.standardProductionLengthM), [null, null]);
  assert.equal(hasDrumStandardLength(none), false);
  const one = withStandardLengths(ROWS, { 'D-1800|1000': 1030 });
  assert.deepEqual(one.map((r) => r.standardProductionLengthM), [null, 1030]);
  assert.equal(hasDrumStandardLength(one), true);
});

test('the engine cut is the standard length when set and not below the drum length, else the drum length', () => {
  assert.equal(drumCutLength(500, 520), 520);
  assert.equal(drumCutLength(500, null), 500);
  assert.equal(drumCutLength(500, undefined), 500);
  assert.equal(drumCutLength(500, 480), 500);
});

function input(drums: CostSheetEstimateInput['drums'], drum: boolean): CostSheetEstimateInput {
  return {
    orderMeters: 1000,
    cutMeters: 500,
    quoteCurrency: 'USD',
    basis: 'SELL',
    fx: { USD: { sell: 50, buy: 49.5 } },
    lme: { AL: 0, CU: 0 },
    metalBase: { mode: 'current' },
    materials: [{ code: 'SH1', description: 'PVC sheath compound', price: 1000, currency: 'USD', addon: 0, clr: 0, clrPct: 0, factor: 1, metal: '' }],
    rules: { SHEATH: [{ kind: 'percent', value: 0.01, group: [] }] },
    tiers: [],
    bom: [{ materialCode: 'SH1', kg: 200, rule: 'SHEATH', drum }],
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

test('OneFlow drum scrap: (standard length − drum length) × drums over the order; 0 without a standard length (warned)', () => {
  const drums = [{ size: 'D-1400', count: 2, len: 500, cut: drumCutLength(500, 520), price: 0 }];
  const r = computeCostSheetEstimate(input(drums, true));
  assert.ok(r.ok, JSON.stringify(r));
  if (!r.ok) return;
  // lost = 200/1000 × 20 × 2 = 8 kg; s = 8 / (200 × 1000/1000) = 4 %.
  assert.ok(Math.abs(r.result.lines[0].scrapFraction - 0.04) < 1e-12, String(r.result.lines[0].scrapFraction));
  assert.deepEqual(drumScrapZeroWarnings(input(drums, true).bom, drums), []);

  const flat = [{ size: 'D-1400', count: 2, len: 500, cut: drumCutLength(500, null), price: 0 }];
  const z = computeCostSheetEstimate(input(flat, true));
  assert.ok(z.ok && z.result.lines[0].scrapFraction === 0);
  assert.deepEqual(drumScrapZeroWarnings(input(flat, true).bom, flat), [
    'Scrap from drums is ticked for SH1, but no drum has a standard production length above its length: SH1 is costed with 0 % scrap instead of its scrap rule.',
  ]);
  assert.deepEqual(drumScrapZeroWarnings(input(flat, false).bom, flat), [], 'no warning when not ticked');
});

test('the server refuses "Scrap from drums" while no drum has a standard length; unticking and rules stay allowed', () => {
  const ctx = { bomCodes: ['SH1'], ruleNames: ['SHEATH'] };
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: true }, { ...ctx, drumScrapAvailable: false }), {
    ok: false,
    error: DRUM_SCRAP_NEEDS_STANDARD_LENGTH,
  });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: 'SHEATH', drum: false }, { ...ctx, drumScrapAvailable: false }), {
    ok: true, materialCode: 'SH1', choice: { rule: 'SHEATH', drum: false },
  });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: false }, { ...ctx, drumScrapAvailable: false }), {
    ok: true, materialCode: 'SH1', choice: null,
  });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: true }, { ...ctx, drumScrapAvailable: true }), {
    ok: true, materialCode: 'SH1', choice: { rule: null, drum: true },
  });
});

test('a line already ticked "Scrap from drums" may change its rule after the lengths were cleared; a new tick is refused', () => {
  const ctx = { bomCodes: ['SH1', 'AL1'], ruleNames: ['SHEATH'], drumScrapAvailable: false };
  const stored = { SH1: { rule: null, drum: true } };
  assert.deepEqual(checkBomScrapInput({ materialCode: 'sh1', rule: 'SHEATH', drum: true }, { ...ctx, storedChoices: stored }), {
    ok: true, materialCode: 'SH1', choice: { rule: 'SHEATH', drum: true },
  }, 'the tick is kept, the rule changes');
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: true }, { ...ctx, storedChoices: stored }), {
    ok: true, materialCode: 'SH1', choice: { rule: null, drum: true },
  });
  // From false to true: refused, whether the material had a choice stored or not.
  assert.deepEqual(checkBomScrapInput({ materialCode: 'AL1', rule: null, drum: true }, { ...ctx, storedChoices: stored }), {
    ok: false, error: DRUM_SCRAP_NEEDS_STANDARD_LENGTH,
  });
  assert.deepEqual(checkBomScrapInput({ materialCode: 'SH1', rule: null, drum: true }, { ...ctx, storedChoices: { SH1: { rule: 'SHEATH', drum: false } } }), {
    ok: false, error: DRUM_SCRAP_NEEDS_STANDARD_LENGTH,
  });
});

test('the standard production length is at most 50,000 m per drum (OneFlow)', () => {
  const rows = [{ drumCode: 'D-1400', cuttingLengthM: 500 }];
  assert.equal(DRUM_STANDARD_LENGTH_MAX_M, 50_000);
  assert.deepEqual(checkDrumStandardLengthInput({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 50_000 }, rows), {
    ok: true, key: 'D-1400|500', drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: 50_000,
  });
  assert.deepEqual(checkDrumStandardLengthInput({ drumCode: 'D-1400', cuttingLengthM: 500, standardLengthM: '50000.5' }, rows), {
    ok: false, error: 'The standard production length can be at most 50,000 m per drum.',
  });
});

test('the cost preview line carries the drum rows and whether drum scrap is available', () => {
  const base = { lineNumber: 1, materialNumber: 'C1', description: null, metres: 1000, drums: 3, engine: null, blocker: 'x' };
  const without = costPreviewLine({ ...base, drumRows: [{ drumCode: 'D-1400', numberOfDrums: 2, cuttingLengthM: 500, standardLengthM: null }] });
  assert.equal(without.drumScrapAvailable, false);
  const withOne = costPreviewLine({ ...base, drumRows: [{ drumCode: 'D-1400', numberOfDrums: 2, cuttingLengthM: 500, standardLengthM: 510 }] });
  assert.equal(withOne.drumScrapAvailable, true);
  assert.deepEqual(withOne.drumRows, [{ drumCode: 'D-1400', numberOfDrums: 2, cuttingLengthM: 500, standardLengthM: 510 }]);
});

test('a BOM unit written kg/km in any case or spacing is kg; other units are not', () => {
  for (const u of ['kg', 'KG', 'kg/km', 'KG/KM', 'Kg / Km', ' kg/ km ', 'kgs/km', 'kg per km']) assert.equal(isBomKgUnit(u), true, u);
  for (const u of ['m', 'km', 'pcs', 'kg/m', '', null, undefined, 'g/km', 'EGP/kg', 'USD/kg', 'kg/m2']) assert.equal(isBomKgUnit(u), false, String(u));
});
