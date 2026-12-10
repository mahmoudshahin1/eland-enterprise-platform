import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canViewTds, type TdsAccessCable } from './tdsAccess';

const OWN = ['cust-a'];

const cable = (over: Partial<TdsAccessCable> = {}): TdsAccessCable => ({
  materialNumber: '10009487',
  status: 'ACTIVE',
  visibilityScope: 'GLOBAL',
  ownerCustomerId: null,
  ...over,
});

describe('TDS access', () => {
  it('internal users may open any cable', () => {
    assert.equal(canViewTds({ cable: cable({ visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'x', status: 'INACTIVE' }), customerMasterIds: null, onOwnInquiryLine: false }), 'ALLOW');
  });

  it('globalActive_allowed', () => {
    assert.equal(canViewTds({ cable: cable(), customerMasterIds: OWN, onOwnInquiryLine: false }), 'ALLOW');
  });

  it('inactive catalog cable is forbidden unless it is on the customer inquiry', () => {
    const inactive = cable({ status: 'INACTIVE' });
    assert.equal(canViewTds({ cable: inactive, customerMasterIds: OWN, onOwnInquiryLine: false }), 'FORBIDDEN');
    assert.equal(canViewTds({ cable: inactive, customerMasterIds: OWN, onOwnInquiryLine: true }), 'ALLOW');
  });

  it('testCable_forbidden', () => {
    assert.equal(canViewTds({ cable: cable({ materialNumber: '04B9-CABLE-1' }), customerMasterIds: OWN, onOwnInquiryLine: false }), 'FORBIDDEN');
  });

  it('ownCustomerOnly_allowed', () => {
    const own = cable({ visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-a', status: 'PENDING' });
    assert.equal(canViewTds({ cable: own, customerMasterIds: OWN, onOwnInquiryLine: false }), 'ALLOW');
  });

  it('tdsAccess_foreignCustomerOnlyForbidden', () => {
    const foreign = cable({ visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-b' });
    assert.equal(canViewTds({ cable: foreign, customerMasterIds: OWN, onOwnInquiryLine: false }), 'FORBIDDEN');
  });

  it('onOwnInquiryLine_allowed', () => {
    const foreign = cable({ visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-b' });
    assert.equal(canViewTds({ cable: foreign, customerMasterIds: OWN, onOwnInquiryLine: true }), 'ALLOW');
  });

  it('a customer without any company link only reaches catalog cables', () => {
    const own = cable({ visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: 'cust-a' });
    assert.equal(canViewTds({ cable: own, customerMasterIds: [], onOwnInquiryLine: false }), 'FORBIDDEN');
    assert.equal(canViewTds({ cable: cable(), customerMasterIds: [], onOwnInquiryLine: false }), 'ALLOW');
  });
});
