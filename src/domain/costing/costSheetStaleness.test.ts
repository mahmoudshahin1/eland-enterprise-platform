import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCostSheetGates } from './costSheetGates';
import { costPreviewWarnings } from './costPreview';
import {
  cairoDay,
  costSheetStalenessWarnings,
  daysBetween,
  governedRateDates,
  previousLondonBusinessDay,
} from './costSheetStaleness';

test('the previous London business day skips Saturday and Sunday', () => {
  assert.equal(previousLondonBusinessDay('2026-12-15'), '2026-12-14', 'Tuesday -> Monday');
  assert.equal(previousLondonBusinessDay('2026-12-14'), '2026-12-11', 'Monday -> Friday');
  assert.equal(previousLondonBusinessDay('2026-12-13'), '2026-12-11', 'Sunday -> Friday');
  assert.equal(previousLondonBusinessDay('2026-12-12'), '2026-12-11', 'Saturday -> Friday');
  assert.equal(previousLondonBusinessDay('2027-01-01'), '2026-12-31', 'across the year');
  assert.equal(daysBetween('2026-12-10', '2026-12-15'), 5);
});

test('Cairo day: 23:30 UTC on the 19th is already the 20th in Cairo', () => {
  assert.equal(cairoDay(new Date('2026-12-19T23:30:00Z')), '2026-12-20');
  assert.equal(cairoDay(new Date('2026-12-19T12:00:00Z')), '2026-12-19');
});

test('LME older than the previous London business day and rates older than 4 days are warned about', () => {
  const today = '2026-12-14'; // Monday: the LME price should be Friday's
  const w = costSheetStalenessWarnings({
    today,
    metals: [
      { metal: 'CU', date: '2026-12-11' },
      { metal: 'AL', date: '2026-12-10' },
    ],
    rates: [
      { currency: 'USD', date: '2026-12-10' },
      { currency: 'EUR', date: '2026-12-09' },
      { currency: 'GBP', date: null },
    ],
  });
  assert.deepEqual(w, [
    { code: 'LME_STALE', message: 'The LME aluminium price is from 2026-12-10, not the previous London business day (2026-12-11).' },
    { code: 'FX_STALE', message: 'The EUR exchange rate is 5 days old (from 2026-12-09).' },
  ]);
  const undated = costSheetStalenessWarnings({ today, metals: [{ metal: 'CU', date: null }], rates: [] });
  assert.deepEqual(undated, [{ code: 'LME_STALE', message: 'The LME copper price has no quote date; it should be the price of 2026-12-11.' }]);
});

test('the dates of rate-table rates are found; a rate typed on the quotation has none', () => {
  const ctx = {
    targetCurrency: 'USD',
    costingDate: new Date('2026-12-14T00:00:00Z'),
    governedRates: [
      { code: 'FX-USD', fromCurrency: 'USD', toCurrency: 'LE', rate: 50, effectiveFrom: new Date('2026-12-08T00:00:00Z'), effectiveTo: null, workflowStatus: 'APPROVED' },
      { code: 'FX-EUR', fromCurrency: 'EUR', toCurrency: 'LE', rate: 58, effectiveFrom: null, effectiveTo: null, workflowStatus: 'APPROVED' },
    ],
  };
  assert.deepEqual(governedRateDates(['USD', 'EUR', 'GBP'], ctx), [
    { currency: 'USD', date: '2026-12-08' },
    { currency: 'EUR', date: null },
  ]);
});

test('stale data turns a passing prices / fx gate into a warning (never a block) that the cost preview lists', () => {
  const stale = [
    { code: 'LME_STALE' as const, message: 'The LME copper price is from 2026-12-10, not the previous London business day (2026-12-11).' },
    { code: 'FX_STALE' as const, message: 'The USD exchange rate is 6 days old (from 2026-12-08).' },
  ];
  const { gates, fxStatus } = buildCostSheetGates({
    legacyBlockingReasons: [],
    engineErrors: [],
    loadErrors: [],
    assumedDrumPlan: false,
    drumPriceMissing: false,
    staleWarnings: stale,
  });
  const prices = gates.find((g) => g.gate === 'prices')!;
  const fx = gates.find((g) => g.gate === 'fx')!;
  assert.deepEqual([prices.status, prices.codes], ['WARN', ['LME_STALE']]);
  assert.deepEqual([fx.status, fx.codes], ['WARN', ['FX_STALE']]);
  assert.equal(fxStatus, 'READY', 'a warning does not block');
  assert.deepEqual(costPreviewWarnings([], gates), [stale[0].message, stale[1].message]);

  const blocked = buildCostSheetGates({
    legacyBlockingReasons: [],
    engineErrors: [{ code: 'FX_NOT_CONFIGURED', message: 'Missing exchange rate for EUR.' }],
    loadErrors: [],
    assumedDrumPlan: false,
    drumPriceMissing: false,
    staleWarnings: stale,
  });
  assert.equal(blocked.gates.find((g) => g.gate === 'fx')!.status, 'BLOCKED', 'a block stays a block');
});
