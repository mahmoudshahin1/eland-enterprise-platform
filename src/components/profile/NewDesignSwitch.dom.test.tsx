/** R13-12 gap fix: every internal user has their own "New design" switch on My profile (on, off, follow the default). */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { NewDesignSwitch } from './NewDesignSwitch';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: {} };
let mine: boolean | null = null;
const state = () => ({ enabled: mine ?? true, mine, default: true });

function route(call: FetchCall) {
  const p = new URL(call.url, 'http://localhost').pathname;
  if (call.method === 'GET' && p === '/api/admin/platform/ui-pilot-r13') return { body: state() };
  if (call.method === 'PUT' && p === '/api/admin/platform/ui-pilot-r13/mine') {
    mine = (call.body as { mine: boolean | null }).mine;
    return { body: state() };
  }
  return undefined;
}

describe('R13-12 New design switch on My profile', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    mine = null;
  });

  it('a sales user turns the new design off, back on, and back to following the default; each press is saved', async () => {
    env = installDom(sales, route);
    ui = await mount(<NewDesignSwitch />, '/internal/profile');
    await ui.waitFor(() => ui!.text().includes('The new design is on for you now.'), 'the current state');
    assert.equal(ui.byTestId('new-design-default').getAttribute('aria-checked'), 'true');
    await ui.click(ui.byTestId('new-design-off'));
    await ui.waitFor(() => ui!.text().includes('The new design is off for you now.'), 'off');
    assert.equal(mine, false);
    assert.equal(ui.byTestId('new-design-off').getAttribute('aria-checked'), 'true');
    await ui.click(ui.byTestId('new-design-on'));
    await ui.waitFor(() => ui!.text().includes('on for you now'), 'on');
    assert.equal(mine, true);
    await ui.click(ui.byTestId('new-design-default'));
    await ui.waitFor(() => ui!.byTestId('new-design-default').getAttribute('aria-checked') === 'true', 'default');
    assert.equal(mine, null);
    const puts = env.calls.filter((c) => c.method === 'PUT');
    assert.deepEqual(puts.map((c) => (c.body as { mine: unknown }).mine), [false, true, null]);
  });
});
