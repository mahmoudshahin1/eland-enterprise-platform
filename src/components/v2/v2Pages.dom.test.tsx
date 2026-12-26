/** The V2 pages stand in the shared page frame, keep their ways through, and ask the server as the signed-in person. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import React from 'react';
import { installDom, mount, skip, type FetchRoute, type TestUser } from '../dashboard/domTestHarness';

// The header brings the customer tour, whose package imports a style sheet: node has no use for it.
registerHooks({ load: (url, context, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, context)) });

const admin: TestUser = { id: 'a1', fullName: 'Ada Admin', roles: ['SYSTEM_ADMINISTRATOR'], permissions: { userManagement: true, masterData: true, salesQuotations: true } };

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const ROUTES: Record<string, unknown> = {
  '/api/admin/security': { summary: { activeUsers: 24, lockedUsers: 1, inactiveUsers: 3, roleCount: 15 } },
  '/api/notifications': { notifications: [{ id: 'n1', title: 'A request waits', message: '', timestamp: '2026-01-01T00:00:00Z', read: false }] },
  '/api/v2/metadata/fields?entity=INQUIRY': {
    fields: [
      { entityCode: 'INQUIRY', fieldCode: 'projectName', label: 'Project Name', dataType: 'string', required: false, readOnly: false, visible: true, customerVisible: true, displayOrder: 5, source: 'CODE_MANIFEST' },
      { entityCode: 'INQUIRY', fieldCode: 'status', label: 'Status', dataType: 'string', required: false, readOnly: false, visible: false, customerVisible: true, displayOrder: 7, source: 'CODE_MANIFEST' },
    ],
  },
};

async function openV2(path: string, route: FetchRoute = () => undefined) {
  const dom = installDom(admin, (call) => {
    const known = ROUTES[call.url];
    return route(call) ?? (known ? { body: known } : undefined);
  });
  restore = dom.restore;
  /** The sign-in token each address was asked with. */
  const tokens = new Map<string, string | undefined>();
  const answer = globalThis.fetch;
  globalThis.fetch = ((input: string, init?: { headers?: Record<string, string> }) => {
    tokens.set(String(input).split('?')[0], init?.headers?.Authorization);
    return answer(input, init as RequestInit);
  }) as typeof fetch;
  const { V2Shell } = await import('./V2Shell');
  const { useAuth } = await import('../../context/AuthContext');
  // As in App.tsx: the pages open once the session is there.
  const SignedIn = () => (useAuth().currentUser ? <V2Shell /> : null);
  const page = await mount(<SignedIn />, path);
  const { act } = await import('react');
  /** Types into a field the way a keyboard does (React watches the field's own value setter). */
  const write = async (field: HTMLInputElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  return { ...page, write, calls: dom.calls, tokens, text: () => document.querySelector('main')!.textContent || '' };
}

