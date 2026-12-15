import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { lastCustomerListPath, rememberCustomerList, shouldRestoreCustomerList, readCustomerList } from './customerListMemory';

describe('customer register memory (item 3)', () => {
  it('gives back the same filters and page, also on a second read (StrictMode)', () => {
    const state = { page: 3, pageSize: 25, statusFilter: 'SUBMITTED', search: 'INQ26', cableType: 'Power Cable', dateFrom: '2026-12-01', dateTo: '' };
    rememberCustomerList('/customer/inquiries', state);
    assert.deepEqual(readCustomerList('/customer/inquiries'), state);
    assert.deepEqual(readCustomerList('/customer/inquiries'), state);
    assert.equal(readCustomerList('/customer/quotations'), undefined);
    assert.equal(lastCustomerListPath(), '/customer/inquiries');
  });

  it('restores on Back and on the browser back button only', () => {
    assert.equal(shouldRestoreCustomerList({ navigationType: 'POP', state: null }), true);
    assert.equal(shouldRestoreCustomerList({ navigationType: 'PUSH', state: { restoreList: true } }), true);
    assert.equal(shouldRestoreCustomerList({ navigationType: 'PUSH', state: null }), false);
  });
});
