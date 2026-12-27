import assert from 'node:assert/strict';
import { it } from 'node:test';
import { withoutMoney } from './planningView';

it('Planning: amounts are emptied, the working days of each department stay', () => {
  const seen = withoutMoney({ counters: { departmentWorkingDays: { SALES: 1, COSTING: 0.4 } }, lines: [{ unitPrice: 12, totalCost: '9.5', costing: 3, drums: 2 }] });
  assert.deepEqual(seen, { counters: { departmentWorkingDays: { SALES: 1, COSTING: 0.4 } }, lines: [{ unitPrice: null, totalCost: null, costing: null, drums: 2 }] });
});
