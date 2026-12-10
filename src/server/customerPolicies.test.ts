import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeCustomerPolicy } from './customerPolicies';

test('customer policy values are normalized and constrained', () => {
  assert.equal(normalizeCustomerPolicy('catalog', 'assigned_only', 'OPEN'), 'ASSIGNED_ONLY');
  assert.throws(() => normalizeCustomerPolicy('shipping', 'PUBLIC', 'STANDARD'), /Invalid customer shipping policy/);
});
