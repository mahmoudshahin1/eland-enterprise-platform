import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { DesignPreviewPage } from './DesignPreviewPage';

const admin: TestUser = { id: 'ad1', fullName: 'Ada Admin', roles: ['SYSTEM_ADMINISTRATOR'], permissions: {} };

function route(call: FetchCall) {
  const p = new URL(call.url, 'http://localhost').pathname;
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
  if (p === '/api/admin/platform/ui-pilot-r13/mine') return { body: { enabled: false, mine: false, default: true } };
  return undefined;
}

describe('R13-2 (D9): the design preview page, in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  });

  it('shows the gallery and both accent options, read-only, with the signed-in user\'s own switch', async () => {
    env = installDom(admin, route);
    ui = await mount(<DesignPreviewPage />, '/internal/design-preview');
    await ui.waitFor(() => ui!.text().includes('Pilot component gallery'), 'the gallery');
    assert.match(ui.text(), /Energya \(default\)/);
    assert.match(ui.text(), /Candidate green/);
    assert.match(ui.text(), /Preview only/);
    await ui.waitFor(() => Boolean(ui!.host.querySelector('input[type="checkbox"]')), 'the switch checkbox');
    const checkbox = ui.host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    assert.equal(checkbox.checked, true, 'enabled by default (admin on, no override)');

    const pilotRoot = () => ui!.host.querySelector('[data-ui-pilot]');
    assert.equal(pilotRoot()?.getAttribute('data-ui-pilot-accent'), 'energya');
    await ui.click(ui.button('Candidate green'));
    assert.equal(pilotRoot()?.getAttribute('data-ui-pilot-accent'), 'candidate');

    await ui.click(checkbox);
    await ui.waitFor(() => (ui!.host.querySelector('input[type="checkbox"]') as HTMLInputElement)?.checked === false, 'my switch turned off');
  });
});
