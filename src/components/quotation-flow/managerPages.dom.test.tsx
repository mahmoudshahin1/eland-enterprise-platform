/**
 * R3, pressed in a real DOM (jsdom) with a mocked server: the Technical Office manager's two pages.
 * - Dashboard: every card opens Incoming on what it counts; the period switch reloads the figures;
 *   a region, the Local meter's "not done", an engineer, an engineer's quotation and an attention item
 *   open their lists; the team and office totals are there.
 * - Incoming: a link sets the filters; Type, Status, Due and Region reload the list; Open, Take, Assign
 *   and Delegate on a row do their step with the server's own actions.
 * - The page: the manager has Dashboard and Incoming only, lands on the Dashboard, and old Assign and
 *   Live dashboard links open the new pages with the same filters.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { TechnicalOffice } from '../internal/TechnicalOffice';
import { TechnicalOfficeManagerDashboard } from './TechnicalOfficeManagerDashboard';
import { TechnicalOfficeIncomingPage } from './TechnicalOfficeIncomingPage';
import { regionProgress } from '../../domain/technicalOfficeManagerOverview';

const NOW = new Date().toISOString();
const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };

const counts = (sales: number, vip: number) => ({ sales, vip, total: sales + vip });
const assignSummary = {
  generatedAt: NOW,
  cards: {
    open: counts(5, 2),
    unassigned: counts(2, 1),
    in_progress: counts(2, 1),
    on_hold: counts(1, 0),
    at_procurement: counts(0, 0),
    near_limit: counts(1, 0),
    late: counts(1, 1),
    done_today: counts(1, 0),
    released_week: counts(4, 0),
    released_month: counts(9, 0),
  },
  engineers: [
    { id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 3, late: 1 },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 0 },
    { id: 'm1', name: 'Mona Manager', teamName: 'Local', marketRegion: 'LOCAL', isManager: true, open: 1, late: 0 },
  ],
};

const figures = (finished: number) => ({ finished, released: finished, avgWorkingDays: finished ? 1.5 : null, onTimePct: finished ? 50 : null });
const overview = (period: string) => ({
  generatedAt: NOW,
  period,
  periodStart: NOW.slice(0, 10),
  limited: false,
  regions: regionProgress({
    arrivals: [{ region: 'LOCAL' }, { region: 'EXPORT_EUROPE' }],
    open: [
      { region: 'LOCAL', inBox: true },
      { region: 'EXPORT_AFRICA', inBox: false },
    ],
    rounds: [
      { region: 'LOCAL', finish: 'release', late: false },
      { region: 'EXPORT_EUROPE', finish: 'release', late: true },
    ],
  }),
  engineers: [
    {
      id: 'e1',
      name: 'Omar Engineer',
      teamName: 'Local',
      marketRegion: 'LOCAL',
      isManager: false,
      ...figures(period === 'month' ? 6 : 2),
      open: 2,
      late: 1,
      vipOpen: 1,
      current: [{ inquiryId: 'inq-5', number: 'Q26-00005', versionNo: 2, holderUserId: 'e1', statusLabel: 'In progress', days: 3.5, late: true }],
    },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, ...figures(0), open: 0, late: 0, vipOpen: 0, current: [] },
  ],
  teams: [{ region: 'LOCAL', label: 'Local', engineers: 2, open: 2, late: 1, ...figures(2) }],
  total: { region: null, label: 'Whole office', engineers: 2, open: 2, late: 1, ...figures(2) },
});
const insights = {
  generatedAt: NOW,
  attention: [{ key: 'vipLate', label: 'VIP requests over 24 hours', detail: 'Assign or chase them', count: 1, tone: 'critical', target: { screen: 'assign', view: 'late', source: 'VIP' } }],
  forecast: { workingDay: true, hoursElapsed: 3, hoursLeft: 5, pacePerHour: 0.3, receivedToday: 3, finishedOfReceivedToday: 1, projectedOfReceivedToday: 2, projectedFinishedToday: 2, projectedLeftOpen: 1 },
  bottleneck: { days: 30, measured: 4, departments: [{ department: 'TECHNICAL_OFFICE', label: 'Technical Office', waitingNow: 5, avgWaitNowDays: 1, maxWaitNowDays: 3, avgDaysPerQuotation: 1.4 }], slowest: 'TECHNICAL_OFFICE' },
  vip: { open: 2, cables: 3, unassigned: 1, late: 1, doneToday: 0 },
};

const assignRow = (kind: 'SALES' | 'VIP', over: Record<string, unknown> = {}) => ({
  kind,
  key: kind === 'SALES' ? 'sales:inq-1' : 'vip:inq-9',
  number: kind === 'SALES' ? 'Q26-00042' : 'INQ26-00900',
  versionNo: kind === 'SALES' ? 1 : null,
  requestNumbers: kind === 'VIP' ? ['TCR-2026-001'] : [],
  requestIds: kind === 'VIP' ? ['tcr-1'] : [],
  inquiryId: kind === 'SALES' ? 'inq-1' : 'inq-9',
  customerName: kind === 'SALES' ? 'Nile Contracting' : 'Eland Cables',
  projectName: null,
  cableCount: 2,
  cables: ['Cu/XLPE/PVC 4x240'],
  sentByName: 'Sara Sales',
  sentAt: NOW,
  marketRegion: 'LOCAL',
  priority: 'NORMAL',
  status: 'unassigned',
  statusLabel: 'Waiting for an engineer',
  assigneeId: null,
  assigneeName: null,
  timer: { tone: 'ON_TIME', label: '0.5 of 3 days' },
  attachmentCount: 0,
  lastActionAt: NOW,
  isUpdate: false,
  flow: kind === 'SALES' ? { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null } : null,
  assignableRequestIds: kind === 'VIP' ? ['tcr-1'] : [],
  vipGroupKey: kind === 'VIP' ? 'inq-9' : null,
  assigneeIds: [],
  ...over,
});
/** The manager's own Sales quotation: he may delegate it. */
const mineRow = assignRow('SALES', {
  key: 'sales:inq-2',
  number: 'Q26-00043',
  inquiryId: 'inq-2',
  status: 'in_progress',
  statusLabel: 'In progress',
  assigneeId: 'm1',
  assigneeName: 'Mona Manager',
  flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'm1' },
});

