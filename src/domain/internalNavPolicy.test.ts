import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedInternalTabs,
  focusedHomeTab,
  isInternalTabAllowed,
  isV2PlatformAllowed,
  type InternalNavTab,
} from './internalNavPolicy';

const ALL: InternalNavTab[] = [
  'overview', 'technical_office', 'cable_configurator', 'costing_pricing', 'sales_quotations', 'sales_orders',
  'orders_production', 'shipments_logistics', 'finance_collections', 'master_data', 'reports_analytics', 'user_management',
];
const visible = (roles: string[]) => ALL.filter((tab) => isInternalTabAllowed(tab, roles));

describe('internalNavPolicy', () => {
  it('limits each focused role to its workspace modules (badge count = visible modules)', () => {
    assert.deepEqual(visible(['TECHNICAL_OFFICE_ENGINEER']), ['technical_office']);
    assert.deepEqual(visible(['TECHNICAL_OFFICE_MANAGER']), ['overview', 'technical_office', 'master_data', 'reports_analytics']);
    assert.deepEqual(visible(['COSTING_USER']), ['costing_pricing', 'master_data', 'reports_analytics']);
    assert.equal(visible(['COSTING_MANAGER']).length, 3);
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER']) {
      assert.equal(isV2PlatformAllowed([role]), false);
    }
  });
  it('routes focused roles to their landing tab and leaves others alone', () => {
    assert.equal(focusedHomeTab(['TECHNICAL_OFFICE_ENGINEER']), 'technical_office');
    assert.equal(focusedHomeTab(['TECHNICAL_OFFICE_MANAGER']), 'technical_office');
    assert.equal(focusedHomeTab(['COSTING_USER']), 'costing_pricing');
    assert.equal(focusedHomeTab(['SALES_MANAGER']), null);
    assert.equal(allowedInternalTabs(['SALES_MANAGER']), null);
  });
  it('keeps the admin view when the user is also SYSTEM_ADMINISTRATOR', () => {
    assert.equal(allowedInternalTabs(['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']), null);
    assert.equal(isV2PlatformAllowed(['COSTING_USER', 'SYSTEM_ADMINISTRATOR']), true);
    assert.equal(focusedHomeTab(['TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']), null);
  });
});
