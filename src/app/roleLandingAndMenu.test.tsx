/**
 * Landing page and menu of every seeded account (feedback items 18, 19, 24-29).
 * Accounts and roles: prisma/seed.ts → identityService demo personas, and scripts/seedTestAccounts.ts.
 * Permissions are built the way the server builds them (role catalog → granular codes → legacy flags).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { ModulePermissions, UserAccount } from '../types';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { flowActorRoles } from '../domain/quotationFlow';
import { AuthContext } from '../context/AuthContext';
import { Sidebar } from '../components/layout/Sidebar';
import { TechnicalOffice } from '../components/internal/TechnicalOffice';
import { internalMenuItems, isInternalMenuItemActive } from './internalNavMenu';
import {
  INTERNAL_TAB_PERMISSION,
  internalTabFromPath,
  resolvePostLoginDestination,
  resolveShellNavigation,
  retiredInternalPageRedirect,
} from './shellRoutes';

const SEEDED_ACCOUNTS: ReadonlyArray<readonly [email: string, role: string]> = [
  ['admin@energya.com', 'SYSTEM_ADMINISTRATOR'],
  ['sales@energya.com', 'SALES_MANAGER'],
  ['m.ahmed@energya.com', 'SALES_MANAGER'],
  ['sales.manager@energya.local', 'SALES_MANAGER'],
  ['sales.rep@energya.local', 'SALES_REPRESENTATIVE'],
  ['technical@energya.com', 'TECHNICAL_OFFICE_ENGINEER'],
  ['to.engineer@energya.local', 'TECHNICAL_OFFICE_ENGINEER'],
  ['to.manager@energya.local', 'TECHNICAL_OFFICE_MANAGER'],
  ['costing.user@energya.local', 'COSTING_USER'],
  ['k.salem@energya.com', 'COSTING_MANAGER'],
  ['procurement.user@energya.local', 'PROCUREMENT_USER'],
  ['n.nabil@energya.com', 'PROCUREMENT_MANAGER'],
  // Planning has no seeded account; its catalog role is checked the same way.
  ['(no seeded account)', 'PLANNING_USER'],
  ['finance.user@energya.local', 'FINANCE_USER'],
  ['finance.manager@energya.local', 'FINANCE_MANAGER'],
  ['reports.viewer@energya.local', 'REPORT_VIEWER'],
  ['auditor@energya.local', 'AUDITOR'],
];

const SALES_MENU = ['sales_dashboard', 'overview', 'quotations', 'customer_requests', 'new_inquiry', 'crm', 'customer_service', 'sales_orders', 'order_release'];

/** Expected landing path and sidebar entries per role. */
const EXPECTED: Record<string, { home: string; menu: string[] }> = {
  SYSTEM_ADMINISTRATOR: {
    home: '/internal',
    menu: ['overview', 'sales_dashboard', 'technical_office', ...SALES_MENU.slice(2, 5), 'costing_pricing', 'crm', 'customer_service', 'sales_orders',
      'procurement_box', 'planning_box', 'order_release', 'shipments_logistics', 'master_data', 'audit_trail', 'user_management', 'v2'],
  },
  SALES_MANAGER: { home: '/internal/sales-dashboard', menu: SALES_MENU },
  SALES_REPRESENTATIVE: { home: '/internal/sales-dashboard', menu: SALES_MENU },
  TECHNICAL_OFFICE_ENGINEER: { home: '/internal/technical-office?tab=quotations', menu: ['overview', 'technical_office'] },
  TECHNICAL_OFFICE_MANAGER: { home: '/internal/technical-office?tab=manager-dashboard', menu: ['to_dashboard', 'overview', 'to_incoming', 'master_data'] },
  COSTING_USER: { home: '/internal/costing?tab=quotation_box', menu: ['overview', 'costing_pricing', 'master_data', 'audit_trail'] },
  COSTING_MANAGER: { home: '/internal/costing?tab=quotation_box', menu: ['overview', 'costing_pricing', 'master_data', 'audit_trail'] },
  PROCUREMENT_USER: { home: '/internal/procurement', menu: ['overview', 'procurement_box'] },
  PROCUREMENT_MANAGER: { home: '/internal/procurement', menu: ['overview', 'procurement_box', 'order_release', 'master_data'] },
  PLANNING_USER: { home: '/internal/planning', menu: ['overview', 'planning_box', 'order_release', 'shipments_logistics'] },
  FINANCE_USER: { home: '/internal/order-release?stage=FINANCIAL_RELEASE', menu: ['overview', 'order_release'] },
  FINANCE_MANAGER: { home: '/internal/order-release?stage=FINANCIAL_RELEASE', menu: ['overview', 'sales_orders', 'order_release'] },
  REPORT_VIEWER: { home: '/internal', menu: ['overview'] },
  AUDITOR: { home: '/internal', menu: ['overview', 'audit_trail', 'user_management'] },
};