const actions: Array<{ inquiryId: string; body: unknown }> = [];
function route(call: FetchCall) {
  const u = new URL(call.url, 'http://localhost');
  const p = u.pathname;
  if (p === '/api/quotation-flow/technical-office/assign/summary') return { body: assignSummary };
  if (p === '/api/quotation-flow/technical-office/manager-overview') return { body: overview(u.searchParams.get('period') || 'week') };
  if (p === '/api/quotation-flow/technical-office/manager-insights') return { body: insights };
  if (p === '/api/quotation-flow/technical-office/filter-options') return { body: { salesAgents: [], engineers: [{ id: 'e1', name: 'Omar Engineer', marketRegion: 'LOCAL', teamName: 'Local' }] } };
  if (p === '/api/quotation-flow/engineers') return { body: { engineers: [{ id: 'e2', name: 'Hana Engineer', isManager: false, teamName: 'Local', marketRegion: 'LOCAL' }] } };
  if (p === '/api/quotation-flow/technical-office/assign') {
    return { body: { page: 1, pageSize: 25, total: 3, maxPage: 1, view: u.searchParams.get('view') || 'open', rows: [assignRow('SALES'), mineRow, assignRow('VIP')] } };
  }
  const act = /^\/api\/quotation-flow\/quotations\/([^/]+)\/actions$/.exec(p);
  if (call.method === 'POST' && act) {
    actions.push({ inquiryId: act[1], body: call.body });
    return { body: { ok: true } };
  }
  return undefined;
}

const lastGet = (calls: FetchCall[], path: string) => {
  const hit = [...calls].reverse().find((c) => c.method === 'GET' && new URL(c.url, 'http://localhost').pathname === path);
  return hit ? new URL(hit.url, 'http://localhost').searchParams : null;
};
const search = (s: string) => Object.fromEntries(new URLSearchParams(s));
const toTabs = (host: HTMLElement) => Array.from(host.querySelectorAll('[aria-label="Technical Office sections"] [role="tab"]')).map((t) => t.textContent?.trim());

