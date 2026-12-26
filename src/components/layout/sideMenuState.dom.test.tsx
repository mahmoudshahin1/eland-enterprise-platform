/** The side menu opens and closes, stays as that user left it, and still names every entry when it is closed. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { installDom, skip, type TestUser } from '../dashboard/domTestHarness';

const seller = (id: string): TestUser => ({ id, fullName: 'Sam Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesOrders: true } }) as TestUser;

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

async function mountMenu(user: TestUser, saved: Record<string, string> = {}) {
  const dom = installDom(user, () => undefined);
  restore = dom.restore;
  for (const [key, value] of Object.entries(saved)) window.localStorage.setItem(key, value);
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { AuthProvider } = await import('../../context/AuthContext');
  const { Sidebar } = await import('./Sidebar');
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <MemoryRouter initialEntries={['/internal']}>
        <AuthProvider>
          <Sidebar platformMode="internal" activeCustomerTab="dashboard" activeInternalTab="overview" isOpenMobile={false} setIsOpenMobile={() => undefined} />
        </AuthProvider>
      </MemoryRouter>
    )
  );
  await act(async () => new Promise((r) => setTimeout(r, 10)));
  const menu = () => host.querySelector('aside')!;
  const toggle = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('.eq-side-toggle')!.click());
  };
  return { host, menu, toggle, unmount: () => act(async () => root.unmount()) };
}

describe('side menu', { skip }, () => {
  it('closes to icons, keeps the name of every entry as its title, and saves the choice for that user', async () => {
    const page = await mountMenu(seller('u1'));
    assert.equal(page.menu().dataset.closed, undefined, 'open at first');
    assert.ok(page.host.querySelector('.eq-side-text'), 'names beside the icons');
    await page.toggle();
    assert.equal(page.menu().dataset.closed, 'true');
    assert.equal(page.host.querySelectorAll('.eq-side-text').length, 0, 'icons only');
    for (const entry of page.host.querySelectorAll('[data-nav-key]')) assert.ok(entry.getAttribute('title'), entry.outerHTML);
    assert.equal(window.localStorage.getItem('energya.sidebar.collapsed.internal.u1'), '1');
    await page.unmount();
  });

  it('opens as this user left it, not as another user on the same device did', async () => {
    const page = await mountMenu(seller('u2'), { 'energya.sidebar.collapsed.internal.u1': '1', 'energya.sidebar.collapsed.internal.u2': '0' });
    assert.equal(page.menu().dataset.closed, undefined);
    await page.unmount();
  });
});
