import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveUiPilotR13Enabled } from './uiPilot';

describe('uiPilot: R13-2 (D9) the admin switch is a kill switch; otherwise each user decides for themselves', () => {
  it('the admin default is on and the user set no override: on (the R13-2 default)', () => {
    assert.equal(resolveUiPilotR13Enabled(true, null), true);
    assert.equal(resolveUiPilotR13Enabled(true, undefined), true);
  });

  it('the admin default is on: the user can still turn it off for themselves', () => {
    assert.equal(resolveUiPilotR13Enabled(true, false), false);
  });

  it('the admin default is on: a user who explicitly turned it back on also reads on', () => {
    assert.equal(resolveUiPilotR13Enabled(true, true), true);
  });

  it('the admin turned it off for everyone: off regardless of any per-user override', () => {
    assert.equal(resolveUiPilotR13Enabled(false, null), false);
    assert.equal(resolveUiPilotR13Enabled(false, false), false);
    assert.equal(resolveUiPilotR13Enabled(false, true), false, 'the kill switch wins over a user who turned it on for themselves');
  });
});
