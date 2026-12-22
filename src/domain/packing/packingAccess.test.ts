import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packingAccess } from './packingAccess';

const who = (...roles: string[]) => packingAccess({ roles });

describe('R13-7A who may read and change packing and safety data', () => {
  it('Technical Office manager level (the manager role, Section Heads hold it) and the administrator change it', () => {
    assert.deepEqual(who('TECHNICAL_OFFICE_MANAGER'), { canRead: true, canEdit: true });
    assert.deepEqual(who('SYSTEM_ADMINISTRATOR'), { canRead: true, canEdit: true });
  });
  it('O41: Costing and the Procurement manager read it (Costing prices a line) and do not change or verify it', () => {
    for (const role of ['COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_MANAGER']) assert.deepEqual(who(role), { canRead: true, canEdit: false }, role);
  });
  it('a Costing or Procurement user who also holds a Technical Office manager role changes it (the manager role is what counts)', () => {
    assert.equal(who('COSTING_MANAGER', 'TECHNICAL_OFFICE_MANAGER').canEdit, true);
  });
  it('a Technical Office engineer reads and cannot change it', () => {
    assert.deepEqual(who('TECHNICAL_OFFICE_ENGINEER'), { canRead: true, canEdit: false });
  });
  it('Sales, Planning, Finance, Procurement users, an unknown role and a customer neither read nor change it', () => {
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'PROCUREMENT_USER', 'AUDITOR', 'SOMETHING_ELSE']) {
      assert.deepEqual(who(role), { canRead: false, canEdit: false }, role);
    }
    assert.deepEqual(packingAccess({ roles: ['SYSTEM_ADMINISTRATOR'], userType: 'customer' }), { canRead: false, canEdit: false });
    assert.deepEqual(who(), { canRead: false, canEdit: false });
  });
  it('an engineer who also holds the manager role changes it', () => {
    assert.equal(who('TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER').canEdit, true);
  });
});
