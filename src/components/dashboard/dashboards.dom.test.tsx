/**
 * WP-F, pressed in a real DOM (jsdom) with a mocked server: the engineer box cards (items 15, 17), the
 * manager's Incoming page with Sales quotations and VIP requests together (items 1, 19, 34; R3), the team
 * follow-up page (32), the read-only company overview
 * (30) and the Sales dashboard's charts (18). Every card and row opens the list it counts (31).
 */
import { afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from './domTestHarness';
import { TechnicalOfficeQuotationBox } from '../quotation-flow/TechnicalOfficeQuotationBox';
import { TeamFollowUpPage } from './TeamFollowUpPage';
import { SalesDashboard } from './SalesDashboard';
import { InternalDashboard } from '../internal/InternalDashboard';
import { EngineerHomePanel } from '../home/EngineerHomePanel';

const NOW = new Date().toISOString();

const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { technicalOffice: true } };
const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };

const flowRow = (over: Record<string, unknown> = {}) => ({
  inquiryId: 'inq-1',
  inquiryNumber: 'Q26-00042',
  versionNo: 1,
  isUpdate: false,
  customerName: 'Nile Contracting',
  projectName: 'Substation 4',
  customerReference: null,
  lineCount: 3,
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'TECHNICAL_OFFICE',
  stageLabel: 'Technical Office',
  toStatus: 'IN_BOX',
  toStatusLabel: 'In the box',
  whereNow: 'Technical Office box',
  holderUserId: null,
  holderName: null,
  engineerName: null,
  trxDate: NOW,
  attachmentCount: 0,
  salesUserName: 'Sara',
  stageEnteredAt: NOW,
  lastComment: null,
  lastAction: 'send_to_technical_office',
  lastActionAt: NOW,
  releasedAt: null,
  counters: {
    totalWorkingDays: 1,
    technicalOfficeWorkingDays: 0.5,
    technicalOfficeDueDays: 3,
    technicalOfficeTone: 'ON_TIME',
    departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0.5, PROCUREMENT: 0, COSTING: 0 },
    holdWorkingDays: 0,
  },
  ...over,
});

const engineerStats = {
  inBox: 4,
  urgentInBox: 1,
  myWork: 2,
  mineInProgress: 2,
  mineOnHold: 0,
  mineAtProcurement: 0,
  onHold: 1,
  late: 3,
  mineLate: 1,
  releasedToday: 1,
  returnedToday: 0,
  rejectedToday: 0,
  doneToday: 1,
  doneThisWeek: 5,
  mineNearLimit: 1,
  myOldest: { inquiryId: 'inq-7', number: 'Q26-00007', days: 2.5 },
  myVipRequests: 2,
};

const options = {
  salesAgents: [{ id: 's1', name: 'Sara Sales' }],
  engineers: [
    { id: 'e1', name: 'Omar Engineer', marketRegion: 'LOCAL', teamName: 'Local' },
    { id: 'e2', name: 'Hana Engineer', marketRegion: 'EXPORT_EUROPE', teamName: 'Export Europe' },
  ],
};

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
  },
  engineers: [
    { id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 3, late: 1 },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 0 },
    { id: 'e3', name: 'Tarek No Team', teamName: null, marketRegion: null, open: 0, late: 0 },
    { id: 'e4', name: 'Eva Europe', teamName: 'Export Europe', marketRegion: 'EXPORT_EUROPE', open: 0, late: 0 },
    { id: 'm1', name: 'Mona Manager', teamName: 'Local', marketRegion: 'LOCAL', isManager: true, open: 0, late: 0 },
  ],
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

