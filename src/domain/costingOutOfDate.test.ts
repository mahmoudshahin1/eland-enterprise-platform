import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { outOfDateCosting } from './costingOutOfDate';

describe('an edited line', () => {
  it('that was costed goes STALE and loses the old costing', () => {
    for (const costed of [{ costingCalculationId: 'c1' }, { costingRunId: 'r1' }, { materialCost: 0 }]) {
      assert.deepEqual(outOfDateCosting(costed), { costingReadinessStatus: 'STALE', materialCost: null, costingCalculationId: null, costingRunId: null });
    }
  });

  it('that was never costed keeps its status', () => {
    assert.deepEqual(outOfDateCosting({ costingCalculationId: null, costingRunId: null, materialCost: null }), {});
  });
});
