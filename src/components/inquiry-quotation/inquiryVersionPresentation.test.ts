import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildInquiryVersionView } from './inquiryVersionPresentation';

const row = (id: string, versionNo: number, isCurrent: boolean, status = 'DRAFT', lifecycle?: string) => ({
  id,
  versionNo,
  isCurrent,
  status,
  commercialMetadata: lifecycle ? { portalLifecycle: lifecycle } : {},
});

describe('inquiry version view (items 4 and 8)', () => {
  it('an earlier version names the current one', () => {
    const family = [row('v1', 1, false), row('v2', 2, true)];
    const view = buildInquiryVersionView({ inquiry: family[0], versions: family, isCustomer: true });
    assert.equal(view?.isSuperseded, true);
    assert.deepEqual(view?.currentVersion, { id: 'v2', versionNo: 2 });
  });

  it('an earlier version that was cancelled still reads as history and names the current one', () => {
    const family = [row('v1', 1, false, 'CANCELLED', 'CANCELED'), row('v2', 2, true)];
    const view = buildInquiryVersionView({ inquiry: family[0], versions: family, isCustomer: false });
    assert.equal(view?.isSuperseded, true);
    assert.deepEqual(view?.currentVersion, { id: 'v2', versionNo: 2 });
  });

  it('the current version is not history', () => {
    const family = [row('v1', 1, false), row('v2', 2, true)];
    const view = buildInquiryVersionView({ inquiry: family[1], versions: family, isCustomer: false });
    assert.equal(view?.isSuperseded, false);
    assert.equal(view?.currentVersion, null);
  });
});
