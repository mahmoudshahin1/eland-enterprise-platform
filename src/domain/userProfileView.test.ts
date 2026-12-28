import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ModulePermissions, UserAccount } from '../types';
import { formatProfileDateTime, profileExposesInternalOnlyFields, roleDisplayName, staffRolesDisplay, visibleProfileFields } from './userProfileView';

function user(partial: Partial<UserAccount> & Pick<UserAccount, 'userType'>): UserAccount {
  return {
    id: 'u-1',
    userName: 'user',
    fullName: 'Test User',
    email: 'user@example.com',
    department: 'Costing & Pricing',
    role: 'COSTING_MANAGER',
    status: 'Active',
    permissions: { costingPricing: true } as ModulePermissions,
    employeeNumber: 'E-99',
    jobTitle: 'Costing Manager',
    mobile: '+20 100',
    companyName: 'ELAND Cables',
    customerCode: 'ELAND',
    lastLogin: '2026-08-27',
    roles: ['COSTING_MANAGER'],
    ...partial,
  };
}

describe('Authenticated profile field visibility', () => {
  it('shows company information to customers without internal-only fields or permissions', () => {
    const customer = user({ userType: 'customer', role: 'CUSTOMER_USER', roles: ['CUSTOMER_USER'] });
    const fields = visibleProfileFields(customer);
    const keys = fields.map((f) => f.key);
    assert.ok(keys.includes('fullName'));
    assert.ok(keys.includes('email'));
    assert.ok(keys.includes('companyName'));
    assert.equal(profileExposesInternalOnlyFields(customer), false);
    assert.equal(keys.includes('employeeNumber'), false);
    assert.equal(keys.includes('jobTitle'), false);
    assert.equal(keys.includes('department'), false);
    assert.equal(keys.includes('permissions'), false);
    assert.ok(!JSON.stringify(fields).includes('costingPricing'));
  });

  it('shows role and internal organization fields to internal users', () => {
    const internal = user({ userType: 'internal' });
    const fields = visibleProfileFields(internal);
    const keys = fields.map((f) => f.key);
    assert.equal(keys.includes('role'), true);
    assert.equal(keys.includes('department'), true);
    assert.equal(keys.includes('employeeNumber'), true);
    assert.equal(fields.find((f) => f.key === 'role')?.value, 'Costing Manager');
    assert.equal(keys.includes('permissions'), false);
  });

  it('shows staff role names, not role codes, and a formatted sign-in time', () => {
    assert.equal(roleDisplayName('SALES_MANAGER'), 'Sales Manager');
    assert.equal(roleDisplayName('planning_user'), 'Planning User');
    assert.equal(staffRolesDisplay({ role: 'SALES_MANAGER', roles: ['SALES_MANAGER', 'TECHNICAL_OFFICE_ENGINEER'] }), 'Sales Manager, Technical Office Engineer');
    const internal = user({ userType: 'internal', role: 'SALES_MANAGER', roles: ['SALES_MANAGER'], lastLogin: '2026-12-17T07:30:00.000Z' });
    const fields = visibleProfileFields(internal);
    assert.equal(fields.find((f) => f.key === 'role')?.value, 'Sales Manager');
    const signIn = fields.find((f) => f.key === 'lastLogin')?.value ?? '';
    assert.equal(signIn, formatProfileDateTime('2026-12-17T07:30:00.000Z'));
    assert.doesNotMatch(signIn, /T07:30|Z$/);
    assert.equal(formatProfileDateTime('not a date'), 'not a date');
    assert.equal(formatProfileDateTime(''), '—');
  });

  it('a customer reads the role in words and the sign-in as a date', () => {
    const customer = user({ userType: 'customer', role: 'CUSTOMER_USER', roles: ['CUSTOMER_USER'], lastLogin: '2026-12-17T07:30:00.000Z' });
    const fields = visibleProfileFields(customer);
    assert.equal(fields.find((f) => f.key === 'lastLogin')?.value, formatProfileDateTime('2026-12-17T07:30:00.000Z'));
    assert.equal(fields.find((f) => f.key === 'role')?.value, 'Customer Portal User');
  });
});
