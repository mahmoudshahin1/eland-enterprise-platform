import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TCR_CABLE_MASTER_PUBLISH_ENABLED,
} from '../domain/tcrCableMasterPublishPolicy';
import { isClosedForApprovalTcrStatus } from '../domain/tcrStatus';

describe('TCR Cable Master publish guard (test phase)', () => {
  it('is disabled by default', () => {
    assert.equal(TCR_CABLE_MASTER_PUBLISH_ENABLED, false);
  });
});

describe('TCR approval state', () => {
  it('blocks approving closed requests only', () => {
    for (const s of ['APPROVED', 'IMPLEMENTED', 'REJECTED', 'CANCELLED']) assert.equal(isClosedForApprovalTcrStatus(s), true);
    for (const s of ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW']) assert.equal(isClosedForApprovalTcrStatus(s), false);
  });
});
