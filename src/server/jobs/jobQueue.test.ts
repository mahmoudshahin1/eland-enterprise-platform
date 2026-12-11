import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JOB_RETRY_MINUTES, retryDelayMs } from './jobQueue';

describe('background job retry policy', () => {
  it('uses the documented 1/5/15/60 minute backoff and caps at 60', () => {
    assert.deepEqual(JOB_RETRY_MINUTES, [1, 5, 15, 60]);
    assert.equal(retryDelayMs(1), 60_000);
    assert.equal(retryDelayMs(2), 5 * 60_000);
    assert.equal(retryDelayMs(3), 15 * 60_000);
    assert.equal(retryDelayMs(4), 60 * 60_000);
    assert.equal(retryDelayMs(99), 60 * 60_000);
  });
});