const output = { released: 1, returned: 0, rejected: 0, finished: 1 };
const followUp = (scope: string, id: string | null) => ({
  scope,
  id,
  label: scope === 'office' ? 'Whole office' : scope === 'engineer' ? (id === 'e2' ? 'Hana Engineer' : 'Omar Engineer') : 'Local',
  generatedAt: NOW,
  today: NOW.slice(0, 10),
  weekStart: NOW.slice(0, 10),
  monthStart: NOW.slice(0, 10),
  limited: false,
  people: [],
  now: { open: 4, inProgress: 2, onHold: 1, atProcurement: 0, inBox: 1, late: 1, nearLimit: 1, vipOpen: 1, oldest: [] },
  output: { today: output, week: output, month: output, trend: [{ day: NOW.slice(0, 10), total: 1 }] },
  time: { avgHoursToTake: 0.5, avgWorkingDaysPerQuotation: 1.4, avgWorkingHoursPerCable: 27.6, holdHoursThisWeek: 3 },
  quality: { rightFirstTimePct: 80, releasedMonth: 4, cameBack: 1, returnedToSales: 1, rejected: 0, versionsPerQuotation: 1.2 },
  sla: { onTimePct: 75, latePct: 25, finishedMonth: 4, lateNow: 1, nearLimitNow: 1 },
  reuse: { cables: 4, matched: 2, built: 2, reusePct: 50 },
  load: {
    averageOpen: 2,
    rows:
      scope === 'engineer'
        ? []
        : [
            { id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 3, late: 1, nearLimit: 1, finishedWeek: 2, finishedMonth: 4, avgWorkingDays: 1.4, onTimePct: 75, rightFirstTimePct: 80, state: 'overloaded' },
            { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 0, nearLimit: 0, finishedWeek: 1, finishedMonth: 2, avgWorkingDays: 1.1, onTimePct: 100, rightFirstTimePct: 100, state: 'room' },
          ],
    next: { id: 'e2', name: 'Hana Engineer', open: 1 },
  },
  teams: [{ region: 'LOCAL', label: 'Local', engineers: 2, open: 4, late: 1, finishedMonth: 6, onTimePct: 75, avgWorkingDays: 1.3, rightFirstTimePct: 80 }],
});

const regionCounts = { new: 1, updates: 0, done: 1 };
const managerDashboard = {
  generatedAt: NOW,
  receivedToday: 3,
  workedOnToday: 2,
  finishedToday: 1,
  releasedToday: 1,
  returnedToday: 0,
  rejectedToday: 0,
  completionPercent: 33,
  finishedOfReceivedToday: 1,
  receivedByRegion: { LOCAL: regionCounts, EXPORT_EUROPE: regionCounts, EXPORT_AFRICA: regionCounts },
  newToday: 3,
  updatesToday: 0,
  openTotal: 5,
  status: { inBox: 2, inProgress: 2, onHold: 1, atProcurement: 0, returnedToSales: 0, releasedToday: 1, rejectedToday: 0, urgentOpen: 0, late: 1, nearLimit: 1 },
  teams: [{ marketRegion: 'LOCAL', label: 'Local', inBox: 2, engineers: [] }],
  engineers: [],
};
const insights = {
  generatedAt: NOW,
  attention: [{ key: 'vipLate', label: 'VIP requests over 24 hours', detail: 'Assign or chase them', count: 1, tone: 'critical', target: { screen: 'assign', view: 'late', source: 'VIP' } }],
  forecast: { workingDay: true, hoursElapsed: 3, hoursLeft: 5, pacePerHour: 0.3, receivedToday: 3, finishedOfReceivedToday: 1, projectedOfReceivedToday: 2, projectedFinishedToday: 2, projectedLeftOpen: 1 },
  bottleneck: { days: 30, measured: 4, departments: [{ department: 'TECHNICAL_OFFICE', label: 'Technical Office', waitingNow: 5, avgWaitNowDays: 1, maxWaitNowDays: 3, avgDaysPerQuotation: 1.4 }], slowest: 'TECHNICAL_OFFICE' },
  vip: { open: 2, cables: 3, unassigned: 1, late: 1, doneToday: 0 },
};

