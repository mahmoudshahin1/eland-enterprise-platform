import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costingIncludesFreight, groupFreightAlreadyCosted } from './costSheetFreightPolicy';
import { buildCostSheetGates } from './costSheetGates';
import { approvalRequiredAlarms, pricingAlarmsFromCostGates } from '../pricingAlarms';

test('only CostSheet snapshots that carried freight count as freight-included', () => {
  assert.equal(costingIncludesFreight({ costingEngine: 'COSTSHEET', freightIncluded: true }), true);
  assert.equal(costingIncludesFreight({ costingEngine: 'COSTSHEET', freightIncluded: false }), false);
  assert.equal(costingIncludesFreight({ freightIncluded: true }), false);
  assert.equal(costingIncludesFreight(null), false);
});

test('a group is skipped by the financial offer only when every covered line is costed with freight', () => {
  const all = ['a', 'b'];
  const entire = { allocationMode: 'ENTIRE_INQUIRY', inquiryLineId: null, memberLineIds: [] as string[] };
  assert.equal(groupFreightAlreadyCosted(entire, all, new Set(['a', 'b'])), true);
  assert.equal(groupFreightAlreadyCosted(entire, all, new Set(['a'])), false);
  const single = { allocationMode: 'PER_LINE', inquiryLineId: 'b', memberLineIds: [] as string[] };
  assert.equal(groupFreightAlreadyCosted(single, all, new Set(['b'])), true);
});

test('gates map legacy readiness and engine outcomes to alarms: a missing BOM or rate warns, never blocks', () => {
  const g = buildCostSheetGates({
    legacyBlockingReasons: ['Gate 2 Failed: Cable has no approved BOM lines.'],
    engineErrors: [{ code: 'FX_NOT_CONFIGURED', message: 'Missing exchange rate for EUR.' }],
    loadErrors: [],
    assumedDrumPlan: true,
    drumPriceMissing: false,
  });
  assert.deepEqual(g.gates.map((x) => `${x.gate}:${x.status}`), [
    'engineering:PASS', 'bom:WARN', 'rawMaterials:PASS', 'prices:PASS', 'fx:WARN', 'drums:WARN',
  ]);
  assert.equal(g.bomStatus, 'READY');
  assert.equal(g.fxStatus, 'READY');
  const said = (gate: string) => g.gates.find((x) => x.gate === gate)!.message;
  assert.equal(said('bom'), 'ALARM: Gate 2 Failed: Cable has no approved BOM lines.');
  assert.equal(said('fx'), 'ALARM: Missing exchange rate for EUR.');
  // The missing rate still needs a Sales manager's approval before Issue.
  assert.ok(approvalRequiredAlarms(pricingAlarmsFromCostGates(g.gates)).includes('FX_NOT_CONFIGURED'));
  const ok = buildCostSheetGates({ legacyBlockingReasons: [], engineErrors: [], loadErrors: [], assumedDrumPlan: false, drumPriceMissing: false });
  assert.ok(ok.gates.every((x) => x.status === 'PASS'));
  assert.equal(ok.bomStatus, 'READY');
  assert.equal(ok.fxStatus, 'READY');
});

test('the offer reads which costing each price used: the calculation on the pricing snapshot, else the inquiry line', async () => {
  const { linesPricedWithCostingFreight } = await import('./costSheetFreightPolicy');
  const calcs = [
    { id: 'C-FREIGHT', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true } },
    { id: 'C-PLAIN', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: false } },
  ];
  // The price used the costing with freight; the inquiry line has since been costed again without freight: the
  // price still carries the freight, so the group must add 0.
  assert.deepEqual(
    [...linesPricedWithCostingFreight([{ inquiryLineId: 'L1', pricedCalculationId: 'C-FREIGHT', inquiryLineCalculationId: 'C-PLAIN' }], calcs)],
    ['L1']
  );
  // The other way round: the price used the plain costing, so the group's freight is still owed.
  assert.deepEqual(
    [...linesPricedWithCostingFreight([{ inquiryLineId: 'L1', pricedCalculationId: 'C-PLAIN', inquiryLineCalculationId: 'C-FREIGHT' }], calcs)],
    []
  );
  // A price that recorded no calculation (older snapshot) falls back to the inquiry line's costing.
  assert.deepEqual(
    [...linesPricedWithCostingFreight([{ inquiryLineId: 'L1', pricedCalculationId: null, inquiryLineCalculationId: 'C-FREIGHT' }], calcs)],
    ['L1']
  );
  assert.deepEqual([...linesPricedWithCostingFreight([{ inquiryLineId: 'L1' }], calcs)], []);
});
