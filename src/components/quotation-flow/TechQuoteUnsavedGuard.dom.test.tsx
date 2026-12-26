/**
 * R13-6 review, item 1, on both Technical Office quotation screens (the classic page and the pilot page), in a real DOM:
 * a cutting row that holds changes nobody saved is never lost without the question. Another tab, the back button, Open
 * version, a workflow step (Take, Hold, Release) and Recalculate drums each ask "Discard the unsaved cutting changes?" first;
 * on No nothing is navigated or sent and the changes are still there; on Yes the changes are dropped and the page is no
 * longer counted as unsaved, so its live refresh runs again. A grid that goes away reports that it holds nothing.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { liveStream } from '../../services/live/liveStreamClient';
import { liveTopics } from '../../domain/liveTopics';
import type { FlowAction, QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { TechnicalOfficeQuotationPage } from './TechnicalOfficeQuotationPage';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';
import { DISCARD_CUTTING_QUESTION } from './useTechQuotationPage';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };

const HOURS_AGO = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

const line = (over: Partial<TechnicalLine> = {}): TechnicalLine =>
  ({
    id: 'l1',
    lineNumber: 1,
    materialNumber: '10009487',
    itemCode: 'IC-16',
    customerCode: null,
    description: 'Cu / XLPE / PVC 0.6/1 kV 1X16',
    description2: null,
    voltage: '0.6/1 kV',
    conductorMaterial: 'Cu',
    size: '16',
    cores: 1,
    colorCoding: null,
    diameterMm: 12.5,
    weightKgPerKm: 210,
    requestedQuantity: 1,
    quantityUom: 'M',
    requestedLengthMeters: 1000,
    cuttingLengthMeters: null,
    drumType: null,
    cableTolerancePercent: 1,
    drumSchedule: { cableTolerancePercent: 1, rows: [{ drumCode: 'EWD630', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }], source: 'MANUAL' },
    notes: null,
    // Every cable has its technical offer, so Release is open.
    technicalOffer: { fileName: 'tds.pdf' },
    ...over,
  }) as unknown as TechnicalLine;

let availableActions: FlowAction[] = ['take', 'hold', 'release'];
let olderVersion = false;

const detail = (): QuotationFlowDetail =>
  ({
    inquiryId: 'q1',
    recordNoun: 'Quotation',
    inquiryNumber: 'INQ-2026-100',
    versionNo: 2,
    isCurrent: true,
    customerName: 'Nile Power',
    projectName: 'Port Said Grid',
    marketRegion: 'EXPORT_EUROPE',
    marketRegionLabel: 'Export Europe',
    priority: 'NORMAL',
    stage: 'TECHNICAL_OFFICE',
    stageLabel: 'Technical Office',
    toStatus: 'IN_PROGRESS',
    toStatusLabel: 'In progress',
    whereNow: 'Technical Office · In progress',
    holderUserId: 'u-eng',
    holderName: 'Omar Engineer',
    owner: { department: 'TECHNICAL_OFFICE', label: 'Technical Office', userId: 'u-eng' },
    readOnlyBanner: null,
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: HOURS_AGO(5),
    counters: { totalWorkingDays: 3, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 } },
    availableActions,
    containerStudyShownByDefault: true,
    sentToTechnicalOfficeAt: HOURS_AGO(30),
    onTechnicalOfficePath: true,
    // An older version of the quotation (V2 of a family whose newest is V3): the banner offers Open V3.
    ...(olderVersion
      ? { isCurrent: false, newestVersion: { id: 'q3', versionNo: 3 }, versions: [{ id: 'q1', versionNo: 2, isCurrent: false }, { id: 'q3', versionNo: 3, isCurrent: true }] }
      : { versions: [] }),
    events: [],
  }) as unknown as QuotationFlowDetail;

const technical = (): TechnicalQuotation =>
  ({
    inquiryId: 'q1',
    inquiryNumber: 'INQ-2026-100',
    versionNo: 2,
    isCurrent: true,
    customerName: 'Nile Power',
    projectName: 'Port Said Grid',
    customerReference: 'REF-77',
    requestedDeliveryDate: null,
    salesNotes: null,
    marketRegion: 'EXPORT_EUROPE',
    priority: 'NORMAL',
    canEdit: true,
    lockedReason: null,
    adverseConnected: false,
    canUseCableLibrary: true,
    lines: [line(), line({ id: 'l2', lineNumber: 2, requestedLengthMeters: 800 })],
    containerStudyShownByDefault: true,
    drums: {},
  }) as unknown as TechnicalQuotation;

const path = (c: FetchCall) => c.url.split('?')[0];

function route(call: FetchCall) {
  const p = path(call);
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: true, mine: null, default: true } };
  if (p === '/api/quotation-flow/quotations/q1' && call.method === 'GET') return { body: detail() };
  if (p === '/api/quotation-flow/quotations/q1/technical') return { body: technical() };
  if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
  if (p === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (p === '/api/quotation-flow/quotations/q1/actions' && call.method === 'POST') return { body: { ok: true } };
  if (p === '/api/quotation-flow/quotations/q1/recalculate' && call.method === 'POST') return { body: { results: [], technical: technical() } };
  if (p === '/api/master/drums') return { body: { drums: [] } };
  if (/\/drums\/optimize$/.test(p)) return { status: 503, body: { error: 'Not available in this test.' } };
  return undefined;
}

type Screen = {
  name: string;
  element: React.ReactElement;
  back: (page: Page) => HTMLElement;
};
type Page = Awaited<ReturnType<typeof mount>>;

const SCREENS: Screen[] = [
  {
    name: 'classic page',
    element: <TechnicalOfficeQuotationPage inquiryId="q1" />,
    back: (page) => page.button('Technical Office', page.host.querySelector<HTMLElement>('nav[aria-label="Breadcrumb"]') ?? page.host),
  },
  {
    name: 'pilot page',
    element: <TechnicalOfficeQuotationPilot inquiryId="q1" />,
    back: (page) => page.byTestId('techquote-pilot-back'),
  },
];

const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('R13-6 review: unsaved cutting changes are never lost without the question (classic and pilot screens)', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  const questions: string[] = [];
  let answer = false;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    availableActions = ['take', 'hold', 'release'];
    olderVersion = false;
    questions.length = 0;
    answer = false;
  });

  /** The dialogs of the page's own steps: not the cutting window the test is editing in. */
  const stepDialogs = (page: Page) => page.all('[role="dialog"]').filter((d) => !d.querySelector('[data-testid="techquote-cutting-row"]'));

  /** Cutting and drums are a window now: the first cable's button opens it. */
  const openCutting = async (page: Page) => {
    await page.waitFor(() => page.all('[data-testid="techquote-open-cutting"]').length > 0, 'the cable rows');
    await page.click(page.all('[data-testid="techquote-open-cutting"]')[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-cutting-row"]').length === 1, 'the cutting window');
  };

  /** Opens the screen and makes the first cable's row unsaved (one drum less). */
  const start = async (screen: Screen) => {
    env = installDom(engineer, route);
    ui = await mount(screen.element, '/internal/technical-office/quotations/q1');
    const page = ui;
    await openCutting(page);
    // The browser question: the test answers it and keeps the words.
    (window as unknown as { confirm: (m: string) => boolean }).confirm = (m) => {
      questions.push(String(m));
      return answer;
    };
    const input = page.host.querySelector<HTMLInputElement>('input[aria-label^="Number of drums for row"]')!;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!;
    await act(async () => {
      setter.call(input, '1');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitFor(() => page.all('[data-testid="techquote-cutting-unsaved"]').length === 1, 'the unsaved flag');
    return page;
  };
  const decision = (a: string) => `techquote-action-${a}`;
  /** The tabs of either screen, in order: Cables first, then Attachments (classic) or Files (pilot). */
  const cablesTab = (page: Page) => page.all('[role="tab"]')[0];
  const otherTab = (page: Page) => page.all('[role="tab"]')[1];
  const unsavedNow = (page: Page) => page.all('[data-testid="techquote-cutting-unsaved"]').length === 1;
  // What reached the server as a change to the quotation (the drum panel's own checks are POSTs that only read).
  const sent = () => env!.calls.filter((c) => c.method !== 'GET' && /\/api\/quotation-flow\//.test(c.url));
  const detailLoads = () => env!.calls.filter((c) => c.method === 'GET' && path(c) === '/api/quotation-flow/quotations/q1').length;
  const emitChange = async () => {
    await act(async () => {
      liveStream.emit({ type: 'change', change: { kind: 'quotation', topics: ['quotations', liveTopics.quotation('q1')] } });
      await wait(650);
    });
  };

  for (const screen of SCREENS) {
    it(`${screen.name}: another tab asks first. No keeps the row, its changes and the tab; Yes leaves, and the Cables tab then shows what was saved`, async () => {
      const page = await start(screen);
      answer = false;
      await page.click(otherTab(page));
      assert.deepEqual(questions, [DISCARD_CUTTING_QUESTION], 'one question, in these words');
      assert.ok(unsavedNow(page), 'the changes are still there');
      assert.equal(cablesTab(page).getAttribute('aria-selected'), 'true', 'still on the Cables tab');
      assert.equal(page.all('[data-testid="techquote-cutting-row"]').length, 1);

      answer = true;
      await page.click(otherTab(page));
      assert.equal(questions.length, 2);
      assert.equal(page.all('[data-testid="techquote-cutting-row"]').length, 0, 'the Cables tab is gone');
      // Back on Cables: the row starts again from what was saved, nothing is flagged, and no question is asked now.
      await page.click(cablesTab(page));
      await openCutting(page);
      assert.equal(unsavedNow(page), false, 'the discarded edit is not brought back');
      await page.click(otherTab(page));
      assert.equal(questions.length, 2, 'nothing unsaved: no question');
      assert.deepEqual(sent(), [], 'nothing was sent to the server');
    });

    it(`${screen.name}: Open version (the newest version) asks first; No stays on this version, Yes opens it`, async () => {
      olderVersion = true;
      const page = await start(screen);
      answer = false;
      await page.click(page.button('Open V3'));
      assert.deepEqual(questions, [DISCARD_CUTTING_QUESTION]);
      assert.equal(page.where.path, '/internal/technical-office/quotations/q1');
      assert.ok(unsavedNow(page));
      answer = true;
      await page.click(page.button('Open V3'));
      assert.equal(page.where.path, '/internal/technical-office/quotations/q3');
    });

    it(`${screen.name}: the back button asks first; No stays on the page, Yes goes`, async () => {
      const page = await start(screen);
      answer = false;
      await page.click(screen.back(page));
      assert.deepEqual(questions, [DISCARD_CUTTING_QUESTION]);
      assert.equal(page.where.path, '/internal/technical-office/quotations/q1', 'still on the quotation');
      assert.ok(unsavedNow(page));
      answer = true;
      await page.click(screen.back(page));
      assert.equal(questions.length, 2);
      assert.equal(page.where.path, '/internal/technical-office', 'left for the Technical Office box');
      assert.deepEqual(sent(), []);
    });

    it(`${screen.name}: Take, Hold and Release ask first; No sends nothing and opens nothing, Yes goes ahead`, async () => {
      const page = await start(screen);
      for (const action of ['take', 'hold', 'release']) {
        answer = false;
        const before = questions.length;
        await page.click(page.byTestId(decision(action)));
        assert.equal(questions.length, before + 1, `${action} asks`);
        assert.equal(questions.at(-1), DISCARD_CUTTING_QUESTION);
        assert.deepEqual(sent(), [], `${action}: nothing sent`);
        assert.equal(stepDialogs(page).length, 0, `${action}: no dialog opened`);
        assert.ok(unsavedNow(page), `${action}: the changes are still there`);
      }
      // Take is one click: with Yes it is sent at once.
      answer = true;
      await page.click(page.byTestId(decision('take')));
      await page.waitFor(() => sent().some((c) => /\/actions$/.test(path(c))), 'the Take request');
      assert.deepEqual((sent()[0].body as { action: string }).action, 'take');
      assert.equal(unsavedNow(page), false, 'after Yes the edit is dropped');
    });

    it(`${screen.name}: Hold and Release with Yes open their dialog; with nothing unsaved there is no question at all`, async () => {
      const page = await start(screen);
      answer = true;
      await page.click(page.byTestId(decision('hold')));
      await page.waitFor(() => page.all('[role="dialog"]').length === 1, 'the Hold dialog');
      assert.equal(questions.length, 1);
      assert.equal(unsavedNow(page), false);
      // Cutting is saved or discarded now: the next step asks nothing.
      await page.click(page.button(/Cancel|Close/));
      const asked = questions.length;
      await page.click(page.byTestId(decision('release')));
      assert.equal(questions.length, asked, 'no unsaved row, no question');
    });

    it(`${screen.name}: Recalculate drums asks before its own confirmation; No opens nothing`, async () => {
      const page = await start(screen);
      answer = false;
      await page.click(page.byTestId('techquote-recalculate-all'));
      assert.deepEqual(questions, [DISCARD_CUTTING_QUESTION]);
      assert.equal(stepDialogs(page).length, 0, 'no confirmation opened');
      assert.deepEqual(sent(), []);
      answer = true;
      await page.click(page.byTestId('techquote-recalculate-all'));
      await page.waitFor(() => page.all('[role="dialog"]').length === 1, 'the Recalculate confirmation');
      assert.equal(unsavedNow(page), false);
    });

    it(`${screen.name}: live refresh waits while a row is unsaved, and runs again once the changes are discarded`, async () => {
      const page = await start(screen);
      const first = detailLoads();
      await emitChange();
      assert.equal(detailLoads(), first, 'paused: the unsaved row is not reloaded under the engineer');
      // Another tab, Discard: the Cables tab is gone and so are its changes.
      answer = true;
      await page.click(otherTab(page));
      await emitChange();
      await page.waitFor(() => detailLoads() > first, 'the live reload after Discard');
    });
  }
});
