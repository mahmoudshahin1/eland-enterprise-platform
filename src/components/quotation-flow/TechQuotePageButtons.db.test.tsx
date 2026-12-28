/**
 * The Technical Office quotation page in a browser DOM (jsdom), pressing its real buttons against the real
 * routes and database: the header, the Cutting & Drums popup with automatic drums, the drums under the
 * cable, the + / − tolerance, moving a cable (keyboard and drag) and reloading, and the container study.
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

dotenv.config();

const require = createRequire(import.meta.url);
// JSDOM_PATH, or jsdom under E2E_TOOLS / <repo>/.e2e-work/tools/node_modules (src/testSupport/jsdomTools.ts).
const JSDOM_DIR = jsdomPackageDir();
const hasJsdom = existsSync(path.join(JSDOM_DIR, 'package.json'));
const hasDb = Boolean(process.env.DATABASE_URL);
const skip = !hasDb ? 'DATABASE_URL not set' : !hasJsdom ? 'jsdom not found (npm i --prefix .e2e-work/tools jsdom@31.3.0, or set JSDOM_PATH)' : false;

type AnyWindow = Window & typeof globalThis & Record<string, unknown>;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Technical Office quotation page: real buttons', { skip }, () => {
  const stamp = `TPB${Date.now().toString(36)}`;
  const material = `TPBM-${stamp}`;
  let server: Server;
  let base = '';
  let win: AnyWindow;
  let inquiryId = '';
  let lineIds: string[] = [];
  let token = '';
  let root: { render: (n: unknown) => void; unmount: () => void } | null = null;
  // Loaded after the DOM globals are in place.
  let React: typeof import('react');
  let createRoot: typeof import('react-dom/client').createRoot;
  let MemoryRouter: typeof import('react-router-dom').MemoryRouter;
  let AuthProvider: typeof import('../../context/AuthContext').AuthProvider;
  let Page: typeof import('./TechnicalOfficeQuotationPage').TechnicalOfficeQuotationPage;
  let prisma: NonNullable<ReturnType<typeof import('../../server/db').getPrisma>>;
  let disconnect: () => Promise<void>;
  const errors: string[] = [];
  /** Automatic drum choices the page asked the server for (counted when the answer is back). */
  let optimizeCalls = 0;
  /** The + tolerance each automatic drum choice asked the server optimizer to hold. */
  const optimizeTolerances: number[] = [];
  /** Quiet reloads of the technical view, and a gate that holds the cable-order save while it is set. */
  let technicalGets = 0;
  let reorderGate: Promise<void> | null = null;
  /** Every request the page sent (method and path), to check which endpoint a button used. */
  const sent: Array<{ method: string; url: string }> = [];

  const doc = () => win.document;
  const byTestId = (id: string) => [...doc().querySelectorAll(`[data-testid="${id}"]`)] as HTMLElement[];
  const one = (id: string) => byTestId(id)[0];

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
    throw new Error(`Timed out waiting for ${what}${last ? `: ${String(last)}` : ''}\nErrors: ${errors.join('\n')}`);
  }

  const click = (el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const key = (el: Element, k: string) => el.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  const typeInto = (input: HTMLInputElement, value: string) => {
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  // A real blur: an event alone leaves the box focused, so it blurs, and saves, a second time.
  const leave = (el: Element) => (el as HTMLElement).blur();
  const drag = (type: string, el: Element) => el.dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const rowIds = () => byTestId('techquote-cable-row').map((r) => r.getAttribute('data-line-id'));

  function mount() {
    root?.unmount();
    const host = doc().getElementById('root')!;
    root = createRoot(host);
    root.render(
      React.createElement(MemoryRouter, { initialEntries: [`/internal/technical-office/quotations/${inquiryId}`] }, React.createElement(AuthProvider, null, React.createElement(Page, { inquiryId })))
    );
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
    win.requestAnimationFrame = g.requestAnimationFrame as typeof win.requestAnimationFrame;
    win.scrollTo = () => undefined;
    (win.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => undefined;
    g.ResizeObserver = win.ResizeObserver ?? class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    win.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as unknown as typeof win.matchMedia;

    // The real routes, in this process, on a free port; the page's relative /api calls go there.
    const express = (await import('express')).default;
    const { identityAuthRouter } = await import('../../server/identityAuthRoutes');
    const { masterDataRouter } = await import('../../server/masterDataRoutes');
    const { quotationFlowRouter } = await import('../../server/quotationFlowRoutes');
    const { customCableRouter } = await import('../../server/customCableRequestRoutes');
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/auth', identityAuthRouter);
    app.use('/api/master', masterDataRouter);
    app.use('/api/quotation-flow', quotationFlowRouter);
    // The cable library (colour, specs, Rematch) the cable grid uses.
    app.use('/api/custom-cable-requests', customCableRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const nodeFetch = globalThis.fetch.bind(globalThis);
    const relFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const optimize = typeof input === 'string' && input.includes('/drums/optimize');
      if (typeof input === 'string') sent.push({ method: init?.method || 'GET', url: input });
      if (optimize && typeof init?.body === 'string') optimizeTolerances.push(Number(JSON.parse(init.body).cableTolerancePercent));
      if (typeof input === 'string' && input.endsWith('/technical') && (!init?.method || init.method === 'GET')) technicalGets += 1;
      if (typeof input === 'string' && input.endsWith('/technical/lines/reorder') && reorderGate) await reorderGate;
      try {
        return await nodeFetch(typeof input === 'string' && input.startsWith('/') ? `${base}${input}` : input, init);
      } finally {
        if (optimize) optimizeCalls += 1;
      }
    };
    g.fetch = relFetch;
    win.fetch = relFetch as typeof win.fetch;

    const db = await import('../../server/db');
    prisma = db.getPrisma()!;
    disconnect = db.disconnectPrisma;
    const { ensureIdentitySeed } = await import('../../server/identityService');
    const { runQuotationFlowAction } = await import('../../server/quotationFlowService');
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
      return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role], role };
    };
    const sales = await person('Sales', 'SALES_REPRESENTATIVE');
    const engineer = await person('Engineer', 'TECHNICAL_OFFICE_ENGINEER');
    const session = await prisma.userSession.create({
      data: { userId: engineer.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) },
    });
    token = signTestToken({ ...engineer, sessionId: session.id });

    await prisma.cableMaster.create({
      data: { materialNumber: material, itemCode: `TPBI-${stamp}`, customerCode: `TPBC-${stamp}`, description: `Page cable ${stamp}`, diameter: 28, weight: 1600 },
    });
    const number = `INQ-${stamp}`;
    const row = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        contactPerson: 'Buyer Person',
        customerReference: `REF-${stamp}`,
        projectName: `Project ${stamp}`,
        requestedDeliveryDate: new Date(Date.now() + 20 * 86_400_000),
        inquiryGroupKey: number,
        createdBy: sales.name,
        commercialMetadata: {},
        lines: {
          create: [
            { lineNumber: 1, materialNumber: material, cableDescription: 'First cable', requestedLengthMeters: 1200 },
            { lineNumber: 2, materialNumber: material, cableDescription: 'Second cable', requestedLengthMeters: 800 },
          ],
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    inquiryId = row.id;
    lineIds = row.lines.map((l) => l.id);
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'URGENT' }, sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, engineer);

    win.localStorage.setItem('jwt_access_token', token);
    React = await import('react');
    createRoot = (await import('react-dom/client')).createRoot;
    MemoryRouter = (await import('react-router-dom')).MemoryRouter;
    AuthProvider = (await import('../../context/AuthContext')).AuthProvider;
    Page = (await import('./TechnicalOfficeQuotationPage')).TechnicalOfficeQuotationPage;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = false;
    mount();
  });

  after(async () => {
    root?.unmount();
    await new Promise((r) => server?.close(r));
    if (prisma) {
      await prisma.auditEvent.deleteMany({ where: { entityId: inquiryId } }).catch(() => undefined);
      await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: `INQ-${stamp}` } });
      await prisma.cableMaster.deleteMany({ where: { materialNumber: material } }).catch(() => undefined);
      const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
      await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
      await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
      await disconnect();
    }
  });

  it('shows the Sales header: who sent it, customer, destination, needed by, priority, reference, project, version', async () => {
    const facts = await waitFor('the header', () => one('techquote-key-facts'));
    const text = facts.textContent ?? '';
    for (const part of [`Sales ${stamp}`, `Customer ${stamp}`, 'Contact: Buyer Person', 'Export Europe', 'working days left', 'Urgent', `REF-${stamp}`, `Project ${stamp}`, 'V1', `Engineer ${stamp}`]) {
      assert.ok(text.includes(part), `header shows ${part}: ${text}`);
    }
  });

  const rowOf = (n: number) => byTestId('techquote-cutting-row').find((r) => r.getAttribute('data-line-id') === lineIds[n])!;
  const inRow = (n: number, testId: string) => rowOf(n)?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null;
  const scheduledText = (n: number) => inRow(n, 'drum-schedule-summary-strip')?.textContent ?? '';

  it('opens the cable\'s cutting window from its button, chooses the drums automatically, saves, and shows them under the cable', async () => {
    await waitFor('the grid', () => byTestId('techquote-cable-row').length === 2);
    // Cutting and drums are a window, opened by the cable's button.
    assert.equal(byTestId('techquote-cutting-row').length, 0);
    click(byTestId('techquote-open-cutting')[0]);
    await waitFor('the first cutting row', () => byTestId('techquote-cutting-row').length === 1);
    assert.equal(byTestId('techquote-cutting-row')[0].getAttribute('data-line-id'), lineIds[0]);
    assert.equal(byTestId('techquote-cutting-dialog').length, 0, 'the popup is gone');
    assert.match(rowOf(0).textContent ?? '', /Cutting Length and Drum Selection/);
    assert.match(inRow(0, 'techquote-cutting-help')?.textContent ?? '', /hold each length plus the line's \+ tolerance \(\+1 %\)/);
    // The drums are chosen as the row opens (no drums saved yet) with the Eland drum engine.
    await waitFor('automatic drums', () => /Scheduled Length\s*1,?200 m/.test(scheduledText(0)));
    // The automatic choice holds the line's + tolerance (1 % when nobody set it), so Costing done can accept it.
    assert.ok(optimizeTolerances.length > 0 && optimizeTolerances.every((t) => t === 1), `tolerances sent: ${optimizeTolerances.join(', ')}`);
    // The proposal made as the row opens is not an edit the engineer would lose.
    assert.equal(byTestId('techquote-cutting-unsaved').length, 0, 'the automatic proposal is not an unsaved change');
    click(inRow(0, 'techquote-save-cutting')!);
    await waitFor('the window to close after Done', () => byTestId('techquote-cutting-row').length === 0);
    const summary = await waitFor('drums under the cable', () => one('techquote-drum-summary'));
    assert.ok(summary);
    // Who chose them is said in the cable's opened row (its first line), no longer in the drums column.
    await waitFor('the opened row to say who chose the drums', () => /\(chosen automatically\)/.test(byTestId('techquote-cable-row')[0].nextElementSibling?.textContent ?? ''));
    assert.ok(byTestId('techquote-drum-chip').length >= 1);
    assert.match(doc().body.textContent ?? '', /Cutting and drums saved/);

    // The second cable: its Cutting & Drums button opens its own window.
    click(byTestId('techquote-open-cutting')[1]);
    await waitFor('the second window', () => byTestId('techquote-cutting-row').length === 1);
    await waitFor('automatic drums for 800 m', () => /Scheduled Length\s*800 m/.test(scheduledText(1)));
    const before = optimizeCalls;
    click(inRow(1, 'techquote-suggest')!);
    await waitFor('the automatic choice to run again', () => optimizeCalls > before);
    await waitFor('the drums chosen again', () => /Scheduled Length\s*800 m/.test(scheduledText(1)));
    click(inRow(1, 'techquote-save-cutting')!);
    await waitFor('the second window to close after Done', () => byTestId('techquote-cutting-row').length === 0);
    await waitFor('drums under both cables', () => byTestId('techquote-drum-summary').length === 2);

    const saved = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const schedule = saved.drumSchedule as { source?: string; rows: Array<{ noOfDrums: number; cuttingLengthM: number; drumTolerancePercent: number }> };
    assert.equal(schedule.source, 'AUTO');
    assert.equal(schedule.rows.reduce((s, r) => s + r.noOfDrums * r.cuttingLengthM, 0), 1200, 'the drums carry the required length');
    assert.ok(schedule.rows.every((r) => r.drumTolerancePercent === 1), 'the line tolerance (1 % when nobody set it)');
  });

  it('a manual change is saved as set by hand; the row flags it unsaved until Done, and closing it asks first', async () => {
    click(await waitFor('the button', () => byTestId('techquote-open-cutting')[0]));
    const countBox = await waitFor('the number-of-drums box', () => rowOf(0).querySelector<HTMLInputElement>('input[aria-label="Number of drums for row 1"]'));
    const savedBefore = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    const rowsBefore = (savedBefore.drumSchedule as { rows: Array<{ noOfDrums: number; cuttingLengthM: number }> }).rows;
    // One more drum of the first line, with the length put on that line: the total stays 1200 m.
    typeInto(countBox, String(rowsBefore[0].noOfDrums + 1));
    await waitFor('the row to be flagged', () => inRow(0, 'techquote-cutting-unsaved'));
    // Closing a row with an unsaved change asks first; Keep editing leaves everything as it is.
    click(inRow(0, 'techquote-cutting-cancel')!);
    await waitFor('the question', () => one('techquote-discard-message'));
    click(one('techquote-discard-keep'));
    await waitFor('the question to close', () => !one('techquote-discard-message'));
    assert.ok(inRow(0, 'techquote-cutting-unsaved'), 'still unsaved');
    // The drums now hold more than the required length: the existing question, and nothing is sent.
    const patchesBefore = sent.filter((c) => c.method === 'PATCH').length;
    click(inRow(0, 'techquote-save-cutting')!);
    const question = await waitFor('the length question', () => one('drum-mismatch'));
    assert.match(question.textContent ?? '', /more than the required length|not on a drum yet/);
    assert.equal(sent.filter((c) => c.method === 'PATCH').length, patchesBefore, 'nothing is saved while the drums do not match');
    // Cancel throws the edit away (after the question) and the row shows what is saved.
    click(doc().querySelector('[data-testid="drum-mismatch"] button')!);
    await waitFor('the length question to close', () => !one('drum-mismatch'));
    click(inRow(0, 'techquote-cutting-cancel')!);
    await waitFor('the discard question', () => one('techquote-discard-confirm'));
    click(one('techquote-discard-confirm'));
    await waitFor('the row to close', () => !rowOf(0));
    const after = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.deepEqual(after.drumSchedule, savedBefore.drumSchedule, 'nothing was saved');
    // Open it again: it shows what is saved, nothing unsaved.
    click(byTestId('techquote-open-cutting')[0]);
    await waitFor('the row again', () => rowOf(0));
    assert.equal(byTestId('techquote-cutting-unsaved').length, 0);
    assert.equal(rowOf(0).querySelector<HTMLInputElement>('input[aria-label="Number of drums for row 1"]')?.value, String(rowsBefore[0].noOfDrums));
  });

  it('saves the + / − tolerance typed in the grid', async () => {
    const plus = await waitFor('the + box', () => doc().querySelector<HTMLInputElement>('input[aria-label="Tolerance plus percent for line 1"]'));
    const minus = doc().querySelector<HTMLInputElement>('input[aria-label="Tolerance minus percent for line 1"]')!;
    typeInto(plus, '3');
    typeInto(minus, '0.5');
    leave(minus);
    await waitFor('the tolerance to be saved', () => /Tolerance saved for line 1/.test(doc().body.textContent ?? ''));
    const saved = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[0] } });
    assert.equal(Number(saved.cableTolerancePercent), 3);
    assert.equal((saved.configurationPayload as Record<string, unknown>).cableToleranceNegativePercent, 0.5);
    const rows = (saved.drumSchedule as { rows: Array<{ drumTolerancePercent: number; drumToleranceNegativePercent?: number }> }).rows;
    assert.ok(rows.every((r) => r.drumTolerancePercent === 3 && r.drumToleranceNegativePercent === 0.5), 'the saved drums follow the line tolerance');
  });

  it('moves a cable with the keyboard and by dragging, and keeps the order after a reload', async () => {
    const handles = await waitFor('move handles', () => {
      const h = byTestId('techquote-move-handle');
      return h.length === 2 && h;
    });
    key(handles[0], 'ArrowDown');
    await waitFor('the new order on screen', () => rowIds()[0] === lineIds[1]);
    assert.match(one('techquote-move-announcement').textContent ?? '', /moved to position 2 of 2/);
    await waitFor('the order to be saved', () => /Cable order saved/.test(doc().body.textContent ?? ''));
    let stored = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' }, select: { id: true } });
    assert.deepEqual(stored.map((l) => l.id), [lineIds[1], lineIds[0]]);

    // Drag the first row's handle onto the second row: back to the first order.
    const rows = byTestId('techquote-cable-row');
    // Each drag event is its own browser task, so the page re-renders in between.
    drag('dragstart', byTestId('techquote-move-handle')[0]);
    await sleep(30);
    drag('dragover', rows[1]);
    await sleep(30);
    assert.equal(rows[1].getAttribute('data-drop-target'), 'true', 'the row under the pointer is marked');
    drag('drop', rows[1]);
    await sleep(30);
    drag('dragend', byTestId('techquote-move-handle')[0]);
    await waitFor('the dragged order on screen', () => rowIds()[0] === lineIds[0]);
    for (let i = 0; i < 200 && stored[0]?.id !== lineIds[0]; i += 1) {
      await sleep(50);
      stored = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' }, select: { id: true } });
    }
    assert.deepEqual(stored.map((l) => l.id), lineIds, 'the dragged order is saved');

    mount();
    await waitFor('the page after a reload', () => byTestId('techquote-cable-row').length === 2);
    assert.deepEqual(rowIds(), lineIds, 'the order is kept after a reload');
    const versions = await prisma.commercialInquiry.count({ where: { inquiryGroupKey: `INQ-${stamp}` } });
    assert.equal(versions, 1, 'no new version');
    assert.ok(one('techquote-drum-summary'), 'the drums stay under their cable');
  });

  it('holds a live refresh while a cable move is being saved, then runs it', async () => {
    const { liveStream } = await import('../../services/live/liveStreamClient');
    let release: () => void = () => undefined;
    reorderGate = new Promise<void>((r) => {
      release = r;
    });
    const handles = await waitFor('move handles', () => {
      const h = byTestId('techquote-move-handle');
      return h.length === 2 && h;
    });
    key(handles[0], 'ArrowDown');
    await waitFor('the move on screen', () => rowIds()[0] === lineIds[1]);
    const before = technicalGets;
    liveStream.emit({ type: 'change', change: { kind: 'line', topics: [`quotation:${inquiryId}`] } });
    await sleep(900); // well past the live refresh's 400 ms wait
    assert.equal(technicalGets, before, 'no reload while the move is still being saved');
    assert.deepEqual(rowIds(), [lineIds[1], lineIds[0]], 'the moved order stays on screen');
    reorderGate = null;
    release();
    await waitFor('the order to be saved', () => /Cable order saved/.test(doc().body.textContent ?? ''));
    await waitFor('the held refresh to run once the save is done', () => technicalGets > before);
    await sleep(100);
    assert.deepEqual(rowIds(), [lineIds[1], lineIds[0]], 'the refresh shows the saved order');

    // Back to the first order for the tests after this one.
    key(byTestId('techquote-move-handle')[1], 'ArrowUp');
    await waitFor('the first order on screen', () => rowIds()[0] === lineIds[0]);
    let stored: Array<{ id: string }> = [];
    for (let i = 0; i < 200; i += 1) {
      stored = await prisma.commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' }, select: { id: true } });
      if (stored[0]?.id === lineIds[0]) break;
      await sleep(50);
    }
    assert.deepEqual(stored.map((l) => l.id), lineIds);
  });

  it('saves a colour typed in the grid through the line colour endpoint and shows it; the engineer is offered Rematch', async () => {
    const box = await waitFor('the colour box', () => doc().querySelector<HTMLInputElement>('input[aria-label="Colour coding of line 1"]'));
    const lineId = rowIds()[0]!;
    typeInto(box, 'Red, Black');
    leave(box);
    await waitFor('the colour to be saved', () => /Colour coding saved/.test(doc().body.textContent ?? ''));
    const put = sent.filter((c) => c.method === 'PUT' && c.url.endsWith(`/library/quotations/${inquiryId}/lines/${lineId}/colour`));
    assert.equal(put.length, 1, 'one PUT to the line colour endpoint');
    await waitFor('the new colour in the grid', () => doc().querySelector<HTMLInputElement>('input[aria-label="Colour coding of line 1"]')?.value === 'Red, Black');
    const stored = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    assert.equal((stored.configurationPayload as { cableSpec?: { params?: { colour?: string } } }).cableSpec?.params?.colour, 'Red, Black');
    // The Technical Office engineer opens the cable: Rematch this cable is there (hidden for other roles).
    const show = await waitFor('the open button', () => doc().querySelector('button[aria-label="Show drums of line 1"], button[aria-label="Hide drums of line 1"]'));
    if (show.getAttribute('aria-label')!.startsWith('Show')) click(show);
    await waitFor('Rematch this cable', () => one('techquote-rematch-line'));
  });

  it('works the container plan out on the server when the engineer presses the button, and saves it only when Save plan is pressed (R13-8A)', async () => {
    // Drums 2600 mm across, whatever drums this database suggests for the cable.
    const wide = `TPBD-${stamp}`;
    await prisma.drumMaster.create({
      data: { drumCode: wide, drumType: 'Wooden', description: 'Wooden 2600', flange: 2600, barrel: 1500, innerWidth: 1300, outerWidth: 1500, capacity: 6000, maxWeight: 9000, emptyDrumNetWeightKg: 700, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE' },
    });
    for (const line of await prisma.commercialInquiryLine.findMany({ where: { inquiryId } })) {
      const saved = line.drumSchedule as { rows: Array<Record<string, unknown>> };
      await prisma.commercialInquiryLine.update({ where: { id: line.id }, data: { drumSchedule: { ...saved, rows: [{ ...saved.rows[0], drumCode: wide, noOfDrums: 1 }] } as object } });
    }
    mount();
    const button = await waitFor('Show container study', () => one('techquote-show-container'));
    assert.equal(one('techquote-container-plan'), undefined, 'nothing until the button is pressed');
    click(button);
    const plan = await waitFor('the plan', () => one('techquote-container-plan'));
    await waitFor('the container cards', () => one('techquote-container-type-40OT'));
    // The drums of this quotation are 2600 mm across. Only the open-top 40OT can carry them (O44: a single layer over the inside height is allowed there,
    // marked for the shipping line's approval). The 40HQ is refused: the door opening of its draft specification (2597 mm, O32, not verified) is lower than
    // the drum. The closed boxes are refused as well, and the page lists every refused plan with its reasons (it does not just hide them).
    // Presence only: node prints a whole page element that is compared and differs.
    assert.equal(Boolean(one('techquote-container-type-20STD')), false, 'a 2600 mm drum does not stand in a 2390 mm box');
    assert.equal(Boolean(one('techquote-container-type-40HQ')), false, 'the 40HQ door opening of the draft specification is lower than the drum');
    const refused = one('techquote-container-rejected');
    assert.ok(refused, 'the refused plans are listed');
    assert.match(refused.textContent ?? '', /All 40HQ: .*does not pass the door height/);
    assert.match(refused.textContent ?? '', /All 20STD: /);
    assert.equal(one('techquote-container-empty'), undefined, 'not "No drums yet"');
    const totals = one('techquote-container-totals').textContent ?? '';
    assert.doesNotMatch(totals, /Not Available/);
    assert.match(totals, /Drums/);
    assert.match(one('techquote-container-state').textContent ?? '', /Preliminary: not verified/, 'with today\'s data the plan is preliminary');
    assert.ok(one('techquote-container-3d'), 'the 3D (or its plan view) is always shown');
    assert.ok(one('techquote-container-drums'));
    assert.doesNotMatch(plan.textContent ?? '', /freight|USD|EGP/i, 'no prices for the Technical Office');
    const stampOf = async () => {
      const row = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { commercialMetadata: true } });
      return (row.commercialMetadata as Record<string, { record?: { state: string }; plan?: { containerTypeCode: string; containers: number } }>).technicalOfficeContainerStudy ?? null;
    };
    await sleep(300);
    assert.equal(await stampOf(), null, 'showing the study saves nothing');

    // Save plan: the server checks the arrangement again and records the plan with its own state.
    click(await waitFor('Save plan', () => one('techquote-container-save-plan')));
    let recorded: Awaited<ReturnType<typeof stampOf>> = null;
    for (let i = 0; i < 200 && !recorded; i += 1) {
      recorded = await stampOf();
      if (!recorded) await sleep(50);
    }
    assert.ok(recorded && (recorded.plan?.containers ?? 0) >= 1, 'the chosen plan is recorded for Costing');
    assert.equal(recorded.record?.state, 'PRELIMINARY');
    await waitFor('the page to know the saved plan', () => /\d+ × \w+/.test(one('techquote-container')?.textContent ?? ''));
    const recordedCount = () => prisma.auditEvent.count({ where: { entityId: inquiryId, action: 'CONTAINERS_CALCULATED' } });
    assert.equal(await recordedCount(), 1);

    // Hiding and showing the study again on an unchanged quotation records nothing new.
    const stampBefore = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { commercialMetadata: true } });
    const hide = [...doc().querySelectorAll('[data-testid="techquote-container"] button')].find((b) => b.textContent?.trim() === 'Hide')!;
    click(hide);
    click(await waitFor('Show container study again', () => one('techquote-show-container')));
    await waitFor('the plan again', () => one('techquote-container-type-40OT'));
    await sleep(500);
    assert.equal(await recordedCount(), 1, 'no second "Containers saved" entry');
    const stampAfter = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { commercialMetadata: true } });
    assert.deepEqual(stampAfter.commercialMetadata, stampBefore.commercialMetadata, 'the stamp is not written again');
    assert.deepEqual(errors, [], 'no errors in the page');
  });
});
