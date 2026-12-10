import assert from 'node:assert/strict';
import { test } from 'node:test';
import { costingIncludesFreight, groupFreightAlreadyCosted } from './costSheetFreightPolicy';
import { buildCostSheetGates } from './costSheetGates';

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

test('gates map legacy readiness and engine outcomes and expose bom / fx status', () => {
  const g = buildCostSheetGates({
    legacyBlockingReasons: ['Gate 2 Failed: Cable has no approved BOM lines.'],
    engineErrors: [{ code: 'FX_NOT_CONFIGURED', message: 'Missing exchange rate for EUR.' }],
    loadErrors: [],
    assumedDrumPlan: true,
    drumPriceMissing: false,
  });
  assert.deepEqual(g.gates.map((x) => `${x.gate}:${x.status}`), [
    'engineering:PASS', 'bom:BLOCKED', 'rawMaterials:PASS', 'prices:PASS', 'fx:BLOCKED', 'drums:WARN',
  ]);
  assert.equal(g.bomStatus, 'BLOCKED');
  assert.equal(g.fxStatus, 'BLOCKED');
  const ok = buildCostSheetGates({ legacyBlockingReasons: [], engineErrors: [], loadErrors: [], assumedDrumPlan: false, drumPriceMissing: false });
  assert.ok(ok.gates.every((x) => x.status === 'PASS'));
  assert.equal(ok.bomStatus, 'READY');
  assert.equal(ok.fxStatus, 'READY');
});
