import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { updateRequestIfUnchanged, type GuardedUpdateClient } from './customCableAtomicTransition';

/** In-memory single-row table whose updateMany is atomic, like a conditional UPDATE in Postgres. */
function fakeTable(initial: { id: string; customCableState: string; assignedToUserId: string | null }) {
  const row = { ...initial };
  const client: GuardedUpdateClient = {
    technicalOfficeRequest: {
      async updateMany({ where, data }) {
        await new Promise((r) => setImmediate(r));
        const matches = Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v);
        if (!matches) return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
    },
  };
  return { row, client };
}

describe('atomic custom cable transitions', () => {
  it('two concurrent takes on one SUBMITTED request: exactly one wins, the other gets CONFLICT (409)', async () => {
    const { row, client } = fakeTable({ id: 'r1', customCableState: 'SUBMITTED_TO_TO', assignedToUserId: null });
    const snapshot = { id: 'r1', customCableState: 'SUBMITTED_TO_TO', assignedToUserId: null };
    const take = (userId: string) =>
      updateRequestIfUnchanged(client, snapshot, 'take', { customCableState: 'TO_IN_REVIEW', assignedToUserId: userId });
    const results = await Promise.allSettled([take('u1'), take('u2')]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal((rejected[0].reason as { code?: string }).code, 'CONFLICT');
    assert.match((rejected[0].reason as Error).message, /already assigned/i);
    assert.ok(row.assignedToUserId === 'u1' || row.assignedToUserId === 'u2');
  });

  it('a non-assignment action uses the refresh message', async () => {
    const { client } = fakeTable({ id: 'r2', customCableState: 'TO_IN_REVIEW', assignedToUserId: 'u1' });
    await assert.rejects(
      updateRequestIfUnchanged(client, { id: 'r2', customCableState: 'SUBMITTED_TO_TO', assignedToUserId: null }, 'reject', {}),
      /changed by someone else/i
    );
  });
});
