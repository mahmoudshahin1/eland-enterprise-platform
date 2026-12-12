import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ALLOWED_TRANSITIONS, assertTransition, isTerminal, type ImportLifecycleStatus } from './lifecycle';

describe('Import Center lifecycle transitions', () => {
  it('happy path transitions are allowed', () => {
    const path: ImportLifecycleStatus[] = [
      'DRAFT',
      'VALIDATED',
      'AWAITING_APPROVAL',
      'APPROVED',
      'QUEUED',
      'PROCESSING',
      'COMPLETED',
      'ROLLED_BACK',
    ];
    for (let i = 1; i < path.length; i++) {
      assert.doesNotThrow(() => assertTransition(path[i - 1], path[i]));
    }
  });

  it('commit before approval is refused', () => {
    assert.throws(() => assertTransition('VALIDATED', 'QUEUED'), /IMPORT_INVALID_TRANSITION/);
    assert.throws(() => assertTransition('AWAITING_APPROVAL', 'QUEUED'), /IMPORT_INVALID_TRANSITION/);
  });

  it('a validated batch can go back to draft when mapping is edited', () => {
    assert.doesNotThrow(() => assertTransition('VALIDATED', 'DRAFT'));
  });

  it('a failed batch can be retried without a new approval', () => {
    assert.doesNotThrow(() => assertTransition('FAILED', 'QUEUED'));
  });

  it('terminal states have no exits', () => {
    for (const s of ['REJECTED', 'CANCELLED', 'ROLLED_BACK'] as const) {
      assert.deepEqual(ALLOWED_TRANSITIONS[s], []);
      assert.equal(isTerminal(s), true);
    }
  });

  it('completed is not terminal: it can still be rolled back', () => {
    assert.equal(isTerminal('COMPLETED'), false);
    assert.doesNotThrow(() => assertTransition('COMPLETED', 'ROLLED_BACK'));
  });

  it('every status is present in ALLOWED_TRANSITIONS', () => {
    const all: ImportLifecycleStatus[] = [
      'DRAFT', 'VALIDATED', 'AWAITING_APPROVAL', 'APPROVED', 'QUEUED', 'PROCESSING',
      'COMPLETED', 'REJECTED', 'FAILED', 'CANCELLED', 'ROLLED_BACK',
    ];
    for (const s of all) assert.ok(s in ALLOWED_TRANSITIONS, s);
  });
});
