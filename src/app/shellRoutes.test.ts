import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UNIFIED_LOGIN_PATH } from '../auth/loginRoutes';
import { ModulePermissions, UserAccount } from '../types';
import {
  CUSTOMER_HOME_PATH,
  INTERNAL_DESIGN_PREVIEW_PATH,
  INTERNAL_HOME_PATH,
  customerPathForTab,
  customerTabFromPath,
  customerInquiryIdFromPath,
  isCustomerInquiryDetailPath,
  isDesignPreviewPath,
  defaultHomePath,
  internalPathForTab,
  internalTabFromPath,
  postLoginPath,
  resolvePostLoginDestination,
  resolveShellNavigation,
} from './shellRoutes';

function user(partial: Partial<UserAccount> & Pick<UserAccount, 'userType'>): UserAccount {
  return {
    id: 'u-1',
    userName: 'user',
    fullName: 'Test User',
    email: 'user@example.com',
    department: 'QA',
    role: 'TEST',
    status: 'Active',
    permissions: {} as ModulePermissions,
    ...partial,
  };
}

describe('Application shell route map', () => {
  it('maps existing customer and internal tabs to URL paths', () => {
    assert.equal(customerPathForTab('dashboard'), '/customer');
    assert.equal(customerPathForTab('products'), '/customer/products');
    assert.equal(customerPathForTab('price_estimation'), '/customer/inquiries');
    assert.equal(customerPathForTab('support'), '/customer/support');
    assert.equal(internalPathForTab('overview'), '/internal');
    assert.equal(internalPathForTab('technical_office'), '/internal/technical-office');
    assert.equal(internalPathForTab('costing_pricing'), '/internal/costing');
    assert.equal(internalTabFromPath('/internal/costing'), 'costing_pricing');
    assert.equal(internalPathForTab('user_management'), '/internal/administration');
    assert.equal(customerTabFromPath('/customer/inquiries/'), 'price_estimation');
    assert.equal(customerTabFromPath('/customer/inquiries/inq-123'), 'price_estimation');
    assert.equal(internalTabFromPath('/internal/quotations'), 'sales_quotations');
    assert.equal(internalTabFromPath('/internal/sales-orders'), 'sales_orders');
    assert.equal(internalTabFromPath('/internal/sales-agreements'), 'sales_orders');
    assert.equal(internalTabFromPath('/internal/fulfillment'), 'sales_orders');
  });

  it('sends unauthenticated users to /login and keeps dedicated login paths', () => {
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: false, pathname: '/internal/costing' }), {
      action: 'redirect',
      to: UNIFIED_LOGIN_PATH,
    });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: false, pathname: '/login/users' }), {
      action: 'allow',
    });
  });

  it('lands authenticated users on the correct portal home', () => {
    const customer = user({ userType: 'customer' });
    const internal = user({ userType: 'internal' });
    const admin = user({
      userType: 'internal',
      permissions: { userManagement: true } as ModulePermissions,
    });
    assert.equal(defaultHomePath(customer), CUSTOMER_HOME_PATH);
    assert.equal(defaultHomePath(internal), INTERNAL_HOME_PATH);
    assert.equal(CUSTOMER_HOME_PATH, '/customer');
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/' }), {
      action: 'redirect',
      to: CUSTOMER_HOME_PATH,
    });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/login' }), {
      action: 'redirect',
      to: INTERNAL_HOME_PATH,
    });
    assert.equal(postLoginPath(internal), INTERNAL_HOME_PATH);
    assert.equal(postLoginPath(admin), INTERNAL_HOME_PATH);
    assert.equal(postLoginPath(customer), CUSTOMER_HOME_PATH);
    assert.equal(resolvePostLoginDestination(internal).ok, true);
    assert.equal(resolvePostLoginDestination(admin).ok, true);
    assert.equal(resolvePostLoginDestination(customer).ok, true);
  });

  it('does not use a login portal URL to choose Internal vs Customer after authentication', () => {
    const customer = user({ userType: 'customer' });
    const internal = user({ userType: 'internal' });
    const eland = user({
      userType: 'customer',
      companyName: 'ELAND Cables',
      email: 'david.smith@elandcables.com',
      customerMasterIds: ['cust-eland'],
    });
    assert.equal(postLoginPath(internal), '/internal');
    assert.equal(postLoginPath(customer), '/customer');
    assert.equal(postLoginPath(eland), '/customer');
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/login/admin' }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/login/customer' }),
      { action: 'redirect', to: INTERNAL_HOME_PATH }
    );
  });

  it('keeps unassigned customer users on login instead of opening a generic customer portal', () => {
    const unassigned = user({ userType: 'customer', customerMasterIds: [] });
    const dest = resolvePostLoginDestination(unassigned);
    assert.equal(dest.ok, false);
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: unassigned, pathname: '/login' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: unassigned, pathname: '/customer' }),
      { action: 'redirect', to: UNIFIED_LOGIN_PATH }
    );
  });

  it('does not invent a context selector when a customer has multiple CustomerUser assignments', () => {
    const multi = user({ userType: 'customer', customerMasterIds: ['cust-a', 'cust-b'] });
    const dest = resolvePostLoginDestination(multi);
    assert.equal(dest.ok, false);
    if (!dest.ok) {
      assert.equal(dest.reason, 'ambiguous_customer');
    }
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: multi, pathname: '/customer' }),
      { action: 'redirect', to: UNIFIED_LOGIN_PATH }
    );
  });

  it('blocks customers from internal deep links without leaking those routes', () => {
    const customer = user({ userType: 'customer' });
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/internal/costing' }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/customer/inquiries' }),
      { action: 'allow' }
    );
    assert.equal(customerInquiryIdFromPath('/customer/inquiries/inq-123'), 'inq-123');
    assert.equal(isCustomerInquiryDetailPath('/customer/inquiries/inq-123'), true);
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/customer/inquiries/inq-123' }),
      { action: 'allow' }
    );
  });

  it('allows internal users on internal paths and redirects them away from customer URLs', () => {
    const internal = user({ userType: 'internal' });
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/internal/technical-office' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/customer/support' }),
      { action: 'redirect', to: INTERNAL_HOME_PATH }
    );
  });

  it('marks an unknown internal address as not found so the overview can say so', () => {
    const internal = user({ userType: 'internal' });
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/internal/quotations/new' }),
      { action: 'redirect', to: INTERNAL_HOME_PATH, notFound: true }
    );
  });

  it('sends logout and unknown authenticated URLs to a safe destination', () => {
    const customer = user({ userType: 'customer' });
    assert.equal(UNIFIED_LOGIN_PATH, '/login');
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/not-a-real-page' }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: false, user: null, pathname: '/customer/inquiries' }),
      { action: 'redirect', to: UNIFIED_LOGIN_PATH }
    );
  });

  it('keeps ELAND customers on the allowed customer tabs', () => {
    const eland = user({
      userType: 'customer',
      companyName: 'ELAND Cables',
      email: 'david.smith@elandcables.com',
    });
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/drum-optimizer' }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/support' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/sales-orders' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/documents' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/products' }),
      { action: 'allow' }
    );
  });

  it('allows portal profile routes and blocks the other portal profile', () => {
    const customer = user({ userType: 'customer' });
    const internal = user({ userType: 'internal' });
    const eland = user({
      userType: 'customer',
      companyName: 'ELAND Cables',
      email: 'david.smith@elandcables.com',
    });
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: false, pathname: '/customer/profile' }),
      { action: 'redirect', to: UNIFIED_LOGIN_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/customer/profile' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: eland, pathname: '/customer/profile' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/internal/profile' }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/internal/profile' }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/customer/profile' }),
      { action: 'redirect', to: INTERNAL_HOME_PATH }
    );
  });

  it('R13-2 (D9): the design preview is the system administrator\'s own; every other role is sent home', () => {
    const admin = user({ userType: 'internal', role: 'SYSTEM_ADMINISTRATOR', roles: ['SYSTEM_ADMINISTRATOR'] });
    const auditor = user({ userType: 'internal', role: 'AUDITOR', roles: ['AUDITOR'] });
    const customer = user({ userType: 'customer' });
    assert.equal(isDesignPreviewPath(INTERNAL_DESIGN_PREVIEW_PATH), true);
    assert.equal(isDesignPreviewPath('/internal/design-preview/'), true);
    assert.equal(isDesignPreviewPath('/internal/profile'), false);
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: admin, pathname: INTERNAL_DESIGN_PREVIEW_PATH }),
      { action: 'allow' }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: auditor, pathname: INTERNAL_DESIGN_PREVIEW_PATH }),
      { action: 'redirect', to: postLoginPath(auditor) }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: INTERNAL_DESIGN_PREVIEW_PATH }),
      { action: 'redirect', to: CUSTOMER_HOME_PATH }
    );
    assert.deepEqual(
      resolveShellNavigation({ isAuthenticated: false, pathname: INTERNAL_DESIGN_PREVIEW_PATH }),
      { action: 'redirect', to: UNIFIED_LOGIN_PATH }
    );
  });

  it('the V2 pages are gone: an old address opens the home page, for staff with the line that says so', () => {
    const customer = user({ userType: 'customer' });
    const internal = user({ userType: 'internal', role: 'SYSTEM_ADMINISTRATOR', roles: ['SYSTEM_ADMINISTRATOR'] });
    for (const pathname of ['/v2', '/v2/security', '/v2/master-data', '/v2/modules/engineering/master/cables', '/v2/internal/commercial', '/v2/customer/inquiries']) {
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: internal, pathname }), { action: 'redirect', to: INTERNAL_HOME_PATH, notFound: true }, pathname);
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: customer, pathname }), { action: 'redirect', to: CUSTOMER_HOME_PATH }, pathname);
    }
  });

  it('keeps customers and staff each in their own part of the application', () => {
    const customer = user({ userType: 'customer' });
    const internal = user({ userType: 'internal', role: 'SYSTEM_ADMINISTRATOR', roles: ['SYSTEM_ADMINISTRATOR'] });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/customer/support' }), { action: 'allow' });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: customer, pathname: '/internal/costing' }), { action: 'redirect', to: CUSTOMER_HOME_PATH });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/internal/costing' }), { action: 'allow' });
    assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: internal, pathname: '/customer/inquiries' }), { action: 'redirect', to: INTERNAL_HOME_PATH });
  });

  it('retired VIP journey / process routes send customers to the standard inquiry journey', () => {
    const customer = user({ userType: 'customer', customerMasterIds: ['cm-1'] });
    for (const pathname of ['/customer/journey', '/customer/process']) {
      assert.deepEqual(resolveShellNavigation({ isAuthenticated: true, user: customer, pathname }), {
        action: 'redirect',
        to: '/customer/inquiries',
      });
    }
    assert.equal(customerTabFromPath('/customer/journey'), null);
    assert.equal(customerTabFromPath('/customer/process'), null);
    assert.equal(customerPathForTab('price_estimation'), '/customer/inquiries');
  });
});
