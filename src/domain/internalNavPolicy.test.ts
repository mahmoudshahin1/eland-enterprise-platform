import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedInternalTabs,
  focusedHomeTab,
  isFocusedWorkspaceUser,
  isInternalTabAllowed,
  isV2PlatformAllowed,
  normalizeRoleCodes,
  orderReleaseStageForRoles,
  RETIRED_INTERNAL_TABS,
  roleHome,
  type InternalNavTab,
} from './internalNavPolicy';

const ALL: InternalNavTab[] = [
  'overview', 'technical_office', 'cable_configurator', 'costing_pricing', 'sales_quotations', 'sales_orders',
  'orders_production', 'shipments_logistics', 'finance_collections', 'master_data', 'reports_analytics', 'user_management',
  'crm', 'departments', 'customer_service', 'order_release', 'audit_trail', 'procurement_box', 'planning_box',
];
const visible = (roles: string[]) => ALL.filter((tab) => isInternalTabAllowed(tab, roles));

describe('internalNavPolicy: one menu per role', () => {
  it('Sales (rep and manager): no Technical Office, Costing, Audit Trail, Department Workspaces or V2 (items 26, 28)', () => {
    for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
      assert.deepEqual(visible([role]), ['overview', 'sales_quotations', 'sales_orders', 'crm', 'customer_service', 'order_release'], role);
      for (const tab of ['technical_office', 'costing_pricing', 'audit_trail', 'departments', 'master_data', 'reports_analytics'] as const) {
        assert.equal(isInternalTabAllowed(tab, [role]), false, `${role} must not reach ${tab}`);
      }
      assert.equal(isV2PlatformAllowed([role]), false);
      assert.equal(isInternalTabAllowed('sales_dashboard', [role]), true, `${role} has the Sales dashboard`);
    }
    for (const role of ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'PROCUREMENT_USER', 'FINANCE_MANAGER', 'AUDITOR']) {
      assert.equal(isInternalTabAllowed('sales_dashboard', [role]), false, `${role} has no Sales dashboard`);
    }
  });

  it('Technical Office, Costing and the other departments keep only their own pages', () => {
    assert.deepEqual(visible(['TECHNICAL_OFFICE_ENGINEER']), ['overview', 'technical_office']);
    assert.deepEqual(visible(['TECHNICAL_OFFICE_MANAGER']), ['overview', 'technical_office', 'master_data']);
    assert.deepEqual(visible(['COSTING_USER']), ['overview', 'costing_pricing', 'master_data', 'audit_trail']);
    assert.deepEqual(visible(['COSTING_MANAGER']), visible(['COSTING_USER']));
    assert.deepEqual(visible(['PROCUREMENT_USER']), ['overview', 'procurement_box']);
    assert.deepEqual(visible(['PROCUREMENT_MANAGER']), ['overview', 'master_data', 'order_release', 'procurement_box']);
    assert.deepEqual(visible(['PLANNING_USER']), ['overview', 'shipments_logistics', 'order_release', 'planning_box']);
    assert.deepEqual(visible(['FINANCE_USER']), ['overview', 'order_release']);
    assert.deepEqual(visible(['FINANCE_MANAGER']), ['overview', 'sales_orders', 'order_release']);
    assert.deepEqual(visible(['REPORT_VIEWER']), ['overview']);
    assert.deepEqual(visible(['AUDITOR']), ['overview', 'user_management', 'audit_trail']);
  });

  it('retires Power BI Analytics, Department Workspaces, Production and Finance for everyone, the administrator too (item 29)', () => {
    assert.deepEqual([...RETIRED_INTERNAL_TABS].sort(), ['departments', 'finance_collections', 'orders_production', 'reports_analytics']);
    for (const roles of [['SYSTEM_ADMINISTRATOR'], ['SALES_MANAGER'], ['CUSTOM_ROLE']]) {
      for (const tab of RETIRED_INTERNAL_TABS) assert.equal(isInternalTabAllowed(tab, roles), false, `${roles[0]} / ${tab}`);
    }
  });

  it('a user holding several roles sees the union; the administrator and custom roles keep the permission-driven menu', () => {
    assert.deepEqual(allowedInternalTabs(['PROCUREMENT_USER', 'FINANCE_USER']), ['overview', 'procurement_box', 'order_release']);
    assert.equal(allowedInternalTabs(['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']), null);
    assert.equal(allowedInternalTabs(['CUSTOM_ROLE']), null);
    assert.equal(isFocusedWorkspaceUser(['CUSTOM_ROLE']), false);
    assert.equal(isFocusedWorkspaceUser(['SALES_MANAGER']), true);
    assert.equal(isV2PlatformAllowed(['COSTING_USER', 'SYSTEM_ADMINISTRATOR']), true);
  });

  it('reads role codes written with spaces or dashes', () => {
    assert.deepEqual(normalizeRoleCodes(['sales manager', 'Technical-Office-Engineer', ' ']), ['SALES_MANAGER', 'TECHNICAL_OFFICE_ENGINEER']);
    assert.equal(isInternalTabAllowed('technical_office', ['sales manager']), false);
  });
});

describe('internalNavPolicy: every role lands on its own dashboard (items 18, 25)', () => {
  it('maps each seeded role to its home', () => {
    assert.deepEqual(roleHome(['TECHNICAL_OFFICE_MANAGER']), { tab: 'technical_office', search: '?tab=manager-dashboard' });
    assert.deepEqual(roleHome(['TECHNICAL_OFFICE_ENGINEER']), { tab: 'technical_office', search: '?tab=quotations' });
    assert.deepEqual(roleHome(['SALES_MANAGER']), { tab: 'sales_dashboard', search: '' });
    assert.deepEqual(roleHome(['SALES_REPRESENTATIVE']), { tab: 'sales_dashboard', search: '' });
    assert.deepEqual(roleHome(['COSTING_USER']), { tab: 'costing_pricing', search: '?tab=quotation_box' });
    assert.deepEqual(roleHome(['PROCUREMENT_USER']), { tab: 'procurement_box', search: '' });
    assert.deepEqual(roleHome(['PLANNING_USER']), { tab: 'planning_box', search: '' });
    assert.deepEqual(roleHome(['FINANCE_MANAGER']), { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' });
    assert.deepEqual(roleHome(['AUDITOR']), { tab: 'overview', search: '' });
  });

  it('every home is a page of the role’s own menu', () => {
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'COSTING_USER',
      'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER', 'REPORT_VIEWER', 'AUDITOR']) {
      const home = focusedHomeTab([role]);
      assert.ok(home, role);
      assert.equal(isInternalTabAllowed(home!, [role]), true, `${role} lands on ${home}`);
    }
  });

  it('the TO manager role wins over Sales; the administrator and custom roles land on /internal', () => {
    assert.equal(roleHome(['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER'])?.tab, 'technical_office');
    assert.equal(roleHome(['TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']), null);
    assert.equal(roleHome(['CUSTOM_ROLE']), null);
  });

  it('Order Release opens on the stage the role works (Production and Finance merged, item 29)', () => {
    assert.equal(orderReleaseStageForRoles(['FINANCE_USER']), 'FINANCIAL_RELEASE');
    assert.equal(orderReleaseStageForRoles(['PLANNING_USER']), 'TECHNICAL_RELEASE');
    assert.equal(orderReleaseStageForRoles(['PROCUREMENT_MANAGER']), 'TECHNICAL_RELEASE');
    assert.equal(orderReleaseStageForRoles(['SALES_MANAGER']), null);
    assert.equal(orderReleaseStageForRoles(['FINANCE_USER', 'SYSTEM_ADMINISTRATOR']), null);
  });
});
