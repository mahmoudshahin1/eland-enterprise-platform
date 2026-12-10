import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveCustomerTourTier } from './customerTour';

describe('resolveCustomerTourTier', () => {
  it('returns null for non-customer or missing user', () => {
    assert.equal(resolveCustomerTourTier(null), null);
    assert.equal(resolveCustomerTourTier({ userType: 'internal', customerCode: 'DEMO-VIP', companyName: 'VIP', fullName: 'Staff' }), null);
  });

  it('prefers explicit defaultInquiryProcessCode over name/code regex', () => {
    assert.equal(
      resolveCustomerTourTier({
        userType: 'customer',
        customerCode: 'CUST-100',
        companyName: 'Acme Cables',
        fullName: 'Sara',
        defaultInquiryProcessCode: 'VIP_FAST_TRACK',
      }),
      'vip'
    );
    assert.equal(
      resolveCustomerTourTier({
        userType: 'customer',
        customerCode: 'DEMO-VIP',
        companyName: 'VIP Corp',
        fullName: 'David',
        defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
      }),
      'standard'
    );
  });

  it('keeps name/code regex only as fallback for older sessions without process code', () => {
    assert.equal(
      resolveCustomerTourTier({
        userType: 'customer',
        customerCode: 'DEMO-VIP',
        companyName: 'Demo VIP Customer',
        fullName: 'David',
      }),
      'vip'
    );
    assert.equal(
      resolveCustomerTourTier({
        userType: 'customer',
        customerCode: 'DEMO-STD',
        companyName: 'Demo Standard Customer',
        fullName: 'Standard',
      }),
      'standard'
    );
  });
});
