/**
 * WP-T, in a browser DOM (jsdom) against the real routes and database:
 * - the Workflow button as the Technical Office engineer (TO quotation page) and as Costing (Costing box): it opens
 *   the tracking view with where the quotation came from, the route, who has it now and every step with its times;
 * - Sales (R2): the one Sales quotation page shows the same facts on its Replies & progress section (the
 *   header's where-now, the results, and the progress tracker: Created by Sales, each move between departments,
 *   every step with its times). The page has no Workflow button of its own since R2 (98527b4);
 * - an older version opens read-only with "You're viewing V1; V2 is the newest" on the Sales page, and Copy to new
 *   version (the page header's step, Sales owner) makes a new newest version; the engineer sees the same banner
 *   without the copy button.
 *
 * jsdom is not a dependency of the app; the test runs when it is found (JSDOM_PATH or the e2e tools folder)
 * and DATABASE_URL is set.
 */
import assert from 'node:assert/strict';
import { REQUEST_FILE } from '../../server/requestFileTestFixture';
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
  /** Set by the copy test: the copy notice seen on the V3 page, or why it was not. */
  let copyNotice: Promise<string | Error> | null = null;

  const doc = () => win.document;
  const byTestId = (id: string) => [...doc().querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
  const one = (id: string) => byTestId(id)[0];
  const text = () => doc().body.textContent ?? '';
  /** The Sales page's "Quotation INQ-… · V1" line, under the customer's name. */
  const numberLine = () =>
    [...(one('sales-quotation-header')?.querySelectorAll('span') ?? [])].map((e) => e.textContent?.trim() ?? '').find((t) => /^Quotation \S+ · V\d+$/.test(t)) ?? '';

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

  /**
   * The same facts on the Sales quotation page (R2), read from its header and its Replies & progress section:
   * where it came from (the first step, Created by Sales, with who), the departments in order (each move between
   * departments), who has it now (where now and the Costing result) and every step with where it went and how long.
   */
  function assertSalesPageWorkflow(section: HTMLElement, holderPattern: RegExp) {
    const t = section.textContent ?? '';
    const steps = [...section.querySelectorAll('[data-testid="flow-tracker-step"]')] as HTMLElement[];
    const first = steps[0];
    assert.match(first?.textContent ?? '', /^Created/, 'the first step is Created');
    assert.match(first?.textContent ?? '', new RegExp(`Sales.*Sales ${stamp}`), 'created by Sales, with who');
    const tos = steps
      .map((li) => li.querySelector('[data-testid="flow-tracker-step-move"] > span > span')?.textContent?.trim())
      .filter((d): d is string => Boolean(d));
    const route = ['Sales', ...tos].filter((d, i, all) => i === 0 || all[i - 1] !== d);
    assert.deepEqual(route, ['Sales', 'Technical Office', 'Costing'], 'the departments in order');
    assert.match(one('sales-quotation-where-now').textContent ?? '', holderPattern);
    assert.equal(one('sales-result-costing').getAttribute('data-state'), 'at_costing', one('sales-result-costing').textContent ?? '');
    assert.equal(one('sales-result-technical-office').getAttribute('data-state'), 'released', one('sales-result-technical-office').textContent ?? '');
    assert.match(one('sales-result-technical-office').textContent ?? '', new RegExp(`Released by Engineer ${stamp}`));
    const labels = steps.map((li) => li.textContent ?? '');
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
          attachments: { create: [REQUEST_FILE] },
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

  it('Sales opens the Sales quotation and sees every step, where it went and who has it now (Replies & progress)', async () => {
    const { SalesQuotations } = await import('../internal/SalesQuotations');
    mount('Sales', `/internal/quotations?inquiry=${flowId}`, React.createElement(SalesQuotations));
    // At Costing the page opens on Replies & progress, with the tracker of every step.
    const section = await waitFor(
      'the Replies & progress section',
      () => one('sales-technical-section') && one('sales-technical-section').querySelectorAll('[data-testid="flow-tracker-step"]').length >= 4 && one('sales-technical-section')
    );
    assert.equal(one('sales-quotation-header').querySelector('h1')?.textContent, `Customer ${stamp}`, 'headed by the customer');
    assert.match(numberLine(), new RegExp(`^Quotation INQ-${stamp}-1 · V1$`));
    assertSalesPageWorkflow(section, /^Costing/);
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
    // The selected quotation is a page of its own in the Costing box; Workflow is in its "More" menu.
    const more = await waitFor('the selected quotation', () => text().includes(`Quotation INQ-${stamp}-1 · V1`) && one('costing-more'));
    click(more.matches('button') ? more : more.querySelector('button')!);
    const item = await waitFor('Workflow in the More menu', () => doc().querySelector('[role="menuitem"][data-testid="workflow-button"]'));
    click(item);
    const panel = await waitFor('the workflow panel', () => one('workflow-panel') && byTestId('flow-tracker-step').length >= 4 && one('workflow-panel'));
    assertWorkflow(panel, /^Costing/);
    click(doc().querySelector('[role="dialog"] button[aria-label="Close"]')!);
    await waitFor('the window to close', () => !one('workflow-panel'));
    // The row's own Workflow button (actions column) does not open the row, it opens the window.
    const row = await waitFor('the row', () => [...doc().querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(`INQ-${stamp}-1`)) as HTMLElement | undefined);
    click(row.querySelector('[data-testid="workflow-button"]')!);
    await waitFor('the workflow panel from the row', () => one('workflow-panel'));
  });

  it('an older version opens read-only for Sales; Copy to new version makes the newest version', async () => {
    const { SalesQuotations } = await import('../internal/SalesQuotations');
    mount('Sales', `/internal/quotations?inquiry=${olderId}`, React.createElement(SalesQuotations));
    const banner = await waitFor('the older-version banner', () => {
      const b = one('inquiry-version-banner');
      return b && /You're viewing V1/.test(b.textContent ?? '') ? b : null;
    });
    assert.match(banner.textContent ?? '', /You're viewing V1; V2 is the newest\./);
    assert.match(banner.textContent ?? '', /read-only/);
    assert.match(one('sales-quotation-header').textContent ?? '', /Older version · read-only/);
    const page = one('sales-quotation-page');
    const labels = [...page.querySelectorAll('button')].map((b) => b.textContent?.trim());
    for (const write of ['Send to Technical Office', 'Save region and priority']) assert.ok(!labels.includes(write), `no ${write} on an older version: ${labels.join(' | ')}`);
    // Copy to new version is the page header's one step on an older version (offered once, not in the banner too).
    const copy = await waitFor('Copy to new version', () => {
      const b = one('sales-next-step') as HTMLButtonElement | undefined;
      return b && b.textContent?.trim() === 'Copy to new version' ? b : null;
    });
    assert.equal(copy.disabled, false, copy.title);
    assert.ok(!banner.querySelector('[data-testid="inquiry-version-banner-copy"]'), 'Copy is offered once, in the header');
    click(copy);
    const dialog = await waitFor('the copy dialog', () => one('copy-version-dialog'));
    const confirm = [...dialog.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Copy to new version') as HTMLButtonElement;
    assert.equal(confirm.disabled, false, 'a reason is optional for staff');
    // The notice that confirms the copy is checked on its own below. Watching starts now because a
    // success notice closes by itself after a short moment: it must show on the V3 page, with V3 open.
    copyNotice = waitFor('the copy notice on the V3 page', () => {
      const onV3 = /^Quotation INQ-\S+ · V3$/.test(numberLine());
      // Anywhere on the page: a notice dialog, or the page's own status line (role="status"/"alert").
      const notice = text().match(/V3 created\. It is with you as a draft\./)?.[0];
      return onV3 && notice ? notice : null;
    }).catch((e: Error) => e);
    click(confirm);
    await waitFor('the new version to open', () => /^Quotation INQ-\S+ · V3$/.test(numberLine()) && !one('copy-version-dialog'));
    assert.ok(!/You're viewing/.test(one('inquiry-version-banner')?.textContent ?? ''), 'the newest version is not an older one');
    const family = await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: `INQ-${stamp}-2` }, orderBy: { createdAt: 'asc' } });
    assert.equal(family.length, 3);
    const current = family.filter((r) => r.isCurrent);
    assert.equal(current.length, 1);
    assert.equal(current[0].versionNo, 3, 'the copy is V3 and the newest');
    assert.equal(family.find((r) => r.id === olderId)?.isCurrent, false, 'V1 stays an older version');
  });

  // The page is mounted again for the new version: the notice has to survive that.
  it('a notice on the page confirms the copy (V3 created. It is with you as a draft.)', async () => {
    assert.ok(copyNotice, 'the copy above ran');
    const seen = await copyNotice;
    assert.ok(typeof seen === 'string', seen instanceof Error ? seen.message.split('\n')[0] : 'no notice');
    assert.match(seen as string, /V3 created\. It is with you as a draft\./);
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