const where = (key: string, label: string, count: number) => ({ key, label, count });
const salesDashboard = {
  generatedAt: NOW,
  scope: 'team',
  noRegionAssigned: false,
  totals: { open: 6, drafts: 1, waitingOnSales: 1, waitingForMyApproval: 0, priced: 2, atTechnicalOffice: 3, atCosting: 1, sentMonth: 7, avgTurnaroundDays: 2.1, turnaroundMeasured: 5 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 3), where('COSTING', 'Costing', 1), where('RETURNED', 'Returned to Sales', 1), where('PRICED', 'Priced', 2)],
  byRegion: [{ region: 'LOCAL', label: 'Local', counts: { DRAFT: 1, TECHNICAL_OFFICE: 3, PROCUREMENT: 0, COSTING: 1, RETURNED: 1, PRICED: 2, REJECTED: 0 }, open: 5 }],
  trend: [{ day: NOW.slice(0, 10), total: 2 }],
  oldest: [{ inquiryId: 'inq-3', number: 'Q26-00003', customerName: 'Delta Build', whereNow: 'Technical Office', days: 4 }],
  customers: [{ name: 'Delta Build', quotations: 3 }],
  reps: [{ id: 's1', name: 'Sara Sales', open: 6, waitingOnSales: 1, priced: 2, sentMonth: 7 }],
  attention: [{ key: 'RETURNED', label: 'Returned to you', detail: 'Change and send again', count: 1, tone: 'warning' }],
};
const noRegionSalesDashboard = {
  generatedAt: NOW,
  scope: 'team',
  noRegionAssigned: true,
  totals: { open: 0, drafts: 0, waitingOnSales: 0, waitingForMyApproval: 0, priced: 0, atTechnicalOffice: 0, atCosting: 0, sentMonth: 0, avgTurnaroundDays: null, turnaroundMeasured: 0 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 0), where('COSTING', 'Costing', 0), where('RETURNED', 'Returned to Sales', 0), where('PRICED', 'Priced', 0)],
  byRegion: [],
  trend: [],
  oldest: [],
  customers: [],
  reps: [],
  attention: [],
};
let salesDashboardOverride: Record<string, unknown> | null = null;

const overview = {
  generatedAt: NOW,
  attention: [
    { key: 'officeLate', label: 'Late at the Technical Office', detail: 'Over 3 working days', count: 1, tone: 'critical', section: 'technicalOffice', card: 'late' },
    { key: 'waitingOnSales', label: 'Waiting on Sales', detail: 'Returned for changes', count: 2, tone: 'info', section: 'sales', card: 'returned' },
  ],
  flow: [
    { key: 'sales', label: 'With Sales', value: 2, groups: ['DRAFT', 'RETURNED'] },
    { key: 'technicalOffice', label: 'Technical Office', value: 3, groups: ['TECHNICAL_OFFICE'] },
  ],
  sections: [
    { key: 'technicalOffice', label: 'Technical Office', cards: [{ key: 'inBox', label: 'In the box', value: 3 }, { key: 'late', label: 'Late', value: 1, tone: 'critical' }] },
    { key: 'costing', label: 'Costing', cards: [{ key: 'box', label: 'In the Costing box', value: 2 }] },
  ],
};

const assigned: string[] = [];
/** Set for a Section Head: the own team's figures the server adds. */
let sectionHead: { teamOpen: number; cablesWaiting: number; note: string | null } | null = null;
const vipAssigned: string[] = [];
let vipOverride: Record<string, unknown> = {};
function route(call: FetchCall) {
  const u = new URL(call.url, 'http://localhost');
  const p = u.pathname;
  if (p === '/api/quotation-flow/technical-office/dashboard') return { body: { ...engineerStats, ...(sectionHead ? { sectionHead } : {}) } };
  if (p === '/api/quotation-flow/technical-office/filter-options') return { body: options };
  if (p === '/api/quotation-flow/technical-office/quotations') return { body: { page: 1, pageSize: 25, total: 1, rows: [flowRow(sectionHead ? { canAssign: true } : {})] } };
  if (p === '/api/quotation-flow/technical-office/assign/summary') return { body: assignSummary };
  if (p === '/api/quotation-flow/technical-office/assign') {
    // A deep page: the server serves its last page and says so (maxPage); the screen shows that page.
    if (u.searchParams.get('view') === 'open' && u.searchParams.get('source') === 'SALES' && !u.searchParams.get('holder'))
      return { body: { page: 2, pageSize: 25, total: 900, maxPage: 2, view: 'open', rows: [assignRow('SALES')] } };
    return { body: { page: 1, pageSize: 25, total: 2, maxPage: 21, view: u.searchParams.get('view') || 'unassigned', rows: [assignRow('SALES'), assignRow('VIP', vipOverride)] } };
  }
  if (call.method === 'POST' && p.startsWith('/api/custom-cable-requests/')) {
    const id = p.split('/')[3];
    vipAssigned.push(id);
    if (id === 'tcr-2') return { status: 409, body: { error: 'A request in state CABLE_CREATED cannot be assigned.' } };
    return { body: { request: { id } } };
  }
  if (p === '/api/quotation-flow/technical-office/follow-up') return { body: { ...followUp(u.searchParams.get('scope') || 'office', u.searchParams.get('id') ?? (sectionHead ? 'LOCAL' : null)), ...(sectionHead ? { ownRegions: ['LOCAL'] } : {}) } };
  if (p === '/api/quotation-flow/technical-office/manager-dashboard') return { body: managerDashboard };
  if (p === '/api/quotation-flow/technical-office/manager-insights') return { body: insights };
  if (p === '/api/quotation-flow/sales/dashboard') return { body: salesDashboardOverride ?? salesDashboard };
  if (p === '/api/admin/platform/dashboard/overview') return { body: { overview } };
  if (call.method === 'POST' && p === '/api/quotation-flow/quotations/inq-1/actions') {
    assigned.push(JSON.stringify(call.body));
    return { body: { ok: true } };
  }
  return undefined;
}