describe('R3 TO manager pages in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const start = async (element: React.ReactElement, url: string) => {
    env = installDom(manager, route);
    ui = await mount(element, url);
    return { ui, calls: env.calls };
  };
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    actions.length = 0;
  });

  it('Dashboard: every card opens Incoming on what it counts', async () => {
    const { ui } = await start(<TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="manager-cards"]')) && ui.text().includes('2 Sales · 1 VIP'), 'the cards');
    const expected: Array<[string, Record<string, string>]> = [
      ['In the box', { tab: 'incoming', view: 'unassigned' }],
      ['In progress', { tab: 'incoming', view: 'in_progress' }],
      ['On hold', { tab: 'incoming', view: 'on_hold' }],
      ['Waiting for Procurement', { tab: 'incoming', view: 'at_procurement' }],
      ['Close to the limit', { tab: 'incoming', view: 'open', due: 'near_limit' }],
      ['Late', { tab: 'incoming', view: 'open', due: 'late' }],
      ['Done today', { tab: 'incoming', view: 'done_today' }],
      ['Released this week', { tab: 'incoming', view: 'released_week' }],
    ];
    for (const [label, query] of expected) {
      await ui.click(ui.card(label));
      assert.equal(ui.where.path, '/internal/technical-office', label);
      assert.deepEqual(search(ui.where.search), query, label);
    }
  });

  it('Dashboard: the period switch reloads the regions and engineers for the week or the month', async () => {
    const { ui, calls } = await start(<TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="manager-regions"]')), 'the regions');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/manager-overview')!.get('period'), 'week');
    assert.match(ui.byTestId('manager-regions').textContent || '', /this week/);
    await ui.click(ui.button('This month'));
    await ui.waitFor(() => /this month/.test(ui.byTestId('manager-engineers').textContent || ''), 'the month figures');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/manager-overview')!.get('period'), 'month');
    assert.equal(ui.button('This month').getAttribute('aria-pressed'), 'true');
    const omar = ui.all('[data-testid="manager-engineer-row"]').find((r) => r.textContent?.includes('Omar Engineer'))!;
    assert.match(omar.textContent || '', /6/, 'finished this month');
    await ui.click(ui.button('This week'));
    await ui.waitFor(() => lastGet(calls, '/api/quotation-flow/technical-office/manager-overview')!.get('period') === 'week', 'back to the week');
  });

  it('Dashboard: Local against Export, the region rows, the engineers and their quotations open their lists', async () => {
    const { ui } = await start(<TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="manager-engineers"]')), 'the engineers');
    // Whole-team view: a row per team and one for the office.
    assert.equal(ui.all('[data-testid="manager-team-row"]').length, 1);
    assert.match(ui.byTestId('manager-office-row').textContent || '', /Whole office/);
    // Local against Export: Local's "not done" is its open work; Export spans two regions and has no list.
    assert.match(ui.byTestId('manager-meter-local').textContent || '', /50% done/);
    assert.match(ui.byTestId('manager-meter-export').textContent || '', /50% done/);
    assert.equal(ui.byTestId('manager-meter-export').querySelectorAll('button').length, 0);
    await ui.click(ui.button(/not done/, ui.byTestId('manager-meter-local')));
    assert.deepEqual(search(ui.where.search), { tab: 'incoming', view: 'open', region: 'LOCAL' });

    await ui.click(ui.button('Export Africa', ui.byTestId('manager-regions')));
    assert.deepEqual(search(ui.where.search), { tab: 'incoming', view: 'open', region: 'EXPORT_AFRICA' });
    assert.throws(() => ui.button('Export', ui.byTestId('manager-regions')), 'the Export sum is not a link');

    const omar = ui.all('[data-testid="manager-engineer-row"]').find((r) => r.textContent?.includes('Omar Engineer'))!;
    assert.match(omar.textContent || '', /1 VIP request/);
    await ui.click(ui.button('Omar Engineer', omar));
    assert.deepEqual(search(ui.where.search), { tab: 'incoming', view: 'open', engineer: 'e1' });
    await ui.click(ui.button(/2 open: show the work of Omar Engineer/, omar));
    assert.deepEqual(search(ui.where.search), { tab: 'incoming', view: 'open', engineer: 'e1' });
    await ui.click(ui.button('Q26-00005 V2', omar));
    assert.equal(ui.where.path, '/internal/technical-office/quotations/inq-5');
  });

  it('Dashboard: a needs-attention item opens the Incoming list it counts; where quotations wait is shown', async () => {
    const { ui } = await start(<TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="attention-vipLate"]')), 'the attention strip');
    assert.ok(ui.host.querySelector('[data-testid="to-bottleneck"]'));
    await ui.click(ui.byTestId('attention-vipLate'));
    assert.deepEqual(search(ui.where.search), { tab: 'incoming', view: 'open', due: 'late', source: 'VIP' });
  });

  it('Incoming: a link sets the filters; Type, Status, Due and Region reload the list', async () => {
    const { ui, calls } = await start(<TechnicalOfficeIncomingPage />, '/internal/technical-office?tab=incoming&view=unassigned&due=late&region=EXPORT_EUROPE&source=SALES');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 3, 'the rows');
    let q = lastGet(calls, '/api/quotation-flow/technical-office/assign')!;
    assert.deepEqual([q.get('view'), q.get('due'), q.get('region'), q.get('source')], ['unassigned', 'late', 'EXPORT_EUROPE', 'SALES']);
    assert.match(ui.byTestId('incoming-title').textContent || '', /^In the box · Late/);

    await ui.click(ui.button('VIP requests'));
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign')!.get('source'), 'VIP');
    await ui.click(ui.button('All'));
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign')!.get('source'), null);

    await ui.change(ui.byTestId('incoming-status') as HTMLSelectElement, 'released_month');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign')!.get('view'), 'released_month');
    await ui.change(ui.byTestId('incoming-due') as HTMLSelectElement, 'near_limit');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign')!.get('due'), 'near_limit');
    await ui.change(ui.byTestId('incoming-due') as HTMLSelectElement, '');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign')!.get('due'), null);

    const region = ui.all('select').find((s) => s.closest('label')?.textContent?.startsWith('Region')) as HTMLSelectElement;
    await ui.change(region, 'LOCAL');
    q = lastGet(calls, '/api/quotation-flow/technical-office/assign')!;
    assert.equal(q.get('region'), 'LOCAL');
    assert.match(ui.byTestId('incoming-title').textContent || '', /^Released this month/);
  });

  it('Incoming: Open goes to the quotation or the VIP build page; Take takes the Sales quotation', async () => {
    const { ui, calls } = await start(<TechnicalOfficeIncomingPage />, '/internal/technical-office?tab=incoming');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 3, 'the rows');
    const [sales, mine, vip] = ui.all('[data-testid="assign-row"]');
    // The buttons follow the path rules: the box row is taken or assigned, the manager's own is delegated, VIP is assigned.
    assert.ok(ui.button(/^Take Q26-00042$/, sales) && ui.button(/^Assign Q26-00042$/, sales));
    assert.throws(() => ui.button(/^Delegate Q26-00042$/, sales));
    assert.ok(ui.button(/^Delegate Q26-00043$/, mine));
    assert.throws(() => ui.button(/^Take Q26-00043$/, mine));
    assert.throws(() => ui.button(/^Take INQ26-00900$/, vip));

    const before = calls.filter((c) => c.url.includes('/technical-office/assign?')).length;
    await ui.click(ui.button(/^Take Q26-00042$/, sales));
    await ui.waitFor(() => actions.length === 1, 'the Take call');
    assert.deepEqual(actions[0], { inquiryId: 'inq-1', body: { action: 'take' } });
    await ui.waitFor(() => ui.all('[role="status"]').some((s) => /You took Q26-00042/.test(s.textContent || '')), 'the notice');
    assert.ok(calls.filter((c) => c.url.includes('/technical-office/assign?')).length > before, 'the list reloads');

    await ui.click(ui.button(/^Open INQ26-00900$/, ui.all('[data-testid="assign-row"]')[2]));
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/inq-9');
  });

  it('Incoming: Open on a Sales row opens its Technical Office page', async () => {
    const { ui } = await start(<TechnicalOfficeIncomingPage />, '/internal/technical-office?tab=incoming');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 3, 'the rows');
    await ui.click(ui.button(/^Open Q26-00042$/, ui.all('[data-testid="assign-row"]')[0]));
    assert.equal(ui.where.path, '/internal/technical-office/quotations/inq-1');
  });

  it('Incoming: Assign picks an engineer (the team suggestion first); Delegate hands the manager\'s own quotation on', async () => {
    const { ui } = await start(<TechnicalOfficeIncomingPage />, '/internal/technical-office?tab=incoming');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 3, 'the rows');
    await ui.click(ui.button(/^Assign Q26-00042$/, ui.all('[data-testid="assign-row"]')[0]));
    assert.equal(ui.where.path, '/internal/technical-office', 'Assign does not open the row');
    const choices = ui.all('[data-testid="assign-engineer-choice"]').map((l) => l.textContent || '');
    assert.match(choices[0], /Hana Engineer.*Suggested/);
    await ui.click(ui.byTestId('assign-confirm'));
    await ui.waitFor(() => actions.length === 1, 'the Assign call');
    assert.deepEqual(actions[0], { inquiryId: 'inq-1', body: { action: 'assign', targetUserId: 'e2' } });
    await ui.waitFor(() => ui.all('[role="status"]').some((s) => /Q26-00042 is assigned to Hana Engineer/.test(s.textContent || '')), 'the notice');

    await ui.click(ui.button(/^Delegate Q26-00043$/, ui.all('[data-testid="assign-row"]')[1]));
    await ui.waitFor(() => ui.all('option').some((o) => o.textContent?.includes('Hana Engineer')), 'the Delegate list');
    const pick = ui.all('select').find((s) => Array.from((s as HTMLSelectElement).options).some((o) => o.value === 'e2')) as HTMLSelectElement;
    await ui.change(pick, 'e2');
    await ui.click(ui.byTestId('flow-action-confirm'));
    await ui.waitFor(() => actions.length === 2, 'the Delegate call');
    assert.equal(actions[1].inquiryId, 'inq-2');
    assert.deepEqual([(actions[1].body as { action: string }).action, (actions[1].body as { targetUserId: string }).targetUserId], ['delegate', 'e2']);
    await ui.waitFor(() => ui.all('[role="status"]').some((s) => /Q26-00043 is delegated/.test(s.textContent || '')), 'the notice');
  });

  it('The page: the manager has Dashboard and Incoming, lands on the Dashboard and switches with the tabs', async () => {
    const { ui } = await start(<TechnicalOffice />, '/internal/technical-office');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-manager-dashboard"]')), 'the Dashboard');
    assert.deepEqual(toTabs(ui.host), ['Dashboard', 'Incoming']);
    await ui.click(ui.button('Incoming'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-incoming-page"]')), 'the Incoming page');
    assert.equal(new URLSearchParams(ui.where.search).get('tab'), 'incoming');
    // A Dashboard card opens Incoming afresh with its filter, even with Incoming open.
    await ui.click(ui.button('Dashboard'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="manager-cards"]')), 'the cards');
    await ui.click(ui.card('Late'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-incoming-page"]')), 'the Incoming page');
    assert.match(ui.byTestId('incoming-title').textContent || '', /^All open · Late/);
  });

  it('The page: old Assign and Live dashboard links open the new pages with the same filters', async () => {
    const cases: Array<[string, string, Record<string, string>]> = [
      ['/internal/technical-office?tab=quotations&view=late&source=VIP', 'to-incoming-page', { tab: 'incoming', view: 'open', due: 'late', source: 'VIP' }],
      ['/internal/technical-office?tab=quotations-live', 'to-manager-dashboard', { tab: 'manager-dashboard' }],
      ['/internal/technical-office?tab=quotations-live&card=inBox', 'to-incoming-page', { tab: 'incoming', view: 'unassigned' }],
      ['/internal/technical-office?tab=quotations-live&follow=engineer:e1', 'to-incoming-page', { tab: 'incoming', view: 'open', engineer: 'e1' }],
      ['/internal/technical-office?tab=dashboard', 'to-manager-dashboard', { tab: 'dashboard' }],
    ];
    for (const [url, page, query] of cases) {
      const { ui } = await start(<TechnicalOffice />, url);
      await ui.waitFor(() => Boolean(ui.host.querySelector(`[data-testid="${page}"]`)), `${url} opens ${page}`);
      assert.deepEqual(search(ui.where.search), query, url);
      await ui.unmount();
      env?.restore();
      env = null;
    }
    ui = null;
  });
});
