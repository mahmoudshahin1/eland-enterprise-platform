import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SALES_HANDOFF_MARKER, shouldEmitSalesHandoff, withSalesHandoffMarker } from './salesHandoff';

describe('Sales hand-off marker', () => {
  it('first acceptance of a version emits, a repeat does not', () => {
    assert.equal(shouldEmitSalesHandoff({}, 1), true);
    const marked = withSalesHandoffMarker({ portalLifecycle: 'ACCEPTED' }, 1);
    assert.equal(marked[SALES_HANDOFF_MARKER], 1);
    assert.equal(marked.portalLifecycle, 'ACCEPTED');
    assert.equal(shouldEmitSalesHandoff(marked, 1), false);
  });

  it('newVersionV2_emitsAgain', () => {
    const marked = withSalesHandoffMarker({}, 1);
    assert.equal(shouldEmitSalesHandoff(marked, 2), true);
  });

  it('missing or malformed metadata counts as not yet announced', () => {
    assert.equal(shouldEmitSalesHandoff(null, 1), true);
    assert.equal(shouldEmitSalesHandoff([], 1), true);
  });
});
