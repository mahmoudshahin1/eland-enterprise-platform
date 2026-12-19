/**
 * WP-T, in a browser DOM (jsdom) against the real routes and database:
 * - the Workflow button as Sales (Sales path workspace), as the Technical Office engineer (TO quotation page)
 *   and as Costing (Costing box): it opens the tracking view with where the quotation came from, the route,
 *   who has it now and every step with its times;
 * - an older version opens read-only with "You're viewing V1; V2 is the newest", and Copy to new version on it
 *   (Sales owner) makes a new newest version; the engineer sees the same banner without the copy button.
 *
 * jsdom is not a dependency of the app; the test runs when it is found (JSDOM_PATH or the e2e tools folder)
 * and DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import dotenv from 'dotenv';
import { jsdomPackageDir } from '../../testSupport/jsdomTools';
import type { RequestActor } from '../../server/auth';

dotenv.config();

const require = createRequire(import.meta.url);
// JSDOM_PATH, or jsdom under E2E_TOOLS / <repo>/.e2e-work/tools/node_modules (src/testSupport/jsdomTools.ts).
const JSDOM_DIR = jsdomPackageDir();
const hasJsdom = existsSync(path.join(JSDOM_DIR, 'package.json'));
const hasDb = Boolean(process.env.DATABASE_URL);
const skip = !hasDb ? 'DATABASE_URL not set' : !hasJsdom ? 'jsdom not found (npm i --prefix .e2e-work/tools jsdom@31.3.0, or set JSDOM_PATH)' : false;

type AnyWindow = Window & typeof globalThis & Record<string, unknown>;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Workflow button and older versions: real buttons', { skip }, () => {
  const stamp = `WFB${Date.now().toString(36)}`;
  let server: Server;
  let win: AnyWindow;
  let root: { render: (n: unknown) => void; unmount: () => void } | null = null;
  let React: typeof import('react');
  let createRoot: typeof import('react-dom/client').createRoot;
  let MemoryRouter: typeof import('react-router-dom').MemoryRouter;
  let AuthProvider: typeof import('../../context/AuthContext').AuthProvider;
  let prisma: NonNullable<ReturnType<typeof import('../../server/db').getPrisma>>;
  let disconnect: () => Promise<void>;
  const errors: string[] = [];
  const people: Record<string, RequestActor & { token: string }> = {};
  const groups: string[] = [];
  let flowId = '';
  let olderId = '';

  const doc = () => win.document;
  const byTestId = (id: string) => [...doc().querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
  const one = (id: string) => byTestId(id)[0];
  const text = () => doc().body.textContent ?? '';

  async function waitFor<T>(what: string, check: () => T | null | undefined | false, ms = 15000): Promise<T> {
    const end = Date.now() + ms;
    let last: unknown;
    while (Date.now() < end) {
      try {
        const v = check();
        if (v) return v as T;
      } catch (e) {
        last = e;
      }
      await sleep(25);
    }
    throw new Error(`Timed out waiting for ${what}${last ? `: ${String(last)}` : ''}\nPage: ${text().slice(0, 1500)}\nErrors: ${errors.join('\n')}`);
  }
  const click = (el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));

  /** Mounts a screen signed in as `who` (a real session token through the real /api/auth/me). */
  function mount(who: string, url: string, element: unknown) {
    root?.unmount();
    win.localStorage.setItem('jwt_access_token', people[who].token);
    const host = doc().getElementById('root')!;
    root = createRoot(host);
    root.render(React.createElement(MemoryRouter, { initialEntries: [url] }, React.createElement(AuthProvider, null, element as never)));
  }

  /** Presses the first Workflow button and returns the opened panel. */
  async function openWorkflow(within?: HTMLElement) {
    const button = await waitFor('the Workflow button', () => (within ? (within.querySelector('[data-testid="workflow-button"]') as HTMLElement | null) : one('workflow-button')));
    click(button);
    return waitFor('the workflow panel', () => one('workflow-panel') && byTestId('flow-tracker-step').length >= 4 && one('workflow-panel'));
  }

  function assertWorkflow(panel: HTMLElement, holderPattern: RegExp) {
    const t = panel.textContent ?? '';
    assert.match(one('workflow-origin').textContent ?? '', new RegExp(`Created by Sales · Sales ${stamp}`));
    const route = [...one('workflow-route').querySelectorAll('li')].map((li) => li.textContent?.replace('→', '').trim());
    assert.deepEqual(route, ['Sales', 'Technical Office', 'Costing'], 'the departments in order');
    assert.match(one('workflow-now').textContent ?? '', holderPattern);
    const labels = byTestId('flow-tracker-step').map((s) => s.querySelector('[data-testid="flow-tracker-step-label"]')?.textContent ?? s.textContent ?? '');
    for (const step of ['Created', 'Sent to the Technical Office', 'Taken', 'Released']) {
      assert.ok(labels.some((l) => l.includes(step)), `step ${step}: ${labels.join(' | ')}`);
    }
    assert.match(t, /Technical Office → Costing/, 'each step says where it went');
    assert.match(t, /Stayed |There .* so far/, 'each step says how long it stayed');
  }

  before(async () => {
    const { JSDOM, VirtualConsole } = require(JSDOM_DIR) as {
      JSDOM: new (html: string, options: Record<string, unknown>) => { window: unknown };
      VirtualConsole: new () => { on: (event: string, listener: (e: Error) => void) => void };
    };
    const vc = new VirtualConsole();
    vc.on('jsdomError', (e: Error) => {
      if (/Not implemented|Could not parse CSS/.test(String(e.message))) return;
      errors.push(String(e.stack || e.message));
    });
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true, virtualConsole: vc });
    win = dom.window as unknown as AnyWindow;
    const g = globalThis as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(win)) {
      if (name in g || name.startsWith('_')) continue;
      try {
        g[name] = win[name];
      } catch {
        /* read-only */
      }
    }
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'KeyboardEvent', 'MouseEvent', 'FocusEvent', 'getComputedStyle']) {
      Object.defineProperty(g, name, { value: name === 'window' ? win : win[name], configurable: true, writable: true });
    }
    g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 16);
    g.cancelAnimationFrame = (h: number) => clearTimeout(h);
    win.scrollTo = () => undefined;
    (win.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
    g.ResizeObserver = win.ResizeObserver ?? class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    win.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof win.matchMedia;

    const express = (await import('express')).default;
    const { identityAuthRouter } = await import('../../server/identityAuthRoutes');
    const { masterDataRouter } = await import('../../server/masterDataRoutes');
    const { quotationFlowRouter } = await import('../../server/quotationFlowRoutes');
    const { inquiriesRouter } = await import('../../server/commercialRoutes');
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/master', masterDataRouter);
    app.use('/api/quotation-flow', quotationFlowRouter);
    app.use('/api/inquiries', inquiriesRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const nodeFetch = globalThis.fetch.bind(globalThis);
    const relFetch = (input: RequestInfo | URL, init?: RequestInit) => nodeFetch(typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input, init);
    g.fetch = relFetch;
    win.fetch = relFetch as typeof win.fetch;

    const db = await import('../../server/db');
    prisma = db.getPrisma()!;
    disconnect = db.disconnectPrisma;
    const { ensureIdentitySeed } = await import('../../server/identityService');
    const { runQuotationFlowAction } = await import('../../server/quotationFlowService');
    const { uploadTechnicalOffer } = await import('../../server/quotationFlowTechnicalRepository');
    const { createInquiryRevision } = await import('../../server/commercialRepository');
    const { signTestToken } = await import('../../server/auth');
    await ensureIdentitySeed();

    const person = async (k: string, role: string) => {
      const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
      const user = await prisma.userAccount.create({
        data: {
          username: `${k}-${stamp}`.toLowerCase(),
          email: `${k}-${stamp}@test.local`.toLowerCase(),
          fullName: `${k} ${stamp}`,
          passwordHash: 'x',
          userType: 'internal',
          roles: { create: { roleId: roleRow.id } },
        },
      });
      const actor = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role], role } as RequestActor;
      const session = await prisma.userSession.create({
        data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
      });
      people[k] = { ...actor, token: signTestToken({ ...actor, sessionId: session.id }) };
    };
    await person('Sales', 'SALES_REPRESENTATIVE');
    await person('Engineer', 'TECHNICAL_OFFICE_ENGINEER');
    await person('Costing', 'COSTING_USER');

    const quotation = async (n: number) => {
      const number = `INQ-${stamp}-${n}`;
      groups.push(number);
      return prisma.commercialInquiry.create({
        data: {
          inquiryNumber: number,
          customerId: `C-${stamp}`,
          customerName: `Customer ${stamp}`,
          projectName: `Project ${stamp} ${n}`,
          inquiryGroupKey: number,
          incoterms: 'FOB',
          createdBy: people.Sales.name,
          commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: number },
          lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
        },
        include: { lines: true },
      });
    };
    const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

    // One quotation through Sales -> Technical Office -> Costing.
    const q = await quotation(1);
    flowId = q.id;
    await runQuotationFlowAction(q.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.Sales);
    await runQuotationFlowAction(q.id, { action: 'take' }, people.Engineer);
    await uploadTechnicalOffer(q.id, q.lines[0].id, pdf, people.Engineer);
    await runQuotationFlowAction(q.id, { action: 'release', comment: 'Done' }, people.Engineer);

    // An older version: V1 sent and taken, copied to V2, V2 sent too.
    const o = await quotation(2);
    olderId = o.id;
    await runQuotationFlowAction(o.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.Sales);
    await runQuotationFlowAction(o.id, { action: 'take' }, people.Engineer);
    const v2 = await createInquiryRevision(o.id, people.Sales);
    await runQuotationFlowAction(v2.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.Sales);

    React = await import('react');
    createRoot = (await import('react-dom/client')).createRoot;
    MemoryRouter = (await import('react-router-dom')).MemoryRouter;
    AuthProvider = (await import('../../context/AuthContext')).AuthProvider;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = false;
  });

  after(async () => {
    root?.unmount();
    await new Promise((r) => server?.close(r));
    if (prisma) {
      const where = { inquiryGroupKey: { in: groups } };
      const ids = (await prisma.commercialInquiry.findMany({ where, select: { id: true } })).map((r) => r.id);
      await prisma.auditEvent.deleteMany({ where: { entityId: { in: ids } } }).catch(() => undefined);
      await prisma.commercialInquiry.deleteMany({ where });
      const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
      await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
      await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
      await disconnect();
    }
  });

  it('Sales presses Workflow on the Sales quotation and sees every step, where it went and who has it now', async () => {
    const { SalesTechnicalPathWorkspace } = await import('./SalesTechnicalPathWorkspace');
    mount('Sales', '/internal/quotations', React.createElement(SalesTechnicalPathWorkspace, { initialInquiryId: flowId, onOpenQuotation: () => undefined }));
    const detail = await waitFor('the quotation', () => one('sales-path-detail')?.querySelector('[data-testid="workflow-button"]') && one('sales-path-detail'));
    const panel = await openWorkflow(detail);
    assertWorkflow(panel, /^Costing/);
  });

  it('the Technical Office engineer presses Workflow on the TO quotation page and sees the same steps', async () => {
    const { TechnicalOfficeQuotationPage } = await import('./TechnicalOfficeQuotationPage');
    mount('Engineer', `/internal/technical-office/quotations/${flowId}`, React.createElement(TechnicalOfficeQuotationPage, { inquiryId: flowId }));
    await waitFor('the TO page', () => one('techquote-page'));
    const panel = await openWorkflow(one('techquote-page'));
    assertWorkflow(panel, /^Costing/);
  });

  it('Costing presses Workflow in the Costing box and sees the steps; the row action opens it too', async () => {
    const { DepartmentQuotationBox } = await import('./DepartmentQuotationBox');
    mount('Costing', '/internal/costing', React.createElement(DepartmentQuotationBox, { department: 'costing', selectedId: flowId, onSelect: () => undefined }));
    const aside = await waitFor('the selected quotation', () => doc().querySelector('aside [data-testid="workflow-button"]')?.closest('aside') as HTMLElement | null);
    const panel = await openWorkflow(aside);
    assertWorkflow(panel, /^Costing/);
    click(doc().querySelector('[role="dialog"] button[aria-label="Close"]')!);
    await waitFor('the window to close', () => !one('workflow-panel'));
    // The row's own Workflow button (actions column) does not open the row, it opens the window.
    const row = await waitFor('the row', () => [...doc().querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(`INQ-${stamp}-1`)) as HTMLElement | undefined);
    click(row.querySelector('[data-testid="workflow-button"]')!);
    await waitFor('the workflow panel from the row', () => one('workflow-panel'));
  });

  it('an older version opens read-only for Sales; Copy to new version makes the newest version', async () => {
    const { SalesTechnicalPathWorkspace } = await import('./SalesTechnicalPathWorkspace');
    mount('Sales', '/internal/quotations', React.createElement(SalesTechnicalPathWorkspace, { initialInquiryId: olderId, onOpenQuotation: () => undefined }));
    const banner = await waitFor('the older-version banner', () => one('older-version-banner'));
    assert.match(banner.textContent ?? '', /You're viewing V1; V2 is the newest\./);
    assert.match(banner.textContent ?? '', /read-only/);
    const detail = one('sales-path-detail');
    const labels = [...detail.querySelectorAll('button')].map((b) => b.textContent?.trim());
    for (const write of ['Send to Technical Office', 'Save region and priority']) assert.ok(!labels.includes(write), `no ${write} on an older version: ${labels.join(' | ')}`);
    const copy = one('copy-to-new-version') as HTMLButtonElement;
    assert.equal(copy.disabled, false, one('older-version-banner').textContent ?? '');
    click(copy);
    await waitFor('the new version to open', () => /Copied to a new version/.test(text()) && !one('older-version-banner'));
    const family = await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: `INQ-${stamp}-2` }, orderBy: { createdAt: 'asc' } });
    assert.equal(family.length, 3);
    const current = family.filter((r) => r.isCurrent);
    assert.equal(current.length, 1);
    assert.equal(current[0].versionNo, 3, 'the copy is V3 and the newest');
    assert.equal(family.find((r) => r.id === olderId)?.isCurrent, false, 'V1 stays an older version');
  });

  it('the engineer sees the same banner on the TO page, without Copy to new version', async () => {
    const { TechnicalOfficeQuotationPage } = await import('./TechnicalOfficeQuotationPage');
    mount('Engineer', `/internal/technical-office/quotations/${olderId}`, React.createElement(TechnicalOfficeQuotationPage, { inquiryId: olderId }));
    const banner = await waitFor('the earlier-version banner', () => one('techquote-earlier-version'));
    assert.match(banner.textContent ?? '', /You're viewing V1; V3 is the newest\./);
    assert.ok(!one('copy-to-new-version'), 'only the Sales owner or a Sales manager copies');
    assert.ok([...banner.querySelectorAll('button')].some((b) => /Open V3/.test(b.textContent ?? '')));
  });
});
