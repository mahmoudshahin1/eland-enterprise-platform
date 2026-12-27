/**
 * R13-11 on the screen: the Technical Office quotation in the pilot design (UI_PILOT_R13 on), the classic page when the switch
 * is off, and every button of the action bar pressed. jsdom with a mocked server: what the user may do is whatever the mock's
 * availableActions list; the screen must draw exactly that.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { FlowAction, QuotationFlowDetail, TechnicalLine, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { PilotProvider } from '../ui/pilot/PilotProvider';
import { TechnicalOfficeQuotationEntry } from './TechnicalOfficeQuotationEntry';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';

const engineer: TestUser = { id: 'u-eng', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE'], permissions: { technicalOffice: true } };
const manager: TestUser = { id: 'u-mgr', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };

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
    technicalOffer: null,
    ...over,
  }) as unknown as TechnicalLine;

let availableActions: FlowAction[] = ['release', 'hold', 'return_to_box', 'reject'];
let detailOver: Partial<QuotationFlowDetail> = {};
let technicalOver: Partial<TechnicalQuotation> = {};
let switchOn = true;
let failDetail = false;
let actionAnswer: { status?: number; body: unknown } = { body: { ok: true } };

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
    counters: { totalWorkingDays: 3, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 1, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 },
    availableActions,
    containerStudyShownByDefault: true,
    sentToTechnicalOfficeAt: HOURS_AGO(30),
    onTechnicalOfficePath: true,
    versions: [],
    events: [],
    ...detailOver,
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
    salesNotes: 'Customer needs the offer on Sunday.',
    marketRegion: 'EXPORT_EUROPE',
    priority: 'NORMAL',
    canEdit: true,
    lockedReason: null,
    adverseConnected: false,
    canUseCableLibrary: true,
    lines: [line(), line({ id: 'l2', lineNumber: 2, requestedLengthMeters: 800, drumSchedule: null })],
    containerStudyShownByDefault: true,
    drums: {},
    ...technicalOver,
  }) as unknown as TechnicalQuotation;

function route(call: FetchCall) {
  const path = new URL(call.url, 'http://localhost').pathname;
  if (path === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: switchOn, mine: null, default: true } };
  if (path === '/api/quotation-flow/quotations/q1' && call.method === 'GET') return failDetail ? { status: 500, body: { error: 'The server is down.' } } : { body: detail() };
  if (path === '/api/quotation-flow/quotations/q1/technical') return { body: technical() };
  if (path === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
  if (path === '/api/quotation-flow/quotations/q1/urgent') return { body: { request: null, canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (path === '/api/quotation-flow/quotations/q1/actions' && call.method === 'POST') return actionAnswer;
  if (path === '/api/master/drums') return { body: { drums: [] } };
  if (/\/drums\/optimize$/.test(path)) return { status: 503, body: { error: 'Not available in this test.' } };
  return undefined;
}

describe('R13-11 pilot Technical Office quotation screen, pressed in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    availableActions = ['release', 'hold', 'return_to_box', 'reject'];
    detailOver = {};
    technicalOver = {};
    switchOn = true;
    failDetail = false;
    actionAnswer = { body: { ok: true } };
  });
  const start = async (user: TestUser, element: React.ReactElement, url = '/internal/technical-office/quotations/q1') => {
    env = installDom(user, route);
    ui = await mount(element, url);
    return ui;
  };
  const ready = async (page: NonNullable<typeof ui>) => page.waitFor(() => page.all('[data-testid="techquote-pilot-title"]').length === 1, 'the pilot header');
  const buttonsOfBar = (page: NonNullable<typeof ui>) => page.all('[data-testid="techquote-action-bar"] button[data-testid^="techquote-action-"]').map((b) => b.getAttribute('data-testid'));

  it('header: number, version, customer, classification, status, engineer, time in stage, and the facts the classic header has', async () => {
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    assert.match(page.byTestId('techquote-pilot-title').textContent ?? '', /INQ-2026-100\s*· V2/);
    assert.match(page.byTestId('techquote-pilot-customer').textContent ?? '', /Nile Power · Port Said Grid/);
    assert.equal(page.byTestId('techquote-pilot-classification').textContent, 'Export Europe');
    assert.equal(page.byTestId('techquote-pilot-status').textContent, 'In progress');
    assert.equal(page.byTestId('techquote-pilot-engineer').textContent, 'Omar Engineer');
    assert.match(page.byTestId('techquote-pilot-time-in-stage').textContent ?? '', /^5 h/);
    for (const id of ['techquote-fact-sent', 'techquote-fact-customer', 'techquote-fact-destination', 'techquote-fact-needed-by', 'techquote-fact-priority', 'techquote-fact-reference', 'techquote-fact-project', 'techquote-fact-version', 'techquote-fact-cables', 'techquote-fact-engineer', 'techquote-fact-where']) {
      assert.ok(page.byTestId(id), id);
    }
    assert.match(page.byTestId('techquote-sales-notes').textContent ?? '', /offer on Sunday/);
    assert.ok(page.byTestId('techquote-stage-strip'));
    assert.equal(page.all('[data-testid="flow-readonly-banner"]').length, 0, 'no banner for the owner');
  });

  it('both accent options draw the same screen: only the accent attribute differs', async () => {
    const energya = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" accent="energya" />);
    await ready(energya);
    assert.equal(energya.host.querySelector('[data-ui-pilot]')?.getAttribute('data-ui-pilot-accent'), 'energya');
    const energyaText = energya.text();
    await ui?.unmount();
    env?.restore();
    const candidate = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" accent="candidate" />);
    await ready(candidate);
    assert.equal(candidate.host.querySelector('[data-ui-pilot]')?.getAttribute('data-ui-pilot-accent'), 'candidate');
    assert.equal(candidate.text().replace(/\d+ h( \d+ min)?/, ''), energyaText.replace(/\d+ h( \d+ min)?/, ''), 'same content in both accents');
  });

  it('action bar: one primary per status, the other allowed steps secondary, Reject apart; nothing the server did not list', async () => {
    const cases: Array<{ actions: FlowAction[]; primary: string | null; others: string[] }> = [
      { actions: ['take', 'assign'], primary: 'take', others: ['assign'] },
      { actions: ['resume', 'return_to_box', 'reject'], primary: 'resume', others: ['return_to_box', 'reject'] },
      { actions: ['release', 'hold', 'return_to_box', 'return_to_sales', 'reject'], primary: 'release', others: ['return_to_box', 'hold', 'return_to_sales', 'reject'] },
      { actions: ['assign', 'return_to_box'], primary: 'assign', others: ['return_to_box'] },
    ];
    for (const c of cases) {
      availableActions = c.actions;
      const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
      await ready(page);
      const buttons = page.all('[data-testid="techquote-action-bar"] button[data-testid^="techquote-action-"]');
      const primary = buttons.filter((b) => b.getAttribute('data-kind') === 'primary').map((b) => b.getAttribute('data-testid'));
      assert.deepEqual(primary, c.primary ? [`techquote-action-${c.primary}`] : [], `primary for ${c.actions.join(',')}`);
      const rest = buttons.filter((b) => b.getAttribute('data-kind') !== 'primary').map((b) => b.getAttribute('data-testid')!.replace('techquote-action-', ''));
      assert.deepEqual([...rest].sort(), [...c.others].sort(), `the other allowed steps for ${c.actions.join(',')}`);
      assert.equal(page.all('[data-testid^="techquote-action-"][data-kind="danger"]').length, c.actions.includes('reject') ? 1 : 0, 'Reject has its own danger style');
      await ui?.unmount();
      env?.restore();
      ui = null;
      env = null;
    }
  });

  it('negative: with no step open to the user there is no button at all, only the note', async () => {
    availableActions = [];
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    assert.equal(page.all('[data-testid="techquote-action-bar"]').length, 0);
    assert.equal(page.all('[data-testid^="techquote-action-"]').length, 0);
    assert.match(page.byTestId('techquote-no-action').textContent ?? '', /No step is open to you/);
  });

  it('negative: a step that is not listed is not drawn (Hold only: no Release, no Take, no Reject)', async () => {
    availableActions = ['hold'];
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    assert.deepEqual(buttonsOfBar(page), ['techquote-action-hold']);
  });

  it('Take runs with one click and reloads; the server refusal of another user\'s take is shown and nothing else changes', async () => {
    availableActions = ['take'];
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    await page.click(page.byTestId('techquote-action-take'));
    const post = env!.calls.filter((c) => c.method === 'POST' && c.url.endsWith('/quotations/q1/actions'));
    assert.equal(post.length, 1);
    assert.deepEqual(post[0].body, { action: 'take' });
    await page.unmount();
    env?.restore();
    actionAnswer = { status: 409, body: { error: 'Another engineer took it first.' } };
    const second = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(second);
    await second.click(second.byTestId('techquote-action-take'));
    assert.match(second.text(), /Another engineer took it first\./, 'the server\'s message is shown');
  });

  it('Release is on while technical offers are missing, and the page says how many; a cable without drums holds it', async () => {
    availableActions = ['release', 'hold'];
    const held = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(held);
    assert.equal((held.byTestId('techquote-action-release') as HTMLButtonElement).disabled, true);
    assert.match(held.text(), /Before you release: save the Cutting & Drums of line 2\./);
    await held.unmount();
    env?.restore();
    const stale = { approvedTdsNote: 'Approved TDS is for version 1; this line uses version 2' };
    technicalOver = { lines: [line(stale), line({ ...stale, id: 'l2', lineNumber: 2 })] };
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    const release = page.byTestId('techquote-action-release') as HTMLButtonElement;
    assert.equal(release.disabled, false);
    assert.match(page.text(), /No technical offer \(TDS\) on 2 of 2 cables\. You can release without it\./);
    assert.match(release.textContent ?? '', /TDS 0 of 2/);
  });

  it('owner banner per stage: the server\'s text shows for a non-owner and never for the owner', async () => {
    for (const text of ['Read only — owned by Costing', 'Read only — owned by Sales', 'Read only — owned by Procurement']) {
      detailOver = { readOnlyBanner: text, owner: { department: 'COSTING', label: 'Costing', userId: null }, availableActions: [] };
      technicalOver = { canEdit: false, lockedReason: null };
      const page = await start(manager, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
      await ready(page);
      assert.equal(page.byTestId('flow-readonly-banner').textContent, text);
      await ui?.unmount();
      env?.restore();
      ui = null;
      env = null;
    }
  });

  it('read-only holder: the first cable\'s cutting window opens read-only with the server\'s reason; Save is not offered', async () => {
    detailOver = { readOnlyBanner: 'Read only — owned by Costing', availableActions: [] };
    technicalOver = { canEdit: false };
    const page = await start(manager, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    await page.waitFor(() => page.all('[data-testid="techquote-open-cutting"]').length > 0, 'the cable rows');
    await page.click(page.all('[data-testid="techquote-open-cutting"]')[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-cutting-row"]').length === 1, 'the first cutting row');
    assert.match(page.byTestId('techquote-cutting-readonly').textContent ?? '', /Read only — owned by Costing/);
    assert.equal(page.all('[data-testid="techquote-save-cutting"]').length, 0);
  });

  it('five tabs; Cables opens the cutting window of the first cable; each other tab opens its own panel; the Decisions side panel is gone', async () => {
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    assert.deepEqual(page.all('[role="tab"]').map((t) => t.textContent), ['Cables (2)', 'Files (0)', 'Container', 'Chat', 'History']);
    await page.waitFor(() => page.all('[data-testid="techquote-open-cutting"]').length > 0, 'the cable rows');
    await page.click(page.all('[data-testid="techquote-open-cutting"]')[0]);
    await page.waitFor(() => page.all('[data-testid="techquote-cutting-row"]').length === 1, 'the cutting row');
    assert.ok(page.byTestId('techquote-pilot-panel-cables'));
    assert.equal(page.all('aside').length, 0, 'one action bar, no Decisions side panel');
    for (const [tab, panel] of [['files', 'techquote-pilot-panel-files'], ['container', 'techquote-pilot-panel-container'], ['chat', 'techquote-pilot-panel-chat'], ['history', 'techquote-pilot-panel-history']] as const) {
      await page.click(page.byTestId(`techquote-pilot-tab-${tab}`));
      assert.ok(page.byTestId(panel), panel);
      assert.equal(page.byTestId(`techquote-pilot-tab-${tab}`).getAttribute('aria-selected'), 'true');
    }
    assert.match(page.byTestId('techquote-pilot-panel-history').textContent ?? '', /History/);
  });

  it('the old header\'s buttons are all there: back to the box, the attachment count (opens Files), Workflow', async () => {
    const page = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(page);
    await page.click(page.byTestId('techquote-attachment-count'));
    assert.ok(page.byTestId('techquote-pilot-panel-files'));
    assert.ok(page.button(/Workflow/), 'the Workflow button');
    await page.click(page.byTestId('techquote-pilot-back'));
    assert.equal(page.where.path, '/internal/technical-office');
  });

  it('an error shows the message with Try again and recovers; an empty quotation says so and keeps Add cable', async () => {
    failDetail = true;
    const failing = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await failing.waitFor(() => failing.all('[data-testid="techquote-pilot-error"]').length === 1, 'the error state');
    assert.match(failing.byTestId('techquote-pilot-error').textContent ?? '', /The server is down\./);
    failDetail = false;
    await failing.click(failing.button('Try again'));
    await ready(failing);
    await failing.unmount();
    env?.restore();
    technicalOver = { lines: [] };
    const empty = await start(engineer, <TechnicalOfficeQuotationPilot inquiryId="q1" />);
    await ready(empty);
    assert.match(empty.text(), /No cables on this quotation yet\./);
    assert.ok(empty.byTestId('techquote-open-add-cable'), 'the engineer can still add a cable');
  });

  it('Entry, switch on: the pilot screen. Entry, switch off: the classic page, with its Decisions panel and no pilot wrapper', async () => {
    const on = await start(engineer, <TechnicalOfficeQuotationEntry inquiryId="q1" />);
    await on.waitFor(() => on.all('[data-testid="techquote-page"]').length === 1, 'the page');
    assert.equal(on.byTestId('techquote-page').getAttribute('data-pilot'), 'true');
    await on.unmount();
    env?.restore();
    switchOn = false;
    const off = await start(engineer, <TechnicalOfficeQuotationEntry inquiryId="q1" />);
    await off.waitFor(() => off.all('[data-testid="techquote-decisions"]').length === 1, 'the classic Decisions panel');
    assert.equal(off.byTestId('techquote-page').getAttribute('data-pilot'), null);
    assert.equal(off.all('[data-ui-pilot]').length, 0, 'no pilot styling at all');
    assert.equal(off.all('[data-testid="techquote-pilot-title"]').length, 0);
    assert.match(off.byTestId('techquote-decisions').textContent ?? '', /Decisions/);
    assert.ok(off.byTestId('techquote-action-release'), 'the classic panel keeps its buttons');
  });

  it('negative: a user whose switch could not be read gets the classic page, not a blank screen', async () => {
    env = installDom(engineer, (call) => (new URL(call.url, 'http://localhost').pathname === '/api/admin/platform/ui-pilot-r13' ? { status: 500, body: { error: 'down' } } : route(call)));
    ui = await mount(<TechnicalOfficeQuotationEntry inquiryId="q1" />, '/internal/technical-office/quotations/q1');
    await ui.waitFor(() => ui!.all('[data-testid="techquote-decisions"]').length === 1, 'the classic page');
    assert.equal(ui.all('[data-ui-pilot]').length, 0);
  });

  it('the pilot screen carries its own provider, so it is never drawn without its style', async () => {
    const page = await start(engineer, <PilotProvider enabled={false}><TechnicalOfficeQuotationPilot inquiryId="q1" accent="energya" /></PilotProvider>);
    await ready(page);
    // The pilot screen carries its own provider: the accent is always present, so the screen never draws unstyled.
    assert.equal(page.all('[data-ui-pilot]').length, 1);
  });
});
