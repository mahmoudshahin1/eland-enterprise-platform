/**
 * R5, pressed in a real DOM (jsdom) with a mocked server: each role's one home page (/internal) puts its own work
 * first and every card, row and button opens the list or page it names. R13-1: the whole-company overview is for
 * management only (the system administrator, the Auditor and the Report viewer read it as the page, with no fold
 * for anyone else); every other role with a department section reads its own section from /dashboard/my-department.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { HomePage } from './HomePage';

const NOW = new Date().toISOString();

const user = (id: string, fullName: string, roles: string[], permissions: Record<string, boolean>): TestUser => ({ id, fullName, roles, permissions: { overview: true, ...permissions } });
const salesRep = user('s1', 'Sara Sales', ['SALES_REPRESENTATIVE'], { salesQuotations: true });
const salesManager = user('s2', 'Sami Manager', ['SALES_MANAGER'], { salesQuotations: true });
const engineer = user('e1', 'Omar Engineer', ['TECHNICAL_OFFICE_ENGINEER'], { technicalOffice: true });
const costing = user('c1', 'Cora Costing', ['COSTING_USER'], { costingPricing: true, masterData: true });
const procurement = user('p1', 'Paul Procurement', ['PROCUREMENT_USER'], {});
const planning = user('pl1', 'Pia Planning', ['PLANNING_USER'], { ordersProduction: true });
const finance = user('f1', 'Fady Finance', ['FINANCE_USER'], { financeCollections: true });
const auditor = user('a1', 'Ali Auditor', ['AUDITOR'], { userManagement: true });
const admin = user('ad1', 'Adam Admin', ['SYSTEM_ADMINISTRATOR'], { salesQuotations: true, technicalOffice: true, costingPricing: true });

const where = (key: string, label: string, count: number) => ({ key, label, count });
const salesDashboard = (scope: 'mine' | 'team') => ({
  generatedAt: NOW,
  scope,
  totals: { open: 6, drafts: 1, waitingOnSales: 1, priced: 2, atTechnicalOffice: 3, atCosting: 1, sentMonth: 7, avgTurnaroundDays: 2.1, turnaroundMeasured: 5 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 3), where('COSTING', 'Costing', 1)],
  byRegion: [],
  trend: [],
  oldest: [{ inquiryId: 'inq-3', number: 'Q26-00003', customerName: 'Delta Build', whereNow: 'Technical Office', days: 4 }],
  customers: [],
  reps: [],
  attention: [{ key: 'RETURNED', label: 'Returned to you', detail: 'Change and send again', count: 1, tone: 'warning' }],
});

const engineerStats = {
  inBox: 4, urgentInBox: 1, myWork: 2, mineInProgress: 2, mineOnHold: 0, mineAtProcurement: 0, onHold: 1, late: 3, mineLate: 1,
  releasedToday: 1, returnedToday: 0, rejectedToday: 0, doneToday: 1, doneThisWeek: 5, mineNearLimit: 1,
  myOldest: { inquiryId: 'inq-7', number: 'Q26-00007', days: 2.5 }, myVipRequests: 2,
};

const overview = {
  generatedAt: NOW,
  attention: [{ key: 'officeLate', label: 'Late at the Technical Office', detail: 'Over 3 working days', count: 1, tone: 'critical', section: 'technicalOffice', card: 'late' }],
  flow: [{ key: 'technicalOffice', label: 'Technical Office', value: 3, groups: ['TECHNICAL_OFFICE'] }],
  sections: [
    { key: 'technicalOffice', label: 'Technical Office', cards: [{ key: 'inBox', label: 'In the box', value: 3 }] },
    { key: 'procurement', label: 'Procurement', cards: [{ key: 'atProcurement', label: 'Waiting for an answer', value: 2 }, { key: 'answeredToday', label: 'Answered today', value: 1 }] },
    { key: 'costing', label: 'Costing', cards: [{ key: 'toPrice', label: 'To price', value: 4 }, { key: 'questions', label: 'Questions from Sales', value: 1 }, { key: 'pricedToday', label: 'Priced today', value: 2 }] },
    {
      key: 'orders',
      label: 'Orders',
      cards: [
        { key: 'poValidation', label: 'PO validation', value: 1 },
        { key: 'financialRelease', label: 'Financial release', value: 3 },
        { key: 'technicalRelease', label: 'Technical release', value: 0 },
        { key: 'released', label: 'Released to production', value: 5 },
      ],
    },
  ],
};

const row = (id: string, number: string, stageLabel: string, late?: { late: true; lateDepartment: string }) => ({
  ...late,
  inquiryId: id, inquiryNumber: number, versionNo: 1, isUpdate: false, customerName: 'Nile Contracting', projectName: null, customerReference: null,
  lineCount: 2, marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'COSTING', stageLabel, toStatus: 'RELEASED',
  toStatusLabel: 'Released', whereNow: stageLabel, holderUserId: null, holderName: null, salesUserName: 'Sara', stageEnteredAt: NOW,
  lastComment: null, lastAction: 'release', lastActionAt: NOW, releasedAt: NOW,
  counters: { totalWorkingDays: 1, technicalOfficeWorkingDays: 1, technicalOfficeDueDays: 3, technicalOfficeTone: 'ON_TIME', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 },
});
const box = (total: number, rows: ReturnType<typeof row>[]) => ({ page: 1, pageSize: 5, total, rows });

/** R13-1: /dashboard/my-department gives each caller only its own section — the server, not the client, picks it. */
function myDepartmentFor(who: TestUser) {
  const sectionKey = who.roles.includes('COSTING_USER') ? 'costing' : who.roles.includes('PROCUREMENT_USER') ? 'procurement' : who.roles.includes('FINANCE_USER') ? 'orders' : null;
  const section = sectionKey ? (overview.sections.find((s) => s.key === sectionKey) ?? null) : null;
  const attention = sectionKey ? overview.attention.filter((a) => a.section === sectionKey) : [];
  return { generatedAt: NOW, section, attention };
}