function permissionsFor(role: string): ModulePermissions {
  if (role === 'SYSTEM_ADMINISTRATOR') return deriveLegacyPermissions(PERMISSION_CATALOG.map(permissionCode));
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def?.permissionFilter, `${role} is in the role catalog`);
  return deriveLegacyPermissions(PERMISSION_CATALOG.filter(def.permissionFilter).map(permissionCode));
}

function accountFor(email: string, role: string): UserAccount {
  return {
    id: `u-${email}`,
    userType: 'internal',
    userName: email,
    fullName: email,
    email,
    department: 'Energya',
    role,
    roles: [role],
    status: 'Active',
    permissions: permissionsFor(role),
  };
}

type AuthValue = NonNullable<React.ContextType<typeof AuthContext>>;

function renderAs(user: UserAccount, path: string, node: React.ReactNode): string {
  const auth = {
    currentUser: user,
    jwtToken: null,
    hasPermission: (key: keyof ModulePermissions) => Boolean(user.permissions[key]),
  } as unknown as AuthValue;
  return renderToString(
    <MemoryRouter initialEntries={[path]}>
      <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>
    </MemoryRouter>
  );
}

const sidebar = (internalTab: 'overview' | 'costing_pricing') => (
  <Sidebar platformMode="internal" activeCustomerTab="dashboard" activeInternalTab={internalTab} isOpenMobile={false} setIsOpenMobile={() => undefined} />
);
const navKeys = (html: string) => [...html.matchAll(/data-nav-key="([^"]+)"/g)].map((m) => m[1]);

describe('Every seeded account lands on its own dashboard (items 18, 25)', () => {
  for (const [email, role] of SEEDED_ACCOUNTS) {
    it(`${email} (${role})`, () => {
      const user = accountFor(email, role);
      const dest = resolvePostLoginDestination(user);
      assert.deepEqual(dest, { ok: true, path: EXPECTED[role].home });
      // The landing page opens for this user (no permission redirect, no error page).
      const [pathname] = EXPECTED[role].home.split('?');
      const tab = internalTabFromPath(pathname);
      assert.ok(tab, `${pathname} is an internal page`);
      assert.equal(user.permissions[INTERNAL_TAB_PERMISSION[tab!]], true, `${role} holds the permission of ${tab}`);
      if (tab === 'procurement_box' || tab === 'planning_box') {
        assert.equal(flowActorRoles({ roles: [role] })[tab === 'procurement_box' ? 'procurement' : 'planning'], true);
      }
      // "/" and the login page send a signed-in user to the same home.
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user, pathname: '/' }), { action: 'redirect', to: EXPECTED[role].home });
    });
  }

  it('the Sales manager no longer gets the Technical Office flag from container study rights (item 25)', () => {
    assert.equal(permissionsFor('SALES_MANAGER').technicalOffice, false);
    assert.equal(permissionsFor('TECHNICAL_OFFICE_ENGINEER').technicalOffice, true);
    assert.equal(permissionsFor('TECHNICAL_OFFICE_MANAGER').technicalOffice, true);
  });
});

