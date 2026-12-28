/**
 * R13-12 on the screen: the Technical Office manager's and the Sales manager's pilot dashboards (switch on), the
 * classic page when the switch is off, and every number opening its list. Mocked server, jsdom.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { TechnicalOfficeManagerDashboard } from './TechnicalOfficeManagerDashboard';
import { SalesDashboard } from '../dashboard/SalesDashboard';

const NOW = new Date().toISOString();
const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };
const salesManager: TestUser = { id: 'sm1', fullName: 'Sam Sales', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };

let switchOn = true;
const counts = (total: number) => ({ sales: total, vip: 0, total });
const summary = {
  generatedAt: NOW,
  cards: { open: counts(9), unassigned: counts(2), in_progress: counts(4), on_hold: counts(1), at_procurement: counts(1), near_limit: counts(1), late: counts(3), done_today: counts(2), released_week: counts(5), released_month: counts(9) },
  engineers: [],
};
const row = (label: string) => ({ region: null, label, received: 0, openNow: 0, inBox: 0, working: 0, finished: 0, released: 0, returned: 0, rejected: 0, onTime: 0, onTimePct: null });
const fig = { finished: 3, released: 2, avgWorkingDays: 1.5, onTimePct: 80 };
const overview = {
  generatedAt: NOW,
  period: 'week',
  periodStart: NOW.slice(0, 10),
  limited: false,
  regions: { rows: [], exportTotal: row('Export'), total: row('Total') },
  engineers: [
    { id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, open: 3, late: 2, vipOpen: 0, current: [], ...fig },
    { id: 'e2', name: 'Hana Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, open: 0, late: 0, vipOpen: 0, current: [], ...fig, finished: 0 },
  ],
  teams: [],
  total: { region: null, label: 'Total', engineers: 2, open: 3, late: 2, ...fig },
};
const insights = {
  generatedAt: NOW,
  attention: [],
  forecast: { workingDay: true, hoursElapsed: 1, hoursLeft: 7, pacePerHour: 0, receivedToday: 0, finishedOfReceivedToday: 0, projectedOfReceivedToday: 0, projectedFinishedToday: 0, projectedLeftOpen: 0 },
  bottleneck: { days: 30, measured: 1, departments: [{ department: 'COSTING', label: 'Costing', waitingNow: 4, avgWaitNowDays: 1, maxWaitNowDays: 2, avgDaysPerQuotation: 1 }], slowest: 'COSTING' },
  vip: { open: 0, cables: 0, unassigned: 0, late: 0, doneToday: 0 },
};
const open = (query: Record<string, string>) => ({ list: 'technical-office', query });
const pilotNumbers = {
  classifications: [
    { key: 'LOCAL', label: 'Local', total: { count: 5, open: open({ scope: 'tracking', classification: 'LOCAL' }) }, byStatus: [{ key: 'IN_BOX', label: 'In the box', count: 2, open: open({ scope: 'tracking', classification: 'LOCAL', status: 'IN_BOX' }) }, { key: 'IN_PROGRESS', label: 'In progress', count: 3, open: open({ scope: 'tracking', classification: 'LOCAL', status: 'IN_PROGRESS' }) }] },
    { key: 'EXPORT_EUROPE', label: 'Export Europe', total: { count: 1, open: open({ scope: 'tracking', classification: 'EXPORT_EUROPE' }) }, byStatus: [] },
    { key: 'EXPORT_AFRICA', label: 'Export Africa', total: { count: 0, open: open({ scope: 'tracking', classification: 'EXPORT_AFRICA' }) }, byStatus: [] },
    { key: 'NOT_SET', label: 'Region not set', total: { count: 0, open: open({ scope: 'tracking', classification: 'NOT_SET' }) }, byStatus: [] },
  ],
  owners: [
    { key: 'TECHNICAL_OFFICE', label: 'Technical Office', count: 4, open: open({ scope: 'tracking', owningDepartment: 'TECHNICAL_OFFICE' }) },
    { key: 'COSTING', label: 'Costing', count: 2, open: open({ scope: 'tracking', owningDepartment: 'COSTING' }) },
  ],
};
const where = (key: string, label: string, count: number) => ({ key, label, count });
const salesDashboard = {
  generatedAt: NOW,
  scope: 'team',
  noRegionAssigned: false,
  totals: { open: 6, drafts: 1, waitingOnSales: 1, waitingForMyApproval: 2, priced: 2, atTechnicalOffice: 3, atCosting: 1, sentMonth: 7, sentMonthFrom: NOW.slice(0, 10), avgTurnaroundDays: 2, turnaroundMeasured: 5 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 3), where('COSTING', 'Costing', 1), where('RETURNED', 'Returned to Sales', 1), where('PRICED', 'Priced', 2)],
  byRegion: [{ region: 'LOCAL', label: 'Local', counts: { DRAFT: 1, TECHNICAL_OFFICE: 3, PROCUREMENT: 0, COSTING: 1, RETURNED: 1, PRICED: 2, REJECTED: 0 }, open: 5 }],
  trend: [],
  oldest: [],
  customers: [],
  customersFrom: NOW.slice(0, 10),
  reps: [
    { id: 's1', name: 'Sara Sales', open: 6, waitingOnSales: 1, priced: 2, sentMonth: 7 },
    { id: 's2', name: 'Samir Sales', open: 2, waitingOnSales: 0, priced: 0, sentMonth: 1 },
  ],
  attention: [],
};

function route(call: FetchCall) {
  const p = new URL(call.url, 'http://localhost').pathname;
  if (p === '/api/admin/platform/ui-pilot-r13') return { body: { enabled: switchOn, mine: null, default: true } };
  if (p === '/api/quotation-flow/technical-office/assign/summary') return { body: summary };
  if (p === '/api/quotation-flow/technical-office/manager-overview') return { body: overview };
  if (p === '/api/quotation-flow/technical-office/manager-insights') return { body: insights };
  if (p === '/api/quotation-flow/technical-office/manager-dashboard') return { body: { generatedAt: NOW, openTotal: 9, receivedByRegion: {}, teams: [], engineers: [], status: {} } };
  if (p === '/api/quotation-flow/technical-office/manager-pilot') return { body: pilotNumbers };
  if (p === '/api/quotation-flow/counters') return { body: { audience: 'TECHNICAL_OFFICE', counters: [{ key: 'new', label: 'New inquiries', count: 2, open: open({ scope: 'box', counter: 'new' }) }] } };
  if (p === '/api/quotation-flow/sales/dashboard') return { body: salesDashboard };
  return undefined;
}

describe('R13-12 manager pilot dashboards, pressed in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
    switchOn = true;
  });
  const start = async (user: TestUser, element: React.ReactElement, url: string) => {
    env = installDom(user, route);
    ui = await mount(element, url);
    return ui;
  };

  it('TO manager: the hero, the four chips, workload by classification and where quotations are now show the server numbers', async () => {
    const page = await start(manager, <TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await page.waitFor(() => page.all('[data-testid="to-manager-pilot"]').length === 1 && page.text().includes('Workload by classification') && page.all('[data-testid="pilot-workload-LOCAL"]').length === 1, 'the pilot page');
    assert.match(page.byTestId('pilot-hero').textContent || '', /Open in Technical Office/);
    assert.match(page.byTestId('pilot-hero').textContent || '', /9/);
    assert.equal(page.all('[data-testid^="pilot-chip-"][data-testid$="-select"]').length, 4);
    assert.match(page.byTestId('pilot-workload-LOCAL').textContent || '', /Local\s*5/);
    assert.match(page.byTestId('pilot-owner-COSTING').textContent || '', /Costing\s*2/);
    assert.match(page.byTestId('pilot-wait').textContent || '', /Costing\s*4 waiting/);
  });

  it('TO manager: a chip filters the engineers table; each number has a button that opens its list', async () => {
    const page = await start(manager, <TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await page.waitFor(() => page.all('[data-testid="pilot-chip-late-select"]').length === 1, 'the chips');
    assert.ok(page.text().includes('Hana Engineer') && page.text().includes('Omar Engineer'));
    // The chips filter their own table; the performance fold below always lists everyone.
    const filtered = () => page.all('p').find((p) => /^Engineers/.test(p.textContent || ''))!.parentElement!.textContent || '';
    await page.click(page.byTestId('pilot-chip-late-select'));
    assert.match(filtered(), /^Engineers \(filtered: /);
    assert.ok(filtered().includes('Omar Engineer'));
    assert.ok(!filtered().includes('Hana Engineer'), 'only engineers with late work stay');
    await page.click(page.byTestId('pilot-chip-late-select'));
    assert.ok(filtered().includes('Hana Engineer'));
    await page.click(page.byTestId('pilot-chip-late-open'));
    assert.equal(page.where.path, '/internal/technical-office');
    assert.match(page.where.search, /tab=incoming/);
    assert.match(page.where.search, /due=late/);
  });

  it('TO manager: the numbers in Workload and Where now open the Tracking list with the same filter', async () => {
    const page = await start(manager, <TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await page.waitFor(() => page.all('[data-testid="pilot-workload-LOCAL"]').length === 1, 'workload');
    await page.click(page.button('In progress 3'));
    assert.equal(page.where.path, '/internal/technical-office');
    assert.match(page.where.search, /view=tracking/);
    assert.match(page.where.search, /classification=LOCAL/);
    assert.match(page.where.search, /status=IN_PROGRESS/);
  });

  it('negative: with the New design switch off, the manager sees the classic page, not the pilot', async () => {
    switchOn = false;
    const page = await start(manager, <TechnicalOfficeManagerDashboard />, '/internal/technical-office?tab=manager-dashboard');
    await page.waitFor(() => page.all('[data-testid="to-manager-dashboard"]').length === 1, 'the classic page');
    assert.equal(page.all('[data-testid="to-manager-pilot"]').length, 0);
  });

  it('Sales manager: hero "Open quotations in my regions", a card per region, reps table; chips open the Sales list', async () => {
    const page = await start(salesManager, <SalesDashboard />, '/internal/home');
    await page.waitFor(() => page.all('[data-testid="sales-manager-pilot"]').length === 1 && page.all('[data-testid="pilot-sales-hero"]').length === 1, 'the Sales pilot');
    assert.match(page.byTestId('pilot-sales-hero').textContent || '', /Open quotations in my regions/);
    assert.match(page.byTestId('pilot-sales-region-LOCAL').textContent || '', /5 open/);
    assert.match(page.byTestId('pilot-sales-chip-COSTING').textContent || '', /At Costing\s*1/);
    await page.click(page.byTestId('pilot-sales-chip-PRICED-select'));
    assert.ok(page.text().includes('Sara Sales') && !page.text().includes('Samir Sales'), 'the chip filters the reps');
    await page.click(page.byTestId('pilot-sales-chip-COSTING-open'));
    assert.equal(page.where.path, '/internal/quotations');
    assert.match(page.where.search, /whereNow=COSTING/);
  });

  it('Sales manager: the fourth chip is "Waiting for my approval" and opens that list', async () => {
    const page = await start(salesManager, <SalesDashboard />, '/internal/home');
    await page.waitFor(() => page.all('[data-testid="pilot-sales-chip-APPROVAL"]').length === 1, 'the approval chip');
    assert.equal(page.all('[data-testid^="pilot-sales-chip-"][data-testid$="-select"]').length, 4, 'four chips');
    assert.match(page.byTestId('pilot-sales-chip-APPROVAL').textContent || '', /Waiting for my approval\s*2/);
    assert.equal(page.all('[data-testid="pilot-sales-chip-RETURNED"]').length, 0, 'the returned chip is not one of the four');
    await page.click(page.byTestId('pilot-sales-chip-APPROVAL-open'));
    assert.equal(page.where.path, '/internal/quotations');
    const params = Object.fromEntries(new URLSearchParams(page.where.search));
    assert.equal(params.approval, '1');
    assert.equal(params.scope, 'all');
    assert.equal(params.whereNow, undefined, 'the list is the approval queue, not a where-now group');
  });

  it('negative: the Sales dashboard with the switch off is the classic one', async () => {
    switchOn = false;
    const page = await start(salesManager, <SalesDashboard />, '/internal/home');
    await page.waitFor(() => page.all('[data-testid="sales-dashboard"]').length === 1, 'classic');
    assert.equal(page.all('[data-testid="sales-manager-pilot"]').length, 0);
  });
});