function route(call: FetchCall, who: TestUser) {
  const u = new URL(call.url, 'http://localhost');
  const p = u.pathname;
  if (p === '/api/quotation-flow/sales/dashboard') return { body: salesDashboard(call.url.includes('team') ? 'team' : 'mine') };
  if (p === '/api/quotation-flow/technical-office/dashboard') return { body: engineerStats };
  if (p === '/api/admin/platform/dashboard/overview') return { body: { overview } };
  if (p === '/api/admin/platform/dashboard/my-department') return { body: myDepartmentFor(who) };
  if (p === '/api/quotation-flow/departments/costing/quotations') return { body: box(7, [row('inq-c1', 'Q26-00101', 'Costing', { late: true, lateDepartment: 'COSTING' }), row('inq-c2', 'Q26-00102', 'Question from Sales')]) };
  if (p === '/api/quotation-flow/departments/procurement/quotations') return { body: box(1, [row('inq-p1', 'Q26-00201', 'Procurement')]) };
  if (p === '/api/quotation-flow/departments/planning/quotations') return { body: box(0, []) };
  return undefined;
}

const gets = (calls: FetchCall[], path: string) => calls.filter((c) => c.method === 'GET' && new URL(c.url, 'http://localhost').pathname === path);
const query = (s: string) => Object.fromEntries(new URLSearchParams(s));