describe('Every seeded account sees only its own menu (items 19, 26, 28, 29)', () => {
  for (const [email, role] of SEEDED_ACCOUNTS) {
    it(`${email} (${role}): sidebar entries`, () => {
      const user = accountFor(email, role);
      const html = renderAs(user, '/internal', sidebar('overview'));
      assert.deepEqual(navKeys(html), EXPECTED[role].menu);
      assert.match(html, />Profile</, 'Profile stays in the menu');
      // Every entry opens a page the user holds the permission for.
      for (const item of internalMenuItems([role], (k) => Boolean(user.permissions[k]))) {
        if (item.key === 'v2') continue;
        const tab = internalTabFromPath(item.path.split('?')[0]);
        assert.ok(tab && user.permissions[INTERNAL_TAB_PERMISSION[tab]], `${role}: ${item.key} opens`);
      }
    });
  }

  it('Sales: Dashboard, Company overview, Quotations, Customer requests and exactly one New Quotation; no TO, Costing, Audit, Departments, V2 or Power BI', () => {
    const html = renderAs(accountFor('sales@energya.com', 'SALES_MANAGER'), '/internal', sidebar('overview'));
    for (const label of ['Dashboard', 'Company overview', 'Quotations', 'Customer requests', 'New Quotation']) assert.match(html, new RegExp(`>${label}<`));
    // "Dashboard" is the Sales dashboard; the company overview keeps /internal.
    const items = internalMenuItems(['SALES_MANAGER'], (k) => Boolean(permissionsFor('SALES_MANAGER')[k]));
    assert.deepEqual(
      items.slice(0, 2).map((i) => [i.label, i.path]),
      [['Dashboard', '/internal/sales-dashboard'], ['Company overview', '/internal']]
    );
    assert.equal(html.match(/>New Quotation</g)?.length, 1);
    for (const gone of ['Technical Office', 'Costing', 'Audit Trail', 'Department Workspaces', 'V2 Platform', 'Power BI', 'Production', 'Finance']) {
      assert.doesNotMatch(html, new RegExp(`>${gone}[^<]*<`), `${gone} is not in the Sales menu`);
    }
  });

  it('TO manager: his Dashboard and Incoming in the menu, the company overview named so; the active entry follows the page (R3)', () => {
    const role = 'TECHNICAL_OFFICE_MANAGER';
    const items = internalMenuItems([role], (k) => Boolean(permissionsFor(role)[k]));
    assert.deepEqual(
      items.map((i) => [i.key, i.label, i.path]),
      [
        ['to_dashboard', 'Dashboard', '/internal/technical-office?tab=manager-dashboard'],
        ['overview', 'Company overview', '/internal'],
        ['to_incoming', 'Incoming', '/internal/technical-office?tab=incoming'],
        ['master_data', 'Master Data', '/internal/master-data'],
      ]
    );
    const [dash, , incoming] = items;
    const active = (pathname: string, search: string) => [dash, incoming].filter((i) => isInternalMenuItemActive(i, pathname, search)).map((i) => i.key);
    assert.deepEqual(active('/internal/technical-office', '?tab=manager-dashboard'), ['to_dashboard']);
    assert.deepEqual(active('/internal/technical-office', ''), ['to_dashboard'], 'the landing');
    assert.deepEqual(active('/internal/technical-office', '?tab=incoming&view=late'), ['to_incoming']);
    assert.deepEqual(active('/internal/technical-office/quotations/inq-1', ''), ['to_incoming'], 'a quotation opened from Incoming');
    assert.deepEqual(active('/internal/master-data', ''), []);
    // The engineer and the administrator keep the one Technical Office entry.
    for (const other of ['TECHNICAL_OFFICE_ENGINEER', 'SYSTEM_ADMINISTRATOR']) {
      const keys = internalMenuItems([other], (k) => Boolean(permissionsFor(other)[k])).map((i) => i.key);
      assert.ok(keys.includes('technical_office') && !keys.includes('to_dashboard') && !keys.includes('to_incoming'), other);
    }
  });

  it('Costing users keep the main menu and Profile beside the Costing navigation (item 29)', () => {
    const html = renderAs(accountFor('k.salem@energya.com', 'COSTING_MANAGER'), '/internal/costing?tab=quotation_box', sidebar('costing_pricing'));
    assert.match(html, />Main menu</);
    assert.deepEqual(navKeys(html), EXPECTED.COSTING_MANAGER.menu);
    assert.match(html, />Profile</);
  });

  it('the V2 Platform route sends Sales to their own home; the administrator keeps it (item 28)', () => {
    for (const path of ['/v2', '/v2/security', '/v2/internal']) {
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: accountFor('sales@energya.com', 'SALES_MANAGER'), pathname: path }), {
        action: 'redirect',
        to: '/internal/sales-dashboard',
      });
    }
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: accountFor('admin@energya.com', 'SYSTEM_ADMINISTRATOR'), pathname: '/v2' }), {
      action: 'allow',
    });
  });

  it('old links to retired pages go where their content lives now (item 29)', () => {
    assert.equal(retiredInternalPageRedirect('departments', '?box=procurement&inquiry=abc', '/internal'), '/internal/procurement?inquiry=abc');
    assert.equal(retiredInternalPageRedirect('departments', '?box=planning', '/internal'), '/internal/planning');
    assert.equal(retiredInternalPageRedirect('departments', '', '/home'), '/home');
    assert.equal(retiredInternalPageRedirect('orders_production', '', '/home'), '/internal/order-release?stage=TECHNICAL_RELEASE');
    assert.equal(retiredInternalPageRedirect('finance_collections', '', '/home'), '/internal/order-release?stage=FINANCIAL_RELEASE');
    assert.equal(retiredInternalPageRedirect('reports_analytics', '', '/home'), '/home');
    assert.equal(retiredInternalPageRedirect('sales_quotations', '', '/home'), null);
  });
});

