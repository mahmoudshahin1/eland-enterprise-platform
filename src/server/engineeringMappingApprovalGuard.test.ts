import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertSupervisorMayApprove, sanitizeRequestedMappingStatus, SUPERVISOR_ONLY_APPROVAL_MESSAGE } from './engineeringMappingApprovalGuard';

describe('engineeringMappingApprovalGuard', () => {
  it('nonSupervisorCannotApproveViaPutOrImport', () => {
    assert.throws(() => assertSupervisorMayApprove(false), new RegExp(SUPERVISOR_ONLY_APPROVAL_MESSAGE));
    assert.equal(sanitizeRequestedMappingStatus('approved', false), 'SUBMITTED');
    assert.equal(sanitizeRequestedMappingStatus('DRAFT', false), 'DRAFT');
  });
  it('supervisor approves', () => {
    assert.doesNotThrow(() => assertSupervisorMayApprove(true));
    assert.equal(sanitizeRequestedMappingStatus('APPROVED', true), 'APPROVED');
  });
  it('non-string status is ignored', () => {
    assert.equal(sanitizeRequestedMappingStatus(undefined, false), undefined);
  });
});