describe('R5 one home page per user, in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const start = async (who: TestUser, url = '/internal') => {
    env = installDom(who, (call) => route(call, who));
    ui = await mount(<HomePage />, url);
    return { ui, calls: env.calls };
  };
  /** Opens the home page again (after a click left it). */
  const again = async (who: TestUser) => {
    await ui?.unmount();
    env?.restore();
    return start(who);
  };
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  });

  it('Sales representative: the Sales dashboard first; New Quotation, Open quotations, a card and an oldest quotation open their pages', async () => {
    let { ui } = await start(salesRep);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-cards"]')), 'the Sales dashboard');
    assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'sales');
    assert.match(ui.text(), /Welcome back, Sara/);
    assert.match(ui.text(), /Your quotations and where each one is now\./);
    await ui.click(ui.byTestId('home-new-quotation'));
    assert.equal(ui.where.path, '/internal/new-inquiry');

    ({ ui } = await again(salesRep));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-cards"]')), 'the Sales dashboard');
    assert.equal(ui.byTestId('home-open-work').textContent?.trim(), 'Open quotations');
    await ui.click(ui.byTestId('home-open-work'));
    assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/quotations', { tab: 'quotations' }]);

    ({ ui } = await again(salesRep));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-cards"]')), 'the Sales dashboard');
    await ui.click(ui.card('Waiting on Sales'));
    assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/quotations', { tab: 'technical_path', whereNow: 'RETURNED' }]);

    ({ ui } = await again(salesRep));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-oldest"]')), 'the oldest open');
    await ui.click(ui.button('Q26-00003', ui.byTestId('sales-oldest')));
    assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/quotations', { inquiry: 'inq-3' }], 'the Sales quotation page');

    ({ ui } = await again(salesRep));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="attention-RETURNED"]')), 'the attention strip');
    await ui.click(ui.byTestId('attention-RETURNED'));
    assert.equal(query(ui.where.search).whereNow, 'RETURNED');
  });

  it('R13-1: Sales manager has no "Across the company" fold — the whole-company overview is for management only', async () => {
    const { ui, calls } = await start(salesManager);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-cards"]')), 'the Sales dashboard');
    assert.match(ui.text(), /Your team’s quotations/);
    assert.equal(ui.host.querySelector('[data-testid="home-company-overview"]'), null);
    assert.equal(gets(calls, '/api/admin/platform/dashboard/overview').length, 0, 'never requested');
  });

  it('TO engineer: the box cards each open the box on that card; the strip, my oldest, VIP, follow-up and Open my box open their pages', async () => {
    const cards: Array<[string, string]> = [
      ['In the box', 'inBox'],
      ['My work', 'myWork'],
      ['On hold', 'onHold'],
      ['Mine close to the limit', 'nearLimit'],
      ['Late (over 3 days)', 'late'],
      ['Done today (mine)', 'doneToday'],
    ];
    for (const [label, card] of cards) {
      const { ui } = await again(engineer);
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-at-a-glance"]')), 'the engineer home');
      assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'technical_office_engineer');
      await ui.click(ui.card(label));
      assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/technical-office', { tab: 'quotations', card }], label);
    }
    const presses: Array<[(u: NonNullable<typeof ui>) => HTMLElement, string, Record<string, string>]> = [
      [(u) => u.byTestId('attention-mineLate'), '/internal/technical-office', { tab: 'quotations', card: 'late', engineer: 'e1' }],
      [(u) => u.byTestId('attention-mineNearLimit'), '/internal/technical-office', { tab: 'quotations', card: 'nearLimit' }],
      [(u) => u.byTestId('attention-myVip'), '/internal/technical-office/vip-cables', {}],
      [(u) => u.button(/Q26-00007/), '/internal/technical-office/quotations/inq-7', {}],
      [(u) => u.button('2', u.byTestId('to-at-a-glance')), '/internal/technical-office/vip-cables', {}],
      [(u) => u.button('My follow-up'), '/internal/technical-office', { tab: 'quotations', follow: 'me' }],
      [(u) => u.byTestId('home-open-work'), '/internal/technical-office', { tab: 'quotations' }],
    ];
    for (const [find, path, q] of presses) {
      const { ui } = await again(engineer);
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="attention-mineLate"]')), 'the engineer home');
      await ui.click(find(ui));
      assert.deepEqual([ui.where.path, query(ui.where.search)], [path, q]);
    }
  });

  it('R13 6L: a late quotation in the Costing waiting list says Late beside its number; the other row says nothing', async () => {
    const { ui } = await again(costing);
    await ui.waitFor(() => ui.all('[data-testid="home-waiting-row"]').length === 2, 'the Costing home');
    const rows = ui.all('[data-testid="home-waiting-row"]');
    const late = rows.find((r) => r.textContent?.includes('Q26-00101'))!;
    const plain = rows.find((r) => r.textContent?.includes('Q26-00102'))!;
    assert.equal(late.querySelectorAll('[data-testid="late-badge"]').length, 1);
    assert.equal(late.getAttribute('data-late'), 'true');
    assert.equal(plain.querySelectorAll('[data-testid="late-badge"]').length, 0);
    assert.equal(plain.getAttribute('data-late'), null);
  });

  it('Costing: To price and Questions open the box on that part, a waiting row opens it in the box; Priced today is not a link', async () => {
    const opens: Array<[(u: NonNullable<typeof ui>) => HTMLElement, Record<string, string>]> = [
      [(u) => u.card('To price'), { tab: 'quotation_box', scope: 'released' }],
      [(u) => u.card('Questions from Sales'), { tab: 'quotation_box', scope: 'questions' }],
      [(u) => u.button('Q26-00102', u.byTestId('home-waiting')), { tab: 'quotation_box', inquiry: 'inq-c2' }],
      [(u) => u.button('Show all 7', u.byTestId('home-waiting')), { tab: 'quotation_box' }],
      [(u) => u.byTestId('home-open-work'), { tab: 'quotation_box' }],
    ];
    for (const [find, q] of opens) {
      const { ui, calls } = await again(costing);
      await ui.waitFor(() => ui.all('[data-testid="home-waiting-row"]').length === 2, 'the Costing home');
      assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'costing');
      assert.match(ui.byTestId('home-waiting').textContent || '', /Waiting in the Costing box \(7\)/);
      assert.equal(new URL(gets(calls, '/api/quotation-flow/departments/costing/quotations')[0].url, 'http://localhost').searchParams.get('pageSize'), '5');
      await ui.click(find(ui));
      assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/costing', q]);
    }
    const { ui } = await again(costing);
    await ui.waitFor(() => ui.text().includes('Priced today'), 'the cards');
    const priced = ui.all('h3').find((h) => h.textContent?.trim() === 'Priced today')!.closest('.eq-panel')!;
    assert.equal(priced.querySelectorAll('button').length, 0, 'no list behind Priced today');
    assert.equal(ui.byTestId('home-open-work').textContent?.trim(), 'Open the Costing box');
  });

  it('Procurement: the waiting card, a waiting quotation and Open the Procurement box open the box', async () => {
    const opens: Array<[(u: NonNullable<typeof ui>) => HTMLElement, string]> = [
      [(u) => u.card('Waiting for an answer'), ''],
      [(u) => u.button('Q26-00201', u.byTestId('home-waiting')), '?inquiry=inq-p1'],
      [(u) => u.byTestId('home-open-work'), ''],
    ];
    for (const [find, search] of opens) {
      const { ui } = await again(procurement);
      await ui.waitFor(() => ui.all('[data-testid="home-waiting-row"]').length === 1, 'the Procurement home');
      assert.equal(ui.host.querySelector('[data-testid="home-waiting"] button')?.textContent, 'Q26-00201', 'no Show all for one row');
      await ui.click(find(ui));
      assert.deepEqual([ui.where.path, ui.where.search], ['/internal/procurement', search]);
    }
  });

  it('Planning: the released count opens Planning; an empty box says so', async () => {
    const { ui } = await start(planning);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="home-waiting"]')), 'the Planning home');
    assert.match(ui.byTestId('home-waiting').textContent || '', /No quotation has been released yet\./);
    await ui.click(ui.card('Released recently'));
    assert.equal(ui.where.path, '/internal/planning');
  });

  it('Finance: each release stage card opens Order Release on that stage; Open Order Release opens the financial release', async () => {
    const stages: Array<[string, string]> = [
      ['PO validation', 'PO_VALIDATION'],
      ['Financial release', 'FINANCIAL_RELEASE'],
      ['Technical release', 'TECHNICAL_RELEASE'],
      ['Released to production', 'RELEASED'],
    ];
    for (const [label, stage] of stages) {
      const { ui, calls } = await again(finance);
      await ui.waitFor(() => ui.text().includes('Financial release'), 'the Finance home');
      assert.equal(ui.host.querySelector('[data-testid="home-waiting"]'), null, 'Finance has no box list');
      assert.equal(calls.filter((c) => c.url.includes('/departments/')).length, 0);
      await ui.click(ui.card(label));
      assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/order-release', { stage }], label);
    }
    const { ui } = await again(finance);
    await ui.waitFor(() => ui.text().includes('Financial release'), 'the Finance home');
    await ui.click(ui.byTestId('home-open-work'));
    assert.deepEqual([ui.where.path, query(ui.where.search)], ['/internal/order-release', { stage: 'FINANCIAL_RELEASE' }]);
  });

  it('Auditor: the company overview is the page (no work, no fold, no work button)', async () => {
    const { ui } = await start(auditor);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="overview-costing"]')), 'the company overview');
    assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'overview');
    assert.equal(ui.host.querySelector('[data-testid="home-company-overview"]'), null);
    assert.equal(ui.host.querySelector('[data-testid="home-open-work"]'), null);
    assert.match(ui.text(), /Where the work stands in every department today\./);
  });

  it('a role with no work of its own and not on the R13-1 management allowlist sees access restricted', async () => {
    const { ui } = await start({ id: 'x1', fullName: 'No One', roles: ['SOME_UNLISTED_ROLE'], permissions: {} });
    assert.equal(ui.host.querySelector('[data-testid="home-page"]'), null);
    assert.match(ui.text(), /Home/);
  });

  it('R13-1: the Report viewer sees the whole-company overview by role alone — the generic "overview" permission flag no longer gates it', async () => {
    const { ui } = await start({ id: 'x2', fullName: 'Rana Reports', roles: ['REPORT_VIEWER'], permissions: {} });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="overview-costing"]')), 'the company overview');
    assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'overview');
  });

  it('Administrator: the company overview is the page and the Sales dashboard folds under "Sales", loaded only when opened (R5 review)', async () => {
    const { ui, calls } = await start(admin);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="overview-costing"]')), 'the company overview');
    assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'overview');
    const fold = ui.byTestId('home-sales');
    assert.equal(gets(calls, '/api/quotation-flow/sales/dashboard').length, 0, 'folded: not loaded');
    assert.equal(ui.host.querySelector('[data-testid="sales-cards"]'), null);
    assert.equal(ui.button('Sales', fold).getAttribute('aria-expanded'), 'false');
    await ui.click(ui.button('Sales', fold));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-cards"]')), 'the Sales dashboard');
    assert.equal(gets(calls, '/api/quotation-flow/sales/dashboard').length, 1);
    await ui.click(ui.card('At Costing'));
    assert.deepEqual([ui.where.path, query(ui.where.search).whereNow], ['/internal/quotations', 'COSTING'], 'a card opens the Sales list');

    const again2 = await again(admin);
    await again2.ui.waitFor(() => Boolean(again2.ui.host.querySelector('[data-testid="home-sales"]')), 'the Sales fold');
    await again2.ui.click(again2.ui.button('Sales', again2.ui.byTestId('home-sales')));
    await again2.ui.click(again2.ui.button('Sales', again2.ui.byTestId('home-sales')));
    assert.equal(again2.ui.host.querySelector('[data-testid="sales-cards"]'), null, 'folded again');
  });

  it('the Sales fold is the administrator’s only: Sales, the Auditor and an administrator without the Sales permission have none', async () => {
    for (const who of [salesManager, auditor, user('ad2', 'Ada Admin', ['SYSTEM_ADMINISTRATOR'], {})]) {
      const { ui } = await again(who);
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="home-page"]')), 'the home page');
      assert.equal(ui.host.querySelector('[data-testid="home-sales"]'), null, who.id);
    }
  });

  it('TO engineer: when the counts fail, Refresh loads them again (R5 review)', async () => {
    let fail = true;
    env = installDom(engineer, (call) => {
      if (new URL(call.url, 'http://localhost').pathname === '/api/quotation-flow/technical-office/dashboard' && fail) return { status: 500, body: { error: 'The server is busy.' } };
      return route(call, engineer);
    });
    ui = await mount(<HomePage />, '/internal');
    const u = ui;
    await u.waitFor(() => /Your counts could not be loaded/.test(u.text()), 'the error');
    assert.match(u.text(), /Press Refresh to try again\./);
    assert.equal(u.host.querySelector('[data-testid="to-at-a-glance"]'), null);
    const before = gets(env.calls, '/api/quotation-flow/technical-office/dashboard').length;
    fail = false;
    await u.click(u.byTestId('home-engineer-refresh'));
    await u.waitFor(() => Boolean(u.host.querySelector('[data-testid="to-at-a-glance"]')), 'the engineer home');
    assert.equal(gets(env.calls, '/api/quotation-flow/technical-office/dashboard').length, before + 1);
    assert.doesNotMatch(u.text(), /Your counts could not be loaded/);
    assert.equal(u.byTestId('home-engineer-refresh').textContent?.trim(), 'Refresh');
  });
});
