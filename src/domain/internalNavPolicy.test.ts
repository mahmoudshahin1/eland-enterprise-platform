import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedInternalTabs,
  canViewCompanyOverview,
  focusedHomeTab,
  isFocusedWorkspaceUser,
  isInternalTabAllowed,
  isV2PlatformAllowed,
  normalizeRoleCodes,
  orderReleaseStageForRoles,
  RETIRED_INTERNAL_TABS,
  roleHome,
  roleWork,
  type InternalNavTab, isMasterDataSectionShown } from './internalNavPolicy';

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
      // R5: the Sales dashboard is the first part of the Sales home page (/internal); its own page is retired.
      assert.equal(isInternalTabAllowed('sales_dashboard', [role]), false, `${role}: the Sales dashboard is on the home page`);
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
    assert.deepEqual(visible(['PROCUREMENT_MANAGER']), ['overview', 'master_data', 'procurement_box']);
    assert.deepEqual(visible(['PLANNING_USER']), ['overview', 'shipments_logistics', 'order_release', 'planning_box']);
    assert.deepEqual(visible(['FINANCE_USER']), ['overview', 'order_release']);
    assert.deepEqual(visible(['FINANCE_MANAGER']), ['overview', 'sales_orders', 'order_release']);
    assert.deepEqual(visible(['REPORT_VIEWER']), ['overview']);
    assert.deepEqual(visible(['AUDITOR']), ['overview', 'user_management', 'audit_trail']);
  });

  it('retires Power BI Analytics, Department Workspaces, Production and Finance for everyone, the administrator too (item 29)', () => {
    // R5 adds the Sales dashboard: it is part of the Sales home page now.
    assert.deepEqual([...RETIRED_INTERNAL_TABS].sort(), ['departments', 'finance_collections', 'orders_production', 'reports_analytics', 'sales_dashboard']);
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

describe('internalNavPolicy: per-role landing and one home page that puts the role’s own work first (items 18, 25; R5)', () => {
  // R5 review: WP-A's landing is kept for the box and stage roles (as at 26795e1); Sales and the TO manager land on
  // the home page, where their dashboard now lives (changed vs 26795e1: the Sales dashboard and ?tab=manager-dashboard).
  it('Sales and the TO manager land on the home page; the Auditor and the Report viewer too; the administrator and custom roles null (/internal)', () => {
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'REPORT_VIEWER', 'AUDITOR']) {
      assert.deepEqual(roleHome([role]), { tab: 'overview', search: '' }, role);
    }
    assert.equal(roleHome(['TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']), null);
    assert.equal(roleHome(['CUSTOM_ROLE']), null);
  });

  it('Costing, Procurement, Planning, Finance and TO engineers land on their box or stage again (as before R5)', () => {
    const expected: Record<string, { tab: string; search: string }> = {
      TECHNICAL_OFFICE_ENGINEER: { tab: 'technical_office', search: '?tab=quotations' },
      COSTING_USER: { tab: 'costing_pricing', search: '?tab=quotation_box' },
      COSTING_MANAGER: { tab: 'costing_pricing', search: '?tab=quotation_box' },
      PROCUREMENT_USER: { tab: 'procurement_box', search: '' },
      PROCUREMENT_MANAGER: { tab: 'procurement_box', search: '' },
      PLANNING_USER: { tab: 'planning_box', search: '' },
      FINANCE_USER: { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' },
      FINANCE_MANAGER: { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' },
    };
    for (const [role, home] of Object.entries(expected)) assert.deepEqual(roleHome([role]), home, role);
    // Several roles: the first in WP-A's order decides (the TO manager's home wins over Costing; Costing over Finance).
    assert.deepEqual(roleHome(['COSTING_USER', 'TECHNICAL_OFFICE_MANAGER']), { tab: 'overview', search: '' });
    assert.deepEqual(roleHome(['FINANCE_USER', 'COSTING_USER']), expected.COSTING_USER);
  });

  it('every landing is a page of the role’s own menu, and Home stays in every menu', () => {
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'COSTING_USER', 'COSTING_MANAGER',
      'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER', 'REPORT_VIEWER', 'AUDITOR']) {
      assert.equal(isInternalTabAllowed(focusedHomeTab([role])!, [role]), true, `${role}: the landing is in the menu`);
      assert.equal(isInternalTabAllowed('overview', [role]), true, `${role}: Home is in the menu`);
    }
  });

  it("WP-A's landing rules decide what the home puts first and which page its main button opens", () => {
    assert.deepEqual(roleWork(['TECHNICAL_OFFICE_MANAGER']), { work: 'technical_office_manager', page: { tab: 'technical_office', search: '?tab=incoming' } });
    assert.deepEqual(roleWork(['TECHNICAL_OFFICE_ENGINEER']), { work: 'technical_office_engineer', page: { tab: 'technical_office', search: '?tab=quotations' } });
    assert.deepEqual(roleWork(['SALES_MANAGER']), { work: 'sales', page: { tab: 'sales_quotations', search: '?tab=quotations' } });
    assert.deepEqual(roleWork(['SALES_REPRESENTATIVE']), { work: 'sales', page: { tab: 'sales_quotations', search: '?tab=quotations' } });
    assert.deepEqual(roleWork(['COSTING_USER']), { work: 'costing', page: { tab: 'costing_pricing', search: '?tab=quotation_box' } });
    assert.deepEqual(roleWork(['PROCUREMENT_USER']), { work: 'procurement', page: { tab: 'procurement_box', search: '' } });
    assert.deepEqual(roleWork(['PLANNING_USER']), { work: 'planning', page: { tab: 'planning_box', search: '' } });
    assert.deepEqual(roleWork(['FINANCE_MANAGER']), { work: 'finance', page: { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' } });
    assert.equal(roleWork(['AUDITOR']), null);
    assert.equal(roleWork(['REPORT_VIEWER']), null);
    assert.equal(roleWork(['TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']), null, 'the administrator: the overview is the page');
  });

  it('every work page is a page of the role’s own menu', () => {
    for (const role of ['TECHNICAL_OFFICE_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'SALES_MANAGER', 'SALES_REPRESENTATIVE', 'COSTING_USER',
      'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER']) {
      const work = roleWork([role]);
      assert.ok(work, role);
      assert.equal(isInternalTabAllowed(work!.page.tab, [role]), true, `${role}: ${work!.page.tab}`);
    }
  });

  it('the TO manager role wins over Sales; the old Sales dashboard page is retired for everyone', () => {
    assert.equal(roleWork(['SALES_MANAGER', 'TECHNICAL_OFFICE_MANAGER'])?.work, 'technical_office_manager');
    for (const roles of [['SALES_MANAGER'], ['SALES_REPRESENTATIVE'], ['SYSTEM_ADMINISTRATOR']]) assert.equal(isInternalTabAllowed('sales_dashboard', roles), false, roles[0]);
  });

  it('Order Release opens on the stage the role works (Production and Finance merged, item 29)', () => {
    assert.equal(orderReleaseStageForRoles(['FINANCE_USER']), 'FINANCIAL_RELEASE');
    assert.equal(orderReleaseStageForRoles(['PLANNING_USER']), 'TECHNICAL_RELEASE');
    assert.equal(orderReleaseStageForRoles(['PROCUREMENT_MANAGER']), null);
    assert.equal(orderReleaseStageForRoles(['SALES_MANAGER']), null);
    assert.equal(orderReleaseStageForRoles(['FINANCE_USER', 'SYSTEM_ADMINISTRATOR']), null);
  });

  it('R13-1: the whole-company overview is for management only, an explicit allowlist', () => {
    for (const roles of [['SYSTEM_ADMINISTRATOR'], ['AUDITOR'], ['REPORT_VIEWER'], ['SALES_REPRESENTATIVE', 'AUDITOR']]) {
      assert.equal(canViewCompanyOverview(roles), true, roles.join('+'));
    }
    for (const roles of [
      ['SALES_REPRESENTATIVE'],
      ['SALES_MANAGER'],
      ['TECHNICAL_OFFICE_ENGINEER'],
      ['TECHNICAL_OFFICE_MANAGER'],
      ['COSTING_USER'],
      ['COSTING_MANAGER'],
      ['PROCUREMENT_USER'],
      ['PROCUREMENT_MANAGER'],
      ['PLANNING_USER'],
      ['FINANCE_USER'],
      ['FINANCE_MANAGER'],
      ['SOME_UNLISTED_CUSTOM_ROLE'],
      [],
    ]) {
      assert.equal(canViewCompanyOverview(roles), false, roles.join('+') || '(none)');
    }
  });

  it('Master Data shows each role the sections it may read', () => {
    const shown = (role: string) => ['cables', 'customers', 'import', 'metals', 'shipping'].filter((section) => isMasterDataSectionShown(section, [role]));
    assert.deepEqual(shown('TECHNICAL_OFFICE_ENGINEER'), ['cables', 'import']);
    assert.deepEqual(shown('TECHNICAL_OFFICE_MANAGER'), ['cables', 'import', 'shipping']);
    assert.deepEqual(shown('COSTING_USER'), ['cables', 'metals']);
    assert.deepEqual(shown('SYSTEM_ADMINISTRATOR'), ['cables', 'customers', 'import', 'metals', 'shipping']);
  });
});
