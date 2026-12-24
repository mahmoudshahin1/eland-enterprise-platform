import assert from 'node:assert/strict';
import test from 'node:test';
import { customerShippingIsRestricted } from './customerShippingPolicy';

test('customer shipping policy restricts only when every scoped customer is restricted', () => {
  assert.equal(customerShippingIsRestricted([{ shippingPolicy: 'RESTRICTED' }]), true);
  assert.equal(customerShippingIsRestricted([{ shippingPolicy: 'RESTRICTED' }, { shippingPolicy: 'STANDARD' }]), false);
  assert.equal(customerShippingIsRestricted([]), false);
});
