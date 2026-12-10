import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveTechnicalOfficeLanding } from './technicalOfficeLanding';

describe('resolveTechnicalOfficeLanding', () => {
  it('selects the named tab and the request to focus', () => {
    assert.deepEqual(resolveTechnicalOfficeLanding('custom_cables', 'ckabc123'), { tab: 'custom_cables', requestId: 'ckabc123' });
  });
  it('a request without a tab implies Custom Cables', () => {
    assert.deepEqual(resolveTechnicalOfficeLanding(null, 'ckabc123'), { tab: 'custom_cables', requestId: 'ckabc123' });
  });
  it('an unknown tab is ignored but the request is kept', () => {
    assert.deepEqual(resolveTechnicalOfficeLanding('nope', 'r1'), { tab: null, requestId: 'r1' });
  });
  it('malformed request ids are dropped', () => {
    for (const bad of ['', '   ', 'a b', '../x', '<script>', 'x'.repeat(129)]) {
      assert.equal(resolveTechnicalOfficeLanding('custom_cables', bad).requestId, null, bad);
    }
  });
  it('no query keeps the current tab', () => {
    assert.deepEqual(resolveTechnicalOfficeLanding(null, null), { tab: null, requestId: null });
    assert.deepEqual(resolveTechnicalOfficeLanding(undefined, undefined), { tab: null, requestId: null });
  });
});
