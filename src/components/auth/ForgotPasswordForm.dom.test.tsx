/** In a real DOM (jsdom): a forgotten password, from the address to the new password. */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type TestUser } from '../dashboard/domTestHarness';
import { ForgotPasswordForm } from './ForgotPasswordForm';

const user: TestUser = { id: 'x', fullName: 'Mona', roles: [], permissions: {} };

describe('Forgot password', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const open = async (mailReady: boolean) => {
    dom = installDom(user, (call) => {
      if (call.url === '/api/auth/forgot-password') return { body: { success: true, mailReady, message: mailReady ? 'A code is on its way.' : 'Ask your administrator for a code.' } };
      if (call.url === '/api/auth/reset-password') return { body: { success: true } };
      return undefined;
    });
    ui = await mount(<ForgotPasswordForm onSwitchToLogin={() => undefined} />, '/login');
    return ui;
  };
  const type = async (el: Element, value: string) => {
    const { act } = await import('react');
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
  };
  const sent = (url: string) => dom!.calls.filter((c) => c.url === url).map((c) => c.body);

  it('asks for the code of the mail, then for the new password', async () => {
    const page = await open(true);
    await type(page.host.querySelector('input[type="email"]')!, 'mona@company.com');
    await page.click(page.button('Send me a code'));
    assert.deepEqual(sent('/api/auth/forgot-password'), [{ email: 'mona@company.com' }]);
    await type(page.host.querySelector('#reset-code')!, 'ABCD-EFGH-JKMN-PQRS');
    const [first, second] = [...page.host.querySelectorAll('input[type="password"]')];
    await type(first, 'short');
    await type(second, 'short');
    await page.click(page.button('Save the new password'));
    assert.match(page.host.textContent ?? '', /at least 8 characters/);
    assert.deepEqual(sent('/api/auth/reset-password'), []);
    await type(first, 'a longer one');
    await type(second, 'a longer one');
    await page.click(page.button('Save the new password'));
    assert.deepEqual(sent('/api/auth/reset-password'), [{ token: 'ABCD-EFGH-JKMN-PQRS', newPassword: 'a longer one' }]);
  });

  it('without a mail service it says whom to ask, and a code of the administrator can still be typed', async () => {
    const page = await open(false);
    await type(page.host.querySelector('input[type="email"]')!, 'mona@company.com');
    await page.click(page.button('Send me a code'));
    assert.match(page.host.textContent ?? '', /Ask your administrator/);
    assert.equal(page.host.querySelector('#reset-code'), null);
    await page.click(page.button('I already have a code'));
    assert.ok(page.host.querySelector('#reset-code'));
  });
});
