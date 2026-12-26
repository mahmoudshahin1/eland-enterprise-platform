import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { validateCuttingLength } from './drumPlanService';

describe('drumPlanService', () => {
  it('validates cutting length within line length', () => {
    assert.equal(validateCuttingLength(1000, 500).valid, true);
    assert.equal(validateCuttingLength(1000, 1200).valid, false);
  });
});
