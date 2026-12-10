import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planQueueFocus, type QueueFocusInput } from './queueFocusPlan';

const base: QueueFocusInput = {
  focusRequestId: 'r2',
  loading: false,
  loadedFilter: '',
  activeFilter: '',
  requestIds: ['r1', 'r2', 'r3'],
  filterClearedFor: null,
};

describe('planQueueFocus', () => {
  it('scrolls to the linked request once the list is loaded', () => {
    assert.equal(planQueueFocus(base), 'scroll');
  });

  it('waits without a link, while loading, or while the list belongs to another filter', () => {
    assert.equal(planQueueFocus({ ...base, focusRequestId: null }), 'wait');
    assert.equal(planQueueFocus({ ...base, focusRequestId: undefined }), 'wait');
    assert.equal(planQueueFocus({ ...base, loading: true }), 'wait');
    assert.equal(planQueueFocus({ ...base, loadedFilter: 'eng-1', activeFilter: '' }), 'wait');
  });

  it('clears the co-worker filter once when the request is not in the filtered list', () => {
    const filtered = { ...base, loadedFilter: 'eng-1', activeFilter: 'eng-1', requestIds: ['r1'] };
    assert.equal(planQueueFocus(filtered), 'clear_filter');
    // after clearing, the unfiltered list is awaited, and a request that is still absent is reported as missing
    assert.equal(planQueueFocus({ ...filtered, loadedFilter: 'eng-1', activeFilter: '', filterClearedFor: 'r2' }), 'wait');
    assert.equal(planQueueFocus({ ...base, requestIds: ['r1'], filterClearedFor: 'r2' }), 'missing');
  });

  it('does not clear the filter a second time for the same link', () => {
    assert.equal(planQueueFocus({ ...base, loadedFilter: 'eng-1', activeFilter: 'eng-1', requestIds: ['r1'], filterClearedFor: 'r2' }), 'missing');
  });

  it('reports a request that is absent from an unfiltered list as missing', () => {
    assert.equal(planQueueFocus({ ...base, requestIds: [] }), 'missing');
  });

  it('a request found in a filtered list scrolls without touching the filter', () => {
    assert.equal(planQueueFocus({ ...base, loadedFilter: 'eng-1', activeFilter: 'eng-1' }), 'scroll');
  });
});
