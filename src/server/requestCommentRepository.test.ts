import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertThreadOpenToActor, validateCommentContent, withCustomerVisibility } from './requestCommentRepository';

describe('requestCommentRepository rules', () => {
  it('customerThreadsExcludeInternal', () => {
    assert.deepEqual(withCustomerVisibility({ customerId: 'c1', status: 'OPEN' }), { customerId: 'c1', status: 'OPEN', visibility: 'CUSTOMER' });
  });
  it('a customer cannot open an INTERNAL thread', () => {
    assert.throws(() => assertThreadOpenToActor({ visibility: 'INTERNAL' }, { userType: 'customer' }), (e: Error & { code?: string }) => e.code === 'NOT_FOUND');
    assert.doesNotThrow(() => assertThreadOpenToActor({ visibility: 'INTERNAL' }, { userType: 'internal' }));
    assert.doesNotThrow(() => assertThreadOpenToActor({ visibility: 'CUSTOMER' }, { userType: 'customer' }));
  });
  it('content is required and capped at 2000 characters', () => {
    assert.throws(() => validateCommentContent('   '), /Write a comment/);
    assert.throws(() => validateCommentContent('x'.repeat(2001)), /at most 2000/);
    assert.equal(validateCommentContent('  ok  '), 'ok');
  });
});
