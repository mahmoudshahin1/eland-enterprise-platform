import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readKpi } from './kpiValue';

describe('the figure of a V2 KPI tile', () => {
  const security = { summary: { activeUsers: 24, lockedUsers: 1, inactiveUsers: 3, roleCount: 15, permissionCount: 90 } };

  it('Users and Roles each take their own figure from the shared security summary', () => {
    assert.deepEqual(readKpi('users', security), { value: '24', note: 'Active users. 1 locked, 3 inactive.' });
    assert.deepEqual(readKpi('roles', security), { value: '15' });
  });

  it('reads the total of a list, of a summary and the number of platform KPIs', () => {
    assert.equal(readKpi('customers', { total: 9, customers: [{}] }).value, '9');
    assert.equal(readKpi('customers', { customers: [{}, {}] }).value, '2');
    assert.equal(readKpi('costing_readiness', { summary: { total: 248, ready: 200 } }).value, '248');
    assert.equal(readKpi('platform_kpis', { kpis: { a: 1, b: 2 } }).value, '2');
  });

  it('never shows an unrelated figure when it does not know the answer', () => {
    assert.equal(readKpi('roles', { summary: { somethingElse: 7 } }).value, 'LOADED');
  });
});
