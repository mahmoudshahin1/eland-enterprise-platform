/**
 * Costing page: the Costing box and the costing workspace follow the address, so the browser's Back and
 * Forward buttons move between them, and the sidebar and the page always agree on where the user is.
 * Uses the real browser history of the jsdom window (BrowserRouter), like the app.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { BrowserRouter, useLocation } from 'react-router-dom';
import { installDom, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_MANAGER'], permissions: { costingPricing: true } };

let restore: (() => void) | null = null;
let unmountPage: (() => Promise<void>) | null = null;
afterEach(async () => {
  // Unmounted here too, so a failed check does not leave the page (and its timers) running.
  await unmountPage?.();
  unmountPage = null;
  restore?.();
  restore = null;
});

async function mountCostingPage(url: string) {
  const dom = installDom(costing, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
    // Everything else answers 404 (the workspace's own data is not part of this test).
    return undefined;
  });
  // The sidebar announces a costing page with a CustomEvent: use the jsdom window's own.
  const savedCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
  Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true, writable: true });
  restore = () => {
    if (savedCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', savedCustomEvent);
    dom.restore();
  };
  window.history.replaceState(null, '', url);
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const { AuthProvider } = await import('../../context/AuthContext');
  const { Sidebar } = await import('../layout/Sidebar');
  const { CostingHub } = await import('./CostingHub');
  const router = { search: '' };
  const Probe: React.FC = () => {
    router.search = useLocation().search;
    return null;
  };
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await act(async () => new Promise((r) => setTimeout(r, 5)));
  };
  await act(async () =>
    root.render(
      <BrowserRouter>
        <AuthProvider>
          <Sidebar platformMode="internal" activeCustomerTab="dashboard" activeInternalTab="costing_pricing" isOpenMobile={false} setIsOpenMobile={() => undefined} />
          <CostingHub />
          <Probe />
        </AuthProvider>
      </BrowserRouter>
    )
  );
  await settle();
  const sideButton = (label: string) => {
    const el = host.querySelector<HTMLButtonElement>(`button[title="${label}"]`);
    if (!el) throw new Error(`No sidebar entry "${label}"`);
    return el;
  };
  const click = async (el: HTMLElement) => {
    await act(async () => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await settle();
  };
  const go = async (delta: number) => {
    await act(async () => {
      window.history.go(delta);
      await new Promise((r) => setTimeout(r, 20));
    });
    await settle();
  };
  const hubView = () => {
    const selected = host.querySelector('[role="tablist"][aria-label="Costing sections"] [aria-selected="true"]');
    return selected?.textContent?.trim();
  };
  const sideActive = (label: string) => sideButton(label).getAttribute('aria-current') === 'page';
  let mounted = true;
  const unmount = async () => {
    if (!mounted) return;
    mounted = false;
    await act(async () => root.unmount());
    host.remove();
  };
  unmountPage = unmount;
  return {
    host,
    router,
    click,
    go,
    hubView,
    sideButton,
    sideActive,
    tab: () => new URLSearchParams(window.location.search).get('tab'),
    unmount,
  };
}

describe('Costing box and workspace follow Back and Forward', { skip }, () => {
  it('box → Raw Materials → Costing box → Back shows the workspace again, Forward the box', async () => {
    const page = await mountCostingPage('/internal/costing?tab=quotation_box');
    assert.equal(page.hubView(), 'Costing box');
    assert.ok(page.sideActive('Costing box'));

    await page.click(page.sideButton('Raw Materials & Prices'));
    assert.equal(page.tab(), 'raw_materials');
    assert.equal(page.hubView(), 'Costing workspace');
    assert.ok(page.sideActive('Raw Materials & Prices'));

    await page.click(page.sideButton('Costing box'));
    assert.equal(page.tab(), 'quotation_box');
    assert.equal(page.hubView(), 'Costing box');

    await page.go(-1);
    assert.equal(page.tab(), 'raw_materials');
    assert.equal(page.router.search, '?tab=raw_materials', 'the router sees the same address');
    assert.equal(page.hubView(), 'Costing workspace', 'Back leaves the box');
    assert.ok(page.sideActive('Raw Materials & Prices'));
    assert.ok(!page.sideActive('Costing box'));

    await page.go(1);
    assert.equal(page.tab(), 'quotation_box');
    assert.equal(page.hubView(), 'Costing box', 'Forward returns to the box');
    assert.ok(page.sideActive('Costing box'));
    await page.unmount();
  });

  it('leaving the box from the sidebar drops its selected quotation from the address the router sees', async () => {
    const page = await mountCostingPage('/internal/costing?tab=quotation_box&inquiry=inq-7');
    await page.click(page.sideButton('Raw Materials & Prices'));
    assert.equal(window.location.search, '?tab=raw_materials');
    assert.equal(page.router.search, '?tab=raw_materials');
    assert.equal(page.hubView(), 'Costing workspace');
    await page.unmount();
  });

  it('pressing Costing box while in the box adds no history entry', async () => {
    const page = await mountCostingPage('/internal/costing?tab=quotation_box&inquiry=inq-7');
    const before = window.history.length;
    await page.click(page.sideButton('Costing box'));
    assert.equal(window.history.length, before);
    assert.equal(window.location.search, '?tab=quotation_box', 'back to the list');
    assert.equal(page.hubView(), 'Costing box');
    await page.unmount();
  });
});
