import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireCustomerScope } from './customerPortalRoutes';

test('customer portal scope guard refuses customer accounts without an active assignment', async () => {
  const statuses: number[] = [];
  const actor = { userType: 'customer' as const, id: 'u1', email: 'u1@example.test' };
  const result = requireCustomerScope(actor, { status: (code: number) => {
    statuses.push(code);
    return { json: () => undefined } as never;
  } });
  assert.equal(result, null);
  assert.deepEqual(statuses, [403]);
});
