import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCustomerBranding } from './customerBranding';

describe('customer branding', () => {
  it('accepts safe six-digit colors and ignores unsafe CSS values', () => {
    assert.deepEqual(resolveCustomerBranding({ brandPrimaryColor: '#123456', brandSecondaryColor: 'red', companyTagline: ' Acme ' }), {
      primary: '#123456', secondary: '#3373b5', logoUrl: null, tagline: 'Acme',
    });
  });
});
