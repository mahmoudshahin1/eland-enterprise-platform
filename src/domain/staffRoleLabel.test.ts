import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { primaryStaffRole, staffRoleLabel } from './staffRoleLabel';

describe('staffRoleLabel', () => {
  it('shows the Technical Office manager as Tech Lead and the engineer as Technical Engineer', () => {
    assert.equal(staffRoleLabel('TECHNICAL_OFFICE_MANAGER'), 'Tech Lead');
    assert.equal(staffRoleLabel('TECHNICAL_OFFICE_ENGINEER'), 'Technical Engineer');
  });

  it('labels the other internal roles and normalizes the code', () => {
    assert.equal(staffRoleLabel('system administrator'), 'Administrator');
    assert.equal(staffRoleLabel('COSTING_MANAGER'), 'Costing Manager');
    assert.equal(staffRoleLabel('sales-representative'), 'Sales');
  });

  it('falls back to Staff for unknown or empty codes', () => {
    assert.equal(staffRoleLabel('INTERNAL'), 'Staff');
    assert.equal(staffRoleLabel(''), 'Staff');
    assert.equal(staffRoleLabel(null), 'Staff');
  });
});

describe('primaryStaffRole', () => {
  it('prefers the most specific role regardless of order', () => {
    assert.equal(primaryStaffRole(['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER']), 'TECHNICAL_OFFICE_MANAGER');
    assert.equal(primaryStaffRole(['VIEWER', 'technical_office_engineer']), 'TECHNICAL_OFFICE_ENGINEER');
  });

  it('keeps an unknown first role and defaults to INTERNAL', () => {
    assert.equal(primaryStaffRole(['AUDITOR']), 'AUDITOR');
    assert.equal(primaryStaffRole([]), 'INTERNAL');
  });
});