describe('V2 pages', { skip }, () => {
  it('the home shows every module as a card in the shared frame, and the search narrows them', async () => {
    const page = await openV2('/v2');
    assert.ok(document.querySelector('header.eq-top'), 'the header strip');
    assert.ok(document.querySelector('aside[aria-label="Main menu"]'), 'the side menu');
    assert.ok(document.querySelector('[data-testid="notification-bell"]')?.getAttribute('aria-label')?.includes('1 unread'), 'the bell holds this person\'s notifications');
    assert.ok(document.querySelector('main a[href="/v2/modules/costing"]'));
    assert.match(page.text(), /Catalog only \(not navigable\)/);
    await page.write(document.querySelector<HTMLInputElement>('#v2-module-search')!, 'costing');
    assert.ok(document.querySelector('main a[href="/v2/modules/costing"]'));
    assert.ok(!document.querySelector('main a[href="/v2/modules/admin"]'));
    await page.write(document.querySelector<HTMLInputElement>('#v2-module-search')!, 'zzz');
    assert.match(page.text(), /No modules match your search\./);
    await page.unmount();
  });

  it('Administration: Users and Roles show their own figures', async () => {
    const page = await openV2('/v2/modules/admin');
    const figure = (label: string) => [...document.querySelectorAll('main h3')].find((h) => h.textContent === label)?.closest('.eq-panel')?.querySelector('.eq-stat-value')?.textContent;
    assert.equal(figure('Users'), '24');
    assert.equal(figure('Roles'), '15');
    assert.match(page.text(), /1 locked, 3 inactive/);
    await page.unmount();
  });

  it('a surface marks its tab and keeps the way to every other module', async () => {
    const page = await openV2('/v2/modules/ENGINEERING/master/cables');
    const here = [...document.querySelectorAll('main .eq-tabs [aria-current="page"]')].map((a) => a.textContent);
    assert.deepEqual(here, ['Master Data', 'Cables']);
    assert.ok(document.querySelector('main a[href="/v2/modules/pricing"]'));
    assert.ok(document.querySelector('main a[href="/internal/master-data"]'));
    await page.unmount();
  });

  it('Customer Management: Export Excel is asked with the sign-in', async () => {
    const page = await openV2('/v2/modules/customer/master/customers', (call) => {
      if (call.url.startsWith('/api/admin/customers/export')) return { status: 403, body: { error: 'stop here' } };
      if (call.url.startsWith('/api/admin/customers')) return { body: { customers: [], total: 0 } };
      return undefined;
    });
    await page.click(page.button(/Export Excel/));
    assert.equal(page.tokens.get('/api/admin/customers/export'), 'Bearer tok');
    await page.unmount();
  });

  it('Setup: a field opens from its key and is saved with its own values', async () => {
    const page = await openV2('/v2/modules/platform/setup', (call) => (call.method === 'POST' && call.url === '/api/admin/platform/fields' ? { body: { ok: true } } : undefined));
    await page.click(page.button('projectName'));
    assert.match(page.text(), /Edit INQUIRY\.projectName/);
    const label = [...document.querySelectorAll<HTMLLabelElement>('main form label')].find((l) => l.textContent?.startsWith('Label'))!;
    await page.write(document.getElementById(label.htmlFor) as HTMLInputElement, 'Project or site');
    const { act } = await import('react');
    await act(async () => void document.querySelector('main form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const saved = page.calls.find((call) => call.method === 'POST' && call.url === '/api/admin/platform/fields')?.body as Record<string, unknown>;
    assert.equal(saved.fieldCode, 'projectName');
    assert.equal(saved.label, 'Project or site');
    assert.equal(saved.displayOrder, 5);
    await page.unmount();
  });

  it('Effective Access: shows each check with its answer, and an error in words', async () => {
    const reasons = [
      { layer: 'auth', outcome: 'pass', message: 'Authenticated.' },
      { layer: 'permission', outcome: 'fail', message: 'Missing permission COMMERCIAL:INQUIRY:VIEW.' },
    ];
    const page = await openV2('/v2/security', (call) => {
      if (!call.url.startsWith('/api/v2/security/effective-access/explain')) return undefined;
      if (call.url.includes('userId=nobody')) return { status: 404, body: { error: 'User not found.' } };
      return { body: { result: { allowed: false, code: 'DENY_PERMISSION', permissionCode: 'COMMERCIAL:INQUIRY:VIEW', reasons }, profile: { roles: ['PLANNER'], groups: [], chain: { dataScope: 'all', roles: ['PLANNER'] } } } };
    });
    const userId = document.querySelector<HTMLInputElement>('#access-user')!;
    assert.ok(page.button('Explain access').disabled, 'nothing to explain without a user');
    await page.write(userId, 'u9');
    await page.click(page.button('Explain access'));
    assert.match(page.text(), /Decision: DENY_PERMISSION \(DENIED\)/);
    assert.match(page.text(), /\[auth\] PASS/);
    assert.match(page.text(), /\[permission\] FAILMissing permission/);
    assert.match(page.text(), /Data scopeall/);
    await page.write(userId, 'nobody');
    await page.click(page.button('Explain access'));
    assert.match(page.text(), /User not found\./);
    assert.doesNotMatch(page.text(), /Decision/);
    await page.unmount();
  });
});