const lastGet = (calls: FetchCall[], path: string) => {
  const hit = [...calls].reverse().find((c) => c.method === 'GET' && c.url.startsWith(path));
  return hit ? new URL(hit.url, 'http://localhost').searchParams : null;
};

describe('WP-F dashboards in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const start = async (user: TestUser, element: React.ReactElement, url: string) => {
    env = installDom(user, route);
    ui = await mount(element, url);
    return { ui, calls: env.calls };
  };
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  });
  before(() => {
    assigned.length = 0;
  });
  afterEach(() => {
    salesDashboardOverride = null;
    sectionHead = null;
  });

  it('engineer box: the cards are the filter, Done today is a card, and the at-a-glance line opens my follow-up (items 15, 17)', async () => {
    const { ui, calls } = await start(engineer, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.text().includes('Done this week'), 'the engineer counts');
    // R13-3 added the Shared Box / Tracking tabs; the old Box / My work / All / Done tabs stay gone.
    const tabNames = ui.all('[role="tab"]').map((t) => t.textContent?.trim());
    assert.deepEqual(tabNames.filter((n) => n && !['Shared Box', 'Tracking'].includes(n)), [], 'no Box / My work / All / Done tabs');
    assert.match(ui.byTestId('to-at-a-glance').textContent || '', /Done this week: 5/);
    assert.match(ui.byTestId('to-at-a-glance').textContent || '', /Q26-00007/);

    await ui.click(ui.card('Late (over 3 days)'));
    let q = lastGet(calls, '/api/quotation-flow/technical-office/quotations')!;
    assert.deepEqual([q.get('scope'), q.get('lateOnly')], ['all', 'true']);
    assert.match(ui.byTestId('to-box-title').textContent || '', /^Late/);

    await ui.click(ui.card('Done today (mine)'));
    q = lastGet(calls, '/api/quotation-flow/technical-office/quotations')!;
    assert.equal(q.get('scope'), 'done_today');

    await ui.click(ui.card('Mine close to the limit'));
    q = lastGet(calls, '/api/quotation-flow/technical-office/quotations')!;
    assert.deepEqual([q.get('scope'), q.get('nearOnly')], ['mine', 'true']);

    await ui.click(ui.button('My follow-up'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="team-follow-up"]')), 'the follow-up page');
    const f = lastGet(calls, '/api/quotation-flow/technical-office/follow-up')!;
    assert.deepEqual([f.get('scope'), f.get('id')], ['engineer', 'e1']);
    assert.equal(ui.where.search.includes('follow=me'), true);
  });

  it('manager Incoming page: Sales and VIP rows together, Status and Due filter, rows open, Assign from the row (items 1, 19, 34; R3)', async () => {
    const { ui, calls } = await start(manager, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 2, 'the Incoming rows');
    assert.deepEqual(ui.all('[role="tab"]').map((t) => t.textContent?.trim()).filter((n) => n && !['Shared Box', 'Tracking'].includes(n)), []);
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign?')!.get('view'), 'open');

    await ui.change(ui.byTestId('incoming-due') as HTMLSelectElement, 'late');
    assert.deepEqual([lastGet(calls, '/api/quotation-flow/technical-office/assign?')!.get('view'), lastGet(calls, '/api/quotation-flow/technical-office/assign?')!.get('due')], ['open', 'late']);
    assert.match(ui.byTestId('incoming-title').textContent || '', /^All open · Late/);

    await ui.click(ui.button('VIP requests'));
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/assign?')!.get('source'), 'VIP');

    // Every dropdown is filled: the Sales agent list comes from the filter options.
    await ui.click(ui.button(/More filters/));
    assert.ok(ui.all('option').some((o) => o.textContent === 'Sara Sales'), 'Sales agent list is filled');
    assert.ok(ui.all('option').some((o) => o.textContent?.includes('Hana Engineer')), 'Engineer list is filled');

    // A row opens its page: the VIP row the build page of its inquiry (review fx-4 #14).
    const vipRow = ui.all('[data-testid="assign-row"]')[1];
    await ui.click(vipRow.querySelector('td') as HTMLElement);
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/inq-9');
  });

  it('manager Incoming: the Assign button on a Sales row assigns to the chosen engineer', async () => {
    const { ui } = await start(manager, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 2, 'the Incoming rows');
    const salesRow = ui.all('[data-testid="assign-row"]')[0];
    await ui.click(ui.button(/^Assign/, salesRow));
    assert.equal(ui.where.path, '/internal/technical-office', 'pressing Assign does not open the row');
    const radios = ui.all('input[type="radio"]');
    assert.ok(radios.length >= 2, 'one choice per engineer');
    // Only the row's region team is suggested; everyone else is listed under "Other engineers".
    const choices = ui.all('[data-testid="assign-engineer-choice"]').map((l) => l.textContent || '');
    assert.deepEqual(
      choices.map((t) => t.split(' ')[0]),
      ['Hana', 'Omar', 'Eva', 'Tarek', 'Mona'],
    );
    assert.deepEqual(choices.filter((t) => t.includes('Suggested')).map((t) => t.split(' ')[0]), ['Hana']);
    assert.equal(ui.byTestId('assign-other-engineers').textContent?.trim(), 'Other engineers');
    const hana = radios.find((r) => r.closest('label')?.textContent?.includes('Hana Engineer'))!;
    await ui.click(hana);
    await ui.click(ui.byTestId('assign-confirm'));
    await ui.waitFor(() => assigned.length > 0, 'the assign call');
    assert.deepEqual(JSON.parse(assigned[assigned.length - 1]), { action: 'assign', targetUserId: 'e2' });
  });

  it('team follow-up: the whole office page opens a team (item 32)', async () => {
    const { ui, calls } = await start(manager, <TeamFollowUpPage scope="office" />, '/internal/technical-office?tab=manager-dashboard&follow=office');
    await ui.waitFor(() => ui.all('button[aria-pressed]').some((b) => b.textContent?.trim() === 'Local'), 'the teams');
    await ui.click(ui.all('button[aria-pressed]').find((b) => b.textContent?.trim() === 'Local')!);
    await ui.waitFor(() => lastGet(calls, '/api/quotation-flow/technical-office/follow-up')!.get('scope') === 'team', 'the team');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/follow-up')!.get('id'), 'LOCAL');
  });

  it('team follow-up: clicking an engineer opens their page; Back returns (item 32)', async () => {
    const { ui, calls } = await start(manager, <TeamFollowUpPage scope="office" />, '/internal/technical-office?tab=manager-dashboard&follow=office');
    await ui.waitFor(() => ui.all('[data-testid="follow-engineer-row"]').length === 2, 'the engineer rows');
    await ui.click(ui.button('Hana Engineer', ui.all('[data-testid="follow-engineer-row"]')[1]));
    await ui.waitFor(() => ui.byTestId('follow-title').textContent === 'Hana Engineer', 'the engineer page');
    const f = lastGet(calls, '/api/quotation-flow/technical-office/follow-up')!;
    assert.deepEqual([f.get('scope'), f.get('id')], ['engineer', 'e2']);
    await ui.click(ui.button('Back'));
    await ui.waitFor(() => ui.byTestId('follow-title').textContent === 'Whole office', 'back to the office');
  });



  it('company overview: read-only, cards link only where the reader may go (item 30)', async () => {
    const { ui } = await start(engineer, <InternalDashboard />, '/internal');
    await ui.waitFor(() => ui.text().includes('In the Costing box'), 'the overview');
    assert.ok(!/New Quotation|Quotations$/m.test(ui.all('button').map((b) => b.textContent).join('\n')), 'no action buttons');
    assert.match(ui.byTestId('overview-technicalOffice').textContent || '', /Needs attention/);
    assert.equal(ui.byTestId('overview-costing').querySelectorAll('button').length, 0, 'no Costing permission, no link');
    // The strip shows every item; an engineer has no Assign screen and no Sales list, so nothing is a link.
    assert.equal(ui.byTestId('attention-officeLate').tagName, 'SPAN');
    assert.equal(ui.byTestId('attention-waitingOnSales').tagName, 'SPAN');
    // The approved look draws a department's counts as lines of one card, each line a button.
    await ui.click(ui.button(/^In the box/, ui.byTestId('overview-technicalOffice')));
    assert.equal(ui.where.path, '/internal/technical-office');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'quotations', card: 'inBox' });
  });

  it('company overview: the needs-attention strip and the flow bars open their lists (review fx-4 #5, #18)', async () => {
    const boss: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER', 'SALES_MANAGER'], permissions: { technicalOffice: true, salesQuotations: true } };
    const { ui } = await start(boss, <InternalDashboard />, '/internal');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="attention-officeLate"]')), 'the attention strip');
    await ui.click(ui.byTestId('attention-officeLate'));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'incoming', view: 'open', due: 'late', source: 'SALES' });
    await ui.click(ui.byTestId('attention-waitingOnSales'));
    assert.equal(ui.where.path, '/internal/quotations');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'technical_path', whereNow: 'RETURNED', scope: 'all' });
    await ui.click(ui.button(/With Sales: 2/, ui.byTestId('overview-flow')));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'technical_path', whereNow: 'DRAFT,RETURNED', scope: 'all' });
  });

  it('Sales dashboard: a chart bar and a card open the Sales list filtered (item 18)', async () => {
    const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
    const { ui } = await start(sales, <SalesDashboard />, '/internal');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-where-now"]')), 'the charts');
    assert.ok(!ui.all('button').some((b) => /New Quotation/.test(b.textContent || '')), 'no New Quotation button');
    await ui.click(ui.button(/Costing: 1\. Show the list/, ui.byTestId('sales-where-now')));
    assert.equal(ui.where.path, '/internal/quotations');
    let p = new URLSearchParams(ui.where.search);
    // The bar opens exactly the group it counts (review fx-4 #1).
    assert.deepEqual([p.get('tab'), p.get('whereNow'), p.get('scope'), p.get('status')], ['technical_path', 'COSTING', 'all', null]);
    await ui.click(ui.card('Waiting on Sales'));
    p = new URLSearchParams(ui.where.search);
    assert.equal(p.get('whereNow'), 'RETURNED');
    assert.ok(ui.host.querySelector('[data-testid="sales-reps"]'), 'the team table for a Sales manager');
  });
  it('Sales dashboard: a manager with no region assigned and no Head of Sales flag sees the empty-state message, not zero-value cards (D8)', async () => {
    salesDashboardOverride = noRegionSalesDashboard;
    const sales: TestUser = { id: 'm2', fullName: 'No Region Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
    const { ui } = await start(sales, <SalesDashboard />, '/internal');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-no-region"]')), 'the empty-state message');
    assert.equal(ui.byTestId('sales-no-region').textContent?.trim(), 'No region is assigned to you yet.');
    assert.equal(ui.all('[data-testid="sales-cards"]').length, 0, 'no stat cards are shown instead');
  });
  it('manager Incoming: a VIP row assigns only the cables the workflow allows, and a partial result says which did not move (review fx-4 #2)', async () => {
    vipOverride = { requestIds: ['tcr-1', 'tcr-2', 'tcr-3'], requestNumbers: ['TCR-1', 'TCR-2', 'TCR-3'], assignableRequestIds: ['tcr-1', 'tcr-2'] };
    vipAssigned.length = 0;
    try {
      const { ui } = await start(manager, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
      await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 2, 'the Incoming rows');
      await ui.click(ui.button(/^Assign/, ui.all('[data-testid="assign-row"]')[1]));
      const hana = ui.all('input[type="radio"]').find((r) => r.closest('label')?.textContent?.includes('Hana Engineer'))!;
      await ui.click(hana);
      await ui.click(ui.byTestId('assign-confirm'));
      await ui.waitFor(() => ui.all('[role="alert"]').some((a) => /Assigned 1 of 2/.test(a.textContent || '')), 'the partial result');
      assert.deepEqual(vipAssigned, ['tcr-1', 'tcr-2'], 'the built cable (tcr-3) is not sent to assign');
      assert.match(ui.all('[role="alert"]').map((a) => a.textContent).join(' '), /Not assigned: TCR-2/);
    } finally {
      vipOverride = {};
    }
  });

  it('manager Incoming: past the deepest page the screen shows the page the server served and asks to narrow the filter (review fx-4 #7)', async () => {
    const { ui } = await start(manager, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations&view=open&source=SALES');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="pager-narrow"]')), 'the narrow-the-filter note');
    assert.match(ui.byTestId('pager-narrow').textContent || '', /first 2 pages/);
  });

  it('manager Incoming: a follow-up or attention link\'s holder and "sent before" filters are sent and can be cleared (review fx-4 #4, #8)', async () => {
    const { ui, calls } = await start(manager, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations&view=unassigned&source=SALES&holder=team:LOCAL&sentBefore=2026-12-17');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="assign-sent-before-filter"]')), 'the filter lines');
    let q = lastGet(calls, '/api/quotation-flow/technical-office/assign?')!;
    assert.deepEqual([q.get('holder'), q.get('sentBefore')], ['team:LOCAL', '2026-12-17']);
    assert.match(ui.byTestId('assign-holder-filter').textContent || '', /Held by the Local team/);
    await ui.click(ui.button('Clear', ui.byTestId('assign-sent-before-filter')));
    await ui.click(ui.button('Clear', ui.byTestId('assign-holder-filter')));
    q = lastGet(calls, '/api/quotation-flow/technical-office/assign?')!;
    assert.deepEqual([q.get('holder'), q.get('sentBefore')], [null, null]);
  });

  it('engineer: the needs-attention strip (on the home page) opens my late work, the near-limit card and my VIP requests (review fx-4 #5)', async () => {
    const home = await start(engineer, <EngineerHomePanel />, '/internal');
    await home.ui.waitFor(() => Boolean(home.ui.host.querySelector('[data-testid="attention-mineLate"]')), 'the attention strip');
    assert.ok(home.ui.host.querySelector('[data-testid="attention-mineNearLimit"]'));
    await home.ui.click(home.ui.byTestId('attention-mineLate'));
    const late = home.ui.where.path + home.ui.where.search;
    await home.ui.unmount();
    env?.restore();
    // The box at the address the strip opened asks the server for my late work.
    const box = await start(engineer, <TechnicalOfficeQuotationBox />, late);
    await box.ui.waitFor(() => Boolean(lastGet(box.calls, '/api/quotation-flow/technical-office/quotations')), 'the list');
    const q = lastGet(box.calls, '/api/quotation-flow/technical-office/quotations')!;
    assert.deepEqual([q.get('lateOnly'), q.get('engineerId')], ['true', 'e1']);
    await box.ui.unmount();
    env?.restore();
    const again = await start(engineer, <EngineerHomePanel />, '/internal');
    await again.ui.waitFor(() => Boolean(again.ui.host.querySelector('[data-testid="attention-myVip"]')), 'the VIP line');
    await again.ui.click(again.ui.byTestId('attention-myVip'));
    assert.equal(again.ui.where.path, '/internal/technical-office/vip-cables');
  });

  it('engineer box: the near-limit and late cards open their lists, and the VIP requests with me open from the box', async () => {
    const { ui, calls } = await start(engineer, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.text().includes('VIP cable requests with me'), 'the at-a-glance card');
    await ui.click(ui.card('Mine close to the limit'));
    await ui.waitFor(() => ui.byTestId('to-box-title').textContent?.startsWith('Mine close to the limit') === true, 'near-limit list');
    await ui.click(ui.card('Late (over 3 days)'));
    await ui.waitFor(() => ui.byTestId('to-box-title').textContent?.startsWith('Late') === true, 'late list');
    assert.ok(lastGet(calls, '/api/quotation-flow/technical-office/quotations'));
    const vip = [...ui.byTestId('to-at-a-glance').querySelectorAll('p')].find((p) => /VIP cable requests with me/.test(p.textContent || ''))!;
    assert.match(vip.textContent || '', /with me:\s*2/);
    await ui.click(vip.querySelector('button') as HTMLElement);
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables');
  });

  it('Section Head: a card for the own team with its list and Assign, the cables that wait for a decision, and the follow-up of the own team only', async () => {
    sectionHead = { teamOpen: 6, cablesWaiting: 2, note: null };
    const { ui, calls } = await start(engineer, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => ui.text().includes('My team'), 'the team card');
    await ui.click(ui.card('My team'));
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/quotations')!.get('scope'), 'team');
    await ui.waitFor(() => ui.all('button').some((b) => b.textContent?.trim() === 'Assign'), 'Assign on a row of the team');
    assert.match(ui.byTestId('attention-cables').textContent || '', /2/);
    await ui.click(ui.byTestId('to-team-follow-up'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="team-follow-up"]')) && /Local/.test(ui.text()), 'the follow-up page');
    assert.equal(lastGet(calls, '/api/quotation-flow/technical-office/follow-up')!.get('scope'), 'team');
    const nav = ui.host.querySelector('[aria-label="Follow-up of"]')!.textContent || '';
    assert.deepEqual([/Local/.test(nav), /Whole office|Europe|Africa/.test(nav), /VIP requests/.test(ui.text())], [true, false, false]);
  });

  it('Section Head without a team: the card and the line say that an administrator has to set it; an engineer sees neither', async () => {
    sectionHead = { teamOpen: 0, cablesWaiting: 0, note: 'You are a Section Head without a Technical Office team. An administrator has to set your team in Administration, Organization.' };
    let page = await start(engineer, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await page.ui.waitFor(() => page.ui.text().includes('No team set'), 'the team card');
    assert.match(page.ui.byTestId('to-section-head-note').textContent || '', /administrator has to set your team/);
    assert.equal(page.ui.all('[data-testid="to-team-follow-up"]').length, 0);
    await page.ui.unmount();
    env!.restore();
    sectionHead = null;
    page = await start(engineer, <TechnicalOfficeQuotationBox />, '/internal/technical-office?tab=quotations');
    await page.ui.waitFor(() => page.ui.text().includes('Done this week'), 'the engineer counts');
    assert.doesNotMatch(page.ui.text(), /My team|Team follow-up/);
    assert.ok(!page.ui.all('button').some((b) => b.textContent?.trim() === 'Assign'));
  });

  it('team follow-up: the strip and the Now cards open Incoming filtered to what they count (review fx-4 #4, #5; R3)', async () => {
    const { ui } = await start(manager, <TeamFollowUpPage scope="team" id="LOCAL" />, '/internal/technical-office?tab=manager-dashboard&follow=team:LOCAL');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="attention-late"]')), 'the attention strip');
    await ui.click(ui.byTestId('attention-late'));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'incoming', view: 'open', due: 'late', source: 'SALES', holder: 'team:LOCAL' });
    await ui.click(ui.byTestId('attention-inBox'));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'incoming', view: 'unassigned', source: 'SALES', region: 'LOCAL' });
  });
});
