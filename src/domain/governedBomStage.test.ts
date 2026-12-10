import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGovernedProcessStage } from './customCableBom';

describe('normalizeGovernedProcessStage', () => {
  it('treats nullish and blank input as the legacy empty stage', () => {
    for (const raw of [undefined, null, '', '   ']) {
      assert.deepEqual(normalizeGovernedProcessStage(raw), { ok: true, stage: '' });
    }
  });

  it('normalizes case and padding', () => {
    assert.deepEqual(normalizeGovernedProcessStage(' sheath '), { ok: true, stage: 'SHEATH' });
    assert.deepEqual(normalizeGovernedProcessStage('ARMOUR'), { ok: true, stage: 'ARMOUR' });
  });

  it('rejects unknown stages', () => {
    const result = normalizeGovernedProcessStage('FOO');
    assert.equal(result.ok, false);
  });
});
