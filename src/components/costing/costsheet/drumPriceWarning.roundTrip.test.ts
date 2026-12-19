/**
 * The "No drum price for X, Y" warning, from the writers (the default drum plan and the shared formatter the
 * confirmed-plan loader uses) to the readers (Sales offer readiness and the cost breakdown's explained warnings).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatNoDrumPriceWarning, parseNoDrumPriceWarning } from '../../../domain/costing/drumPriceWarning';
import { buildDefaultDrumPlan, type DefaultDrumCandidate } from '../../../domain/costing/defaultDrumPlan';
import { drumFlagsFromCosting } from '../../../domain/costing/drumReadiness';
import { explainCostWarnings } from './CostSheetBreakdownView';

const DRUM: DefaultDrumCandidate = {
  id: 'd1',
  drumCode: 'D-BIG',
  flange: 2000,
  barrel: 1000,
  innerWidth: 1200,
  outerWidth: 1300,
  maxWeight: 6000,
  clearanceMm: 50,
  status: 'ACTIVE',
  unitPrice: null,
  priceCurrency: null,
};

test('the formatter keeps the stored wording, each code once', () => {
  assert.equal(formatNoDrumPriceWarning(['D-1', 'D-2', 'D-1']), 'No drum price for D-1, D-2; packing was treated as 0.');
  assert.equal(formatNoDrumPriceWarning(new Set(['Wood Reel 220'])), 'No drum price for Wood Reel 220; packing was treated as 0.');
});

test('the parser reads back the codes, and ignores other warnings', () => {
  assert.deepEqual(parseNoDrumPriceWarning(formatNoDrumPriceWarning(['D-1', 'Wood Reel 220'])), ['D-1', 'Wood Reel 220']);
  // Older stored wording without "was".
  assert.deepEqual(parseNoDrumPriceWarning('No drum price for D-9; packing treated as 0.'), ['D-9']);
  assert.equal(parseNoDrumPriceWarning('Drum plan was assumed.'), null);
});

test('writer to readers: the default drum plan warning reaches Sales readiness and the breakdown', () => {
  const plan = buildDefaultDrumPlan({ orderMeters: 800, cable: { diameterMm: 30, weightKgKm: 1500 }, drums: [DRUM] });
  const written = plan.warnings.filter((w) => parseNoDrumPriceWarning(w));
  assert.deepEqual(written, [formatNoDrumPriceWarning(['D-BIG'])], 'the plan writes the shared wording');

  const flags = drumFlagsFromCosting({ costSheet: { assumedDrumPlan: true, warnings: plan.warnings } });
  assert.deepEqual(flags, { assumedDrumPlan: true, unpricedDrums: ['D-BIG'] });

  const explained = explainCostWarnings(false, written);
  assert.equal(explained.length, 1);
  assert.match(explained[0].text, /^No price for drum D-BIG — /);
  assert.match(explained[0].fix ?? '', /Drum Master/);
});

test('writer to readers: several codes from the confirmed-plan wording', () => {
  const written = formatNoDrumPriceWarning(['D-1', 'D-2']);
  assert.deepEqual(drumFlagsFromCosting({ calculationWarnings: [written, written] }).unpricedDrums, ['D-1', 'D-2']);
  const explained = explainCostWarnings(false, [written, written]);
  assert.equal(explained.length, 1, 'the same warning is explained once');
  assert.match(explained[0].text, /^No price for drum D-1, D-2 — /);
});
