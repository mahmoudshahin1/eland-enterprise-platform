import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertRequestInScope, requestIsInScope, technicalOfficeRequestWhere } from './technicalOfficeVisibilityWhere';

const teams = { kind: 'teams', teamIds: ['t1'], memberUserIds: ['s1', 'e1'], engineerUserIds: ['e1'], customerIds: ['c1'] } as const;

describe('technicalOfficeRequestWhere', () => {
  it('unrestricted sees everything', () => {
    assert.deepEqual(technicalOfficeRequestWhere({ kind: 'unrestricted' }), {});
  });
  it('own scope = held by me, plus the unassigned pool I may take (rc7)', () => {
    assert.deepEqual(technicalOfficeRequestWhere({ kind: 'own', userId: 'e1' }), {
      OR: [{ assignedToUserId: 'e1' }, { assignedToUserId: null, customCableState: { in: ['SUBMITTED_TO_TO', 'RETURNED_TO_TO'] } }],
    });
  });
  it('co-worker filter narrows a supervisor scope', () => {
    const w = technicalOfficeRequestWhere(teams, 'e1');
    assert.deepEqual(w.AND, [technicalOfficeRequestWhere(teams), { assignedToUserId: 'e1' }]);
  });
  it('co-worker outside the team is refused', () => {
    assert.throws(() => technicalOfficeRequestWhere({ kind: 'own', userId: 'e1' }, 'e2'), /not allowed/i);
    assert.throws(() => technicalOfficeRequestWhere(teams, 'x9'), /not allowed/i);
  });
});

describe('request scope guard', () => {
  const own = { kind: 'own', userId: 'e1' } as const;
  it('outOfScopeRequestIsNotFound', () => {
    const row = { requestNumber: 'TCR-1', teamId: null, assignedToUserId: 'e2', customerId: 'c9' };
    assert.equal(requestIsInScope(own, row), false);
    assert.throws(() => assertRequestInScope(own, row), (err: Error & { code?: string }) => err.code === 'NOT_FOUND');
  });
  it('held by me is in scope; unassigned customer requests are not', () => {
    assert.equal(requestIsInScope(own, { teamId: null, assignedToUserId: 'e1', customerId: 'c9' }), true);
    assert.equal(requestIsInScope(own, { teamId: null, assignedToUserId: null, customerId: 'c1' }), false);
  });
  it('supervisor sees team requests and member requests', () => {
    assert.equal(requestIsInScope(teams, { teamId: 't1', assignedToUserId: null, customerId: null }), true);
    assert.equal(requestIsInScope(teams, { teamId: 't2', assignedToUserId: 'e1', customerId: null }), true);
    assert.equal(requestIsInScope(teams, { teamId: 't2', assignedToUserId: 'z', customerId: 'c2' }), false);
  });
});
