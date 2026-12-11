import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ADMIN_SETTING_DEFINITIONS } from './settingsRegistry';

describe('workflow engine rollout settings', () => {
  it('keeps STANDARD compatible and other flow engines opt-in', () => {
    assert.equal(ADMIN_SETTING_DEFINITIONS['workflow.engine.standard'].defaultValue, true);
    assert.equal(ADMIN_SETTING_DEFINITIONS['workflow.engine.vip'].defaultValue, false);
    assert.equal(ADMIN_SETTING_DEFINITIONS['workflow.engine.customCable'].defaultValue, false);
    assert.equal(ADMIN_SETTING_DEFINITIONS['workflow.engine.orderRelease'].defaultValue, false);
  });
});
