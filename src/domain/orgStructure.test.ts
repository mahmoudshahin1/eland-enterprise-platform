import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canFilterByCoworker,
  isTechnicalOfficeSupervisor,
  resolveTechnicalOfficeVisibility,
} from './orgStructure';

describe('orgStructure', () => {
  it('admin and TO manager role are unrestricted', () => {
    assert.deepEqual(resolveTechnicalOfficeVisibility({ userId: 'u1', roles: ['SYSTEM_ADMINISTRATOR'], memberships: [], rosters: [] }), { kind: 'unrestricted' });
    assert.equal(resolveTechnicalOfficeVisibility({ userId: 'u1', roles: ['TECHNICAL_OFFICE_MANAGER'], memberships: [], rosters: [] }).kind, 'unrestricted');
  });
  it('supervisor sees the union of supervised teams', () => {
    const v = resolveTechnicalOfficeVisibility({
      userId: 's1', roles: ['TECHNICAL_OFFICE_ENGINEER'],
      memberships: [{ teamId: 't1', departmentCode: 'TECHNICAL_OFFICE', position: 'SUPERVISOR' }],
      rosters: [{ teamId: 't1', memberUserIds: ['s1', 'e1', 'e2'], engineerUserIds: ['e1', 'e2'], customerIds: ['c1'] }],
    });
    assert.deepEqual(v, { kind: 'teams', teamIds: ['t1'], memberUserIds: ['s1', 'e1', 'e2'], engineerUserIds: ['e1', 'e2'], customerIds: ['c1'] });
  });
  it('engineer sees own work and own team customers only', () => {
    const v = resolveTechnicalOfficeVisibility({
      userId: 'e1', roles: ['TECHNICAL_OFFICE_ENGINEER'],
      memberships: [{ teamId: 't1', departmentCode: 'TECHNICAL_OFFICE', position: 'ENGINEER' }],
      rosters: [{ teamId: 't1', memberUserIds: ['s1', 'e1'], engineerUserIds: ['e1'], customerIds: ['c1', 'c2'] }],
    });
    assert.deepEqual(v, { kind: 'own', userId: 'e1' });
  });
  it('no membership means own requests only (D6)', () => {
    assert.deepEqual(resolveTechnicalOfficeVisibility({ userId: 'e9', roles: ['TECHNICAL_OFFICE_ENGINEER'], memberships: [], rosters: [] }), { kind: 'own', userId: 'e9' });
  });
  it('a SALES supervisor membership grants nothing in Technical Office', () => {
    assert.equal(isTechnicalOfficeSupervisor(['SALES_MANAGER'], [{ teamId: 's', departmentCode: 'SALES', position: 'SUPERVISOR' }]), false);
  });
  it('co-worker filter only inside the supervised teams', () => {
    const v = { kind: 'teams', teamIds: ['t1'], memberUserIds: ['s1', 'e1'], engineerUserIds: ['e1'], customerIds: [] } as const;
    assert.equal(canFilterByCoworker(v, 'e1'), true);
    assert.equal(canFilterByCoworker(v, 'x9'), false);
    assert.equal(canFilterByCoworker({ kind: 'own', userId: 'e1' }, 'e1'), false);
  });
});
