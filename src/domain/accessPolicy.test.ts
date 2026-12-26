import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideAccess, isSalesManagement, maySeeCosts, maySeeMaterialPrices, normalizeApiPath } from './accessPolicy';

const STAFF = ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER', 'REPORT_VIEWER', 'AUDITOR'];
const may = (role: string, method: string, path: string) => decideAccess({ signedIn: true, userType: 'internal', roles: [role] }, method, path).allowed;
const who = (method: string, path: string) => STAFF.filter((role) => may(role, method, path));
const customer = (path: string, method = 'GET') => decideAccess({ signedIn: true, userType: 'customer', roles: ['CUSTOMER_USER'] }, method, path).allowed;

describe('Who may call which part of the server', () => {
  it('without a session only sign-in, a forgotten password and the health check answer', () => {
    const anybody = (path: string) => decideAccess({ signedIn: false, roles: [] }, 'POST', path).allowed;
    for (const path of ['/auth/login', '/auth/forgot-password', '/auth/reset-password', '/health', '/platform/health', '/mail/bridge/pending']) assert.equal(anybody(path), true, path);
    for (const path of ['/auth/roles', '/auth/login/x', '/notifications/emails', '/inquiries', '/anything-added-later', '/mail/bridgex', '/platform/status']) assert.equal(anybody(path), false, path);
  });

  it('a customer reaches the customer parts and nothing else, a part added later included', () => {
    for (const path of ['/customer/inquiries', '/inquiries/1', '/quotations/1', '/v2/inquiries/1/quotation', '/master/cables/X', '/customer-service/cases', '/notifications', '/cables/X/tds.pdf', '/custom-cable-requests/inquiry/1/status']) assert.equal(customer(path), true, path);
    for (const path of ['/master/boms', '/master/raw-materials', '/costing/1', '/quotation-flow/quotations/1', '/crm/leads', '/admin/users', '/custom-cable-requests', '/v2/workflows/templates', '/v2/modules', '/d365/sync-status', '/anything-added-later']) assert.equal(customer(path), false, path);
    // An account whose type is not known is held to the same rule.
    assert.equal(decideAccess({ signedIn: true, userType: null, roles: ['COSTING_MANAGER'] }, 'GET', '/costing/1').allowed, false);
  });

  it('costs and material prices: Costing, and Procurement for the prices it answers', () => {
    assert.deepEqual(who('GET', '/costing/1'), ['COSTING_USER', 'COSTING_MANAGER']);
    assert.deepEqual(who('GET', '/master/raw-material-prices'), ['COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER']);
    assert.deepEqual(who('GET', '/master/market-metals/imports'), ['COSTING_USER', 'COSTING_MANAGER']);
    assert.deepEqual(STAFF.filter((role) => maySeeMaterialPrices([role])), ['COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER']);
    assert.equal(maySeeMaterialPrices(['TECHNICAL_OFFICE_MANAGER', 'SYSTEM_ADMINISTRATOR']), true);
    assert.deepEqual(who('GET', '/master/export/raw-material-prices'), ['COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER']);
    assert.deepEqual(STAFF.filter((role) => maySeeCosts([role])), ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'COSTING_USER', 'COSTING_MANAGER']);
  });

  it('what a cable is made of: the Technical Office, Costing and Procurement', () => {
    const makers = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER', 'PROCUREMENT_USER', 'PROCUREMENT_MANAGER'];
    for (const path of ['/master/boms', '/master/raw-materials', '/master/bom-conflicts', '/master/engineering-mappings/X', '/master/costing-readiness']) assert.deepEqual(who('GET', path), makers, path);
  });

  it('Sales\' own pages are Sales\' only; Finance\'s manager reads offers and orders', () => {
    for (const path of ['/crm/leads', '/customer-service/cases', '/sales-workbench', '/commercial/clarifications/threads', '/rfq-intake/customers']) assert.deepEqual(who('GET', path), ['SALES_REPRESENTATIVE', 'SALES_MANAGER'], path);
    assert.deepEqual(who('GET', '/quotations/1'), ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'FINANCE_MANAGER']);
    assert.deepEqual(who('POST', '/quotations/1/price'), ['SALES_REPRESENTATIVE', 'SALES_MANAGER']);
    assert.deepEqual(who('PUT', '/crm/quotas'), ['SALES_MANAGER']);
    assert.deepEqual(who('POST', '/crm/sync'), ['SALES_REPRESENTATIVE', 'SALES_MANAGER']);
    assert.deepEqual(STAFF.filter((role) => isSalesManagement([role])), ['SALES_MANAGER']);
    assert.deepEqual(who('POST', '/sales-orders/direct-mts'), ['SALES_MANAGER']);
  });

  it('Order Release: Sales, Finance and Planning, not Procurement', () => {
    assert.deepEqual(who('GET', '/order-release'), ['SALES_REPRESENTATIVE', 'SALES_MANAGER', 'PLANNING_USER', 'FINANCE_USER', 'FINANCE_MANAGER']);
    assert.equal(may('FINANCE_USER', 'POST', '/order-release/1/finance-release'), true);
  });

  it('the numbers of the whole company are for management, the outgoing mail for the administrator', () => {
    assert.deepEqual(who('GET', '/admin/platform/dashboard/kpis'), ['REPORT_VIEWER', 'AUDITOR']);
    assert.deepEqual(who('GET', '/notifications/emails'), []);
    assert.deepEqual(who('GET', '/v2/modules'), []);
    assert.equal(may('SYSTEM_ADMINISTRATOR', 'GET', '/notifications/emails'), true);
  });

  it('Finance, the report viewer and the auditor only read, but for Finance\'s own steps', () => {
    for (const role of ['FINANCE_USER', 'REPORT_VIEWER', 'AUDITOR']) {
      assert.equal(may(role, 'POST', '/anything-added-later'), false, role);
      assert.equal(may(role, 'GET', '/anything-added-later'), true, role);
      assert.equal(may(role, 'POST', '/notifications/1/read'), true, role);
    }
    assert.equal(may('FINANCE_USER', 'POST', '/crm/finance'), true);
  });

  it('a role made in Administration is left to its permissions, and opens nothing more to a department', () => {
    const both = ['SALES_REPRESENTATIVE', 'REGIONAL_ADVISOR'];
    assert.equal(decideAccess({ signedIn: true, userType: 'internal', roles: both }, 'GET', '/costing/1').allowed, false);
    assert.equal(maySeeMaterialPrices(both), false);
    assert.equal(maySeeCosts(['FINANCE_MANAGER', 'REGIONAL_ADVISOR']), false);
    assert.equal(may('REGIONAL_ADVISOR', 'GET', '/costing/1'), true);
    assert.equal(decideAccess({ signedIn: true, userType: 'internal', roles: ['costing user'] }, 'GET', '/costing/1').allowed, true);
  });

  it('a path means the same however it is written', () => {
    for (const path of ['/Notifications/EMAILS', '/notifications/emails/', '/notifications/emails?x=1', '/notifications/emails#x', '//notifications//emails', '/notifications/%65mails']) assert.equal(may('SALES_MANAGER', 'GET', path), false, path);
    assert.equal(normalizeApiPath('/A/b/'), '/a/b');
    assert.equal(normalizeApiPath(''), '/');
  });
});
