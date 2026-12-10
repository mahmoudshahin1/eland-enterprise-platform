import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CUSTOMER_PORTAL_PERMISSION_CODES,
  assertCustomerPortalPermissionCode,
} from './customerPortalPermissions';

describe('customer portal permission boundary', () => {
  it('only accepts registered CUSTOMER_PORTAL codes', () => {
    for (const code of CUSTOMER_PORTAL_PERMISSION_CODES) {
      assert.doesNotThrow(() => assertCustomerPortalPermissionCode(code));
    }
  });

  it('rejects internal permission codes from the customer grant path', () => {
    assert.throws(
      () => assertCustomerPortalPermissionCode('ADMIN:ROLE:MANAGE'),
      /Unsupported customer portal permission/,
    );
  });
});