describe('Technical Office tab bar per account (items 19, 24)', () => {
  /** Labels of the page's own tab bar (the box inside a tab has a tab bar of its own). */
  const tabLabels = (html: string) => {
    const start = html.indexOf('aria-label="Technical Office sections"');
    assert.ok(start >= 0, 'the Technical Office tab bar renders');
    const end = html.indexOf('role="tablist"', start);
    const bar = html.slice(start, end > start ? end : undefined);
    return [...bar.matchAll(/role="tab"[^>]*>(?:<[^>]+>)*([^<]+)</g)].map((m) => m[1].trim());
  };

  it('the TO manager sees Dashboard and Incoming only (R3)', () => {
    const html = renderAs(accountFor('to.manager@energya.local', 'TECHNICAL_OFFICE_MANAGER'), '/internal/technical-office', <TechnicalOffice />);
    assert.deepEqual(tabLabels(html), ['Dashboard', 'Incoming']);
    assert.doesNotMatch(html, /Live dashboard|>Assign</);
    assert.doesNotMatch(html, /Design Workbench|Dispatch Queue|Manager View|My Work/);
  });

  it('the TO engineer has no Design Workbench tab and opens VIP Custom Cables from a tab (items 24, 33)', () => {
    const html = renderAs(accountFor('technical@energya.com', 'TECHNICAL_OFFICE_ENGINEER'), '/internal/technical-office', <TechnicalOffice />);
    assert.deepEqual(tabLabels(html), ['My Work', 'Quotation box', 'VIP Custom Cables']);
  });

  it('the administrator sees VIP assign where the Dispatch Queue was (item 20)', () => {
    const html = renderAs(accountFor('admin@energya.com', 'SYSTEM_ADMINISTRATOR'), '/internal/technical-office', <TechnicalOffice />);
    assert.ok(tabLabels(html).includes('VIP assign'));
    assert.doesNotMatch(html, /Dispatch Queue/);
  });

  it('the Technical Office pages under the TO tab are internal pages (VIP request, VIP Custom Cables)', () => {
    for (const path of [
      '/internal/technical-office/requests/r1',
      '/internal/technical-office/quotations/q1',
      '/internal/technical-office/vip-cables',
      '/internal/technical-office/vip-cables/request%3Ar1',
    ]) {
      assert.equal(internalTabFromPath(path), 'technical_office', path);
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: accountFor('technical@energya.com', 'TECHNICAL_OFFICE_ENGINEER'), pathname: path }), { action: 'allow' }, path);
    }
    assert.equal(internalTabFromPath('/internal/technical-office/vip-cables/a/b'), null);
  });
});
