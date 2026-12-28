/**
 * WP-W, pressed in a real DOM (jsdom) with a mocked server: each role signs in, lands on its own page
 * through the same shell rules the app uses (resolveShellNavigation + InternalPortalPages), and the
 * wired routes open from real clicks:
 * - Sales and the TO manager land on their home page, /internal (R5); box roles land on their box (WP-A, kept). Sales:
 *   the Sales dashboard first; a chart bar opens the Sales list already filtered (items 18, 31); the old Sales dashboard
 *   address opens the home page.
 * - The TO manager (R3, R5): their Dashboard (cards, regions, engineers) is first on their home page; their Technical Office
 *   page has Home and Incoming (with VIP rows); an old Live dashboard link opens the home page.
 * - A TO engineer opens VIP Custom Cables from a tab and a build page from the list; old Design
 *   Workbench links open the build page (items 20, 24, 33).
 * - The New Quotation route shows only the New Quotation page's own header.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { Suspense } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../components/dashboard/domTestHarness';
import { emptyHistory } from '../components/cable-build/cableBuildTestData';
import { useAuth } from '../context/AuthContext';
import { resolveShellNavigation } from './shellRoutes';
import { InternalPortalPages } from './InternalPortalPages';

const NOW = new Date().toISOString();

/** The internal shell's routing as AuthenticatedApp runs it: redirect, else the internal pages. */
const Shell: React.FC = () => {
  const { currentUser } = useAuth();
  const location = useLocation();
  if (!currentUser) return null;
  const decision = resolveShellNavigation({ isAuthenticated: true, user: currentUser, pathname: location.pathname });
  if (decision.action === 'redirect') return <Navigate to={decision.to} replace />;
  return (
    <Suspense fallback={null}>
      <InternalPortalPages onAddNotification={() => undefined} />
    </Suspense>
  );
};

/** A link followed while a page is open (as a notification click does). */
const GoTo: React.FC<{ to: string }> = ({ to }) => {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="go-to" onClick={() => navigate(to)}>
      Follow link
    </button>
  );
};

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { overview: true, salesQuotations: true } };
const manager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { overview: true, technicalOffice: true, masterData: true } };
const engineer: TestUser = { id: 'e1', fullName: 'Omar Engineer', roles: ['TECHNICAL_OFFICE_ENGINEER'], permissions: { overview: true, technicalOffice: true } };

const where = (key: string, label: string, count: number) => ({ key, label, count });
const salesDashboard = {
  generatedAt: NOW,
  scope: 'mine',
  totals: { open: 6, drafts: 1, waitingOnSales: 1, priced: 2, atTechnicalOffice: 3, atCosting: 1, sentMonth: 7, avgTurnaroundDays: 2.1, turnaroundMeasured: 5 },
  byWhereNow: [where('TECHNICAL_OFFICE', 'Technical Office', 3), where('COSTING', 'Costing', 1), where('PRICED', 'Priced', 2)],
  byRegion: [{ region: 'EXPORT_AFRICA', label: 'Export Africa', counts: { DRAFT: 0, TECHNICAL_OFFICE: 2, PROCUREMENT: 0, COSTING: 1, RETURNED: 0, PRICED: 0, REJECTED: 0 }, open: 3 }],
  trend: [{ day: NOW.slice(0, 10), total: 2 }],
  oldest: [],
  customers: [],
  reps: [],
  attention: [],
};

const counts = (sales: number, vip: number) => ({ sales, vip, total: sales + vip });
const assignSummary = {
  generatedAt: NOW,
  cards: {
    open: counts(1, 1),
    unassigned: counts(1, 1),
    in_progress: counts(0, 0),
    on_hold: counts(0, 0),
    at_procurement: counts(0, 0),
    near_limit: counts(0, 0),
    late: counts(0, 0),
    done_today: counts(0, 0),
  },
  engineers: [{ id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 0 }],
};
const vipAssignRow = {
  kind: 'VIP',
  key: 'vip:inq-9',
  number: 'INQ26-00900',
  versionNo: null,
  requestNumbers: ['TCR-2026-001'],
  requestIds: ['tcr-1'],
  inquiryId: 'inq-9',
  customerName: 'Eland Cables',
  projectName: null,
  cableCount: 1,
  cables: ['Cu/XLPE/PVC 4x240'],
  sentByName: 'Eland portal',
  sentAt: NOW,
  marketRegion: 'LOCAL',
  priority: 'NORMAL',
  status: 'in_progress',
  statusLabel: 'In design',
  assigneeId: 'e1',
  assigneeName: 'Omar Engineer',
  timer: { tone: 'ON_TIME', label: '0.5 of 3 days' },
  attachmentCount: 0,
  lastActionAt: NOW,
  isUpdate: false,
  flow: null,
  assignableRequestIds: ['tcr-1'],
  vipGroupKey: 'inq-9',
  assigneeIds: ['e1'],
};

const output = { released: 0, returned: 0, rejected: 0, finished: 0 };
const officeFollowUp = {
  scope: 'office',
  id: null,
  label: 'Whole office',
  generatedAt: NOW,
  today: NOW.slice(0, 10),
  weekStart: NOW.slice(0, 10),
  monthStart: NOW.slice(0, 10),
  limited: false,
  people: [],
  now: { open: 2, inProgress: 1, onHold: 0, atProcurement: 0, inBox: 1, late: 0, nearLimit: 0, vipOpen: 1, oldest: [] },
  output: { today: output, week: output, month: output, trend: [] },
  time: { avgHoursToTake: null, avgWorkingDaysPerQuotation: null, avgWorkingHoursPerCable: null, holdHoursThisWeek: 0 },
  quality: { rightFirstTimePct: null, releasedMonth: 0, cameBack: 0, returnedToSales: 0, rejected: 0, versionsPerQuotation: null },
  sla: { onTimePct: null, latePct: null, finishedMonth: 0, lateNow: 0, nearLimitNow: 0 },
  reuse: { cables: 0, matched: 0, built: 0, reusePct: null },
  load: { averageOpen: 1, rows: [], next: null },
  teams: [],
};

const vipRequest = (id: string) => ({
  id,
  requestNumber: `TCR-2026-${id}`,
  state: 'TO_IN_REVIEW',
  inquiryId: 'inq-9',
  inquiryNumber: 'INQ26-00900',
  customerName: 'Eland Cables',
  lineId: null,
  lineNumber: 1,
  description: 'Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
  requestedLengthMeters: 1200,
  requestedQuantity: null,
  configuration: null,
  holderUserId: 'e1',
  holderName: 'Omar Engineer',
  createdMaterialNumber: null,
  lastReason: null,
  lineCosted: false,
  processCode: null,
  approvedByUserName: null,
  approvedAt: null,
  createdAt: NOW,
  updatedAt: NOW,
});
const vipGroup = {
  key: 'inq-9',
  inquiryId: 'inq-9',
  inquiryNumber: 'INQ26-00900',
  customerName: 'Eland Cables',
  cables: [{ request: vipRequest('001'), params: { conductor: 'CU', cores: 4, sizeMm2: 240 }, requestedDescription: 'CU 4x240', uploadedDesigns: [], candidates: [], history: emptyHistory }],
};

const noFigures = { finished: 0, released: 0, avgWorkingDays: null, onTimePct: null };
const regionRow = (region: string | null, label: string) => ({ region, label, received: 0, openNow: 0, inBox: 0, working: 0, finished: 0, released: 0, returned: 0, rejected: 0, onTime: 0, onTimePct: null });
const managerOverview = {
  generatedAt: NOW,
  period: 'week',
  periodStart: NOW.slice(0, 10),
  limited: false,
  regions: {
    rows: [regionRow('LOCAL', 'Local'), regionRow('EXPORT_EUROPE', 'Export Europe'), regionRow('EXPORT_AFRICA', 'Export Africa')],
    exportTotal: regionRow(null, 'Export'),
    total: regionRow(null, 'Total'),
  },
  engineers: [{ id: 'e1', name: 'Omar Engineer', teamName: 'Local', marketRegion: 'LOCAL', isManager: false, ...noFigures, open: 1, late: 0, vipOpen: 1, current: [] }],
  teams: [{ region: 'LOCAL', label: 'Local', engineers: 1, open: 1, late: 0, ...noFigures }],
  total: { region: null, label: 'Whole office', engineers: 1, open: 1, late: 0, ...noFigures },
};
const managerInsights = {
  generatedAt: NOW,
  attention: [],
  forecast: { workingDay: true, hoursElapsed: 1, hoursLeft: 7, pacePerHour: null, receivedToday: 0, finishedOfReceivedToday: 0, projectedOfReceivedToday: 0, projectedFinishedToday: 0, projectedLeftOpen: 0 },
  bottleneck: { days: 30, measured: 0, departments: [], slowest: null },
  vip: { open: 1, cables: 1, unassigned: 0, late: 0, doneToday: 0 },
};

const engineerStats = {
  inBox: 4, urgentInBox: 1, myWork: 2, mineInProgress: 2, mineOnHold: 0, mineAtProcurement: 0, onHold: 1, late: 3, mineLate: 1,
  releasedToday: 1, returnedToday: 0, rejectedToday: 0, doneToday: 1, doneThisWeek: 5, mineNearLimit: 1,
  myOldest: { inquiryId: 'inq-7', number: 'Q26-00007', days: 2.5 }, myVipRequests: 1,
};

function route(call: FetchCall) {
  const u = new URL(call.url, 'http://localhost');
  const p = u.pathname;
  if (p === '/api/quotation-flow/sales/dashboard') return { body: salesDashboard };
  if (p === '/api/quotation-flow/sales/quotations') return { body: { page: 1, pageSize: 25, total: 0, rows: [] } };
  if (p === '/api/quotation-flow/technical-office/assign/summary') return { body: assignSummary };
  if (p === '/api/quotation-flow/technical-office/assign') return { body: { page: 1, pageSize: 25, total: 1, view: 'unassigned', rows: [vipAssignRow] } };
  if (p === '/api/quotation-flow/technical-office/filter-options') return { body: { salesAgents: [], engineers: [] } };
  if (p === '/api/quotation-flow/technical-office/follow-up') return { body: officeFollowUp };
  if (p === '/api/quotation-flow/technical-office/manager-overview') return { body: managerOverview };
  if (p === '/api/quotation-flow/technical-office/manager-insights') return { body: managerInsights };
  if (p === '/api/quotation-flow/technical-office/dashboard') return { body: engineerStats };
  if (p === '/api/quotation-flow/technical-office/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
  if (p === '/api/custom-cable-requests' && u.searchParams.get('stage') === 'technical_office') {
    return { body: { requests: [vipRequest('001')], statusCounts: {} } };
  }
  if (p.startsWith('/api/custom-cable-requests/library/vip/')) return { body: vipGroup };
  return undefined;
}

const gets = (calls: FetchCall[], path: string) =>
  calls.filter((c) => c.method === 'GET' && new URL(c.url, 'http://localhost').pathname === path).map((c) => new URL(c.url, 'http://localhost').searchParams);

/** The labels of the Technical Office page's own tab bar. */
const toTabs = (host: HTMLElement) =>
  Array.from(host.querySelectorAll('[aria-label="Technical Office sections"] [role="tab"]')).map((t) => t.textContent?.trim());

/** The engineer's box draws no tab bar: the workspace's other pages are in its "More" menu. */
const morePages = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('[aria-label="More Technical Office pages"]');
const menuItems = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));

describe('WP-W wiring in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  const start = async (user: TestUser, url: string, extra?: React.ReactNode) => {
    env = installDom(user, route);
    ui = await mount(
      <>
        <Shell />
        {extra}
      </>,
      url
    );
    return { ui, calls: env.calls };
  };
  afterEach(async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  });

  it('Sales signs in on the home page, the Sales dashboard first; a chart bar opens the Sales list already filtered (items 18, 31; R5)', async () => {
    const { ui, calls } = await start(salesRep, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-where-now"]')), 'the Sales dashboard');
    assert.equal(ui.where.path, '/internal');
    assert.equal(ui.byTestId('home-page').getAttribute('data-work'), 'sales');
    assert.match(ui.text(), /Welcome back, Sara/);

    await ui.click(ui.button(/Costing: 1\. Show the list/, ui.byTestId('sales-where-now')));
    assert.equal(ui.where.path, '/internal/quotations');
    await ui.waitFor(() => gets(calls, '/api/quotation-flow/sales/quotations').length > 0, 'the Sales list');
    const q = gets(calls, '/api/quotation-flow/sales/quotations').at(-1)!;
    // The bar's exact "where now" group, the rule the dashboard counted with (review fx-4 #1).
    assert.deepEqual([q.get('whereNow'), q.get('status'), q.get('scope')], ['COSTING', null, 'mine'], 'the list loads filtered to Costing, own quotations');
    assert.match(ui.byTestId('sales-link-filter').textContent || '', /Costing/, 'the line over the list names the filter');
    await ui.click(ui.button('Clear', ui.byTestId('sales-link-filter')));
    await ui.waitFor(() => gets(calls, '/api/quotation-flow/sales/quotations').at(-1)!.get('whereNow') === null, 'the list without the dashboard filter');
  });

  it('Sales: the old Sales dashboard address opens the home page; a region opens the list filtered to that region (R5)', async () => {
    const { ui, calls } = await start(salesRep, '/internal/sales-dashboard');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-by-region"]')), 'the region chart');
    assert.deepEqual([ui.where.path, ui.where.search], ['/internal', '']);
    await ui.click(ui.button('Export Africa', ui.byTestId('sales-by-region')));
    await ui.waitFor(() => gets(calls, '/api/quotation-flow/sales/quotations').length > 0, 'the Sales list');
    const q = gets(calls, '/api/quotation-flow/sales/quotations').at(-1)!;
    assert.deepEqual([q.get('region'), q.get('status')], ['EXPORT_AFRICA', null]);
  });

  it('the TO manager lands on their home page, their Dashboard first; Incoming holds the VIP rows (items 19, 34; R3, R5)', async () => {
    const { ui, calls } = await start(manager, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-manager-dashboard"]')), 'the manager Dashboard');
    assert.deepEqual([ui.where.path, ui.where.search], ['/internal', '']);
    assert.equal(gets(calls, '/api/quotation-flow/technical-office/manager-overview').at(-1)!.get('period'), 'week');

    await ui.click(ui.byTestId('home-open-work'));
    await ui.waitFor(() => ui.all('[data-testid="assign-row"]').length === 1, 'the Incoming rows');
    assert.equal(new URLSearchParams(ui.where.search).get('tab'), 'incoming');
    assert.ok(ui.button(/^Cable import$/), 'Incoming stands alone, with Cable import as its button');
    const row = ui.all('[data-testid="assign-row"]')[0];
    assert.ok(ui.button(/Reassign/, row), 'a VIP request already with an engineer can be reassigned from the row');
    // The manager opens the VIP build page of the row's inquiry (review fx-4 #14).
    await ui.click(row.querySelector('td') as HTMLElement);
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/inq-9');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="vip-build-page"]')), 'the build page');
  });

  it("the TO manager's old Live dashboard link opens their home page; its cards open Incoming (R3, R5)", async () => {
    const { ui } = await start(manager, '/internal/technical-office?tab=quotations-live');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-manager-dashboard"]')), 'the manager Dashboard');
    assert.deepEqual([ui.where.path, ui.where.search], ['/internal', '']);
    await ui.click(ui.card('In the box'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="to-incoming-page"]')), 'the Incoming page');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'incoming', view: 'unassigned' });
  });

  it('a TO engineer lands on their quotation box (WP-A, kept in R5); their home page shows the box cards and a card opens the box on that card', async () => {
    const landed = await start(engineer, '/');
    await landed.ui.waitFor(() => Boolean(morePages(landed.ui.host)), 'the quotation box with its pages menu');
    assert.deepEqual([landed.ui.where.path, landed.ui.where.search], ['/internal/technical-office', '?tab=quotations']);
    await landed.ui.unmount();
    env?.restore();
    const { ui } = await start(engineer, '/internal');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="home-engineer"]')) && ui.text().includes('Q26-00007'), 'the engineer home');
    assert.equal(ui.where.path, '/internal');
    await ui.click(ui.card('Mine close to the limit'));
    assert.equal(ui.where.path, '/internal/technical-office');
    assert.deepEqual(Object.fromEntries(new URLSearchParams(ui.where.search)), { tab: 'quotations', card: 'nearLimit' });
    await ui.waitFor(() => ui.byTestId('to-box-title').textContent?.startsWith('Mine close to the limit') === true, 'the box on that card');
  });

  it('a TO engineer opens VIP Custom Cables from a tab, then a build page from the list (items 20, 33)', async () => {
    // Away from the box the tab bar lists every page.
    const work = await start(engineer, '/internal/technical-office?tab=my-work');
    await work.ui.waitFor(() => toTabs(work.ui.host).length > 0, 'the Technical Office tabs');
    assert.deepEqual(toTabs(work.ui.host), ['My Work', 'Quotation box', 'Packing data', 'Cable import', 'VIP Custom Cables']); // R13-7A Packing data, R13-9 Cable import
    await work.ui.unmount();
    env?.restore();
    const { ui, calls } = await start(engineer, '/internal/technical-office?tab=quotations');
    await ui.waitFor(() => Boolean(morePages(ui.host)), 'the pages menu');
    await ui.click(morePages(ui.host)!);
    // The same pages without the one on screen.
    assert.deepEqual(menuItems().map((i) => i.textContent?.trim()), ['My Work', 'Packing data', 'Cable import', 'VIP Custom Cables']);

    await ui.click(menuItems().find((i) => i.textContent?.trim() === 'VIP Custom Cables')!);
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables');
    await ui.waitFor(() => ui.all('[data-testid="vip-group-row"]').length === 1, 'the VIP list');
    await ui.click(ui.all('[data-testid="vip-group-row"]')[0]);
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/inq-9');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="vip-build-page"]')), 'the build page');
    assert.ok(calls.some((c) => c.url.endsWith('/library/vip/inq-9')));

    await ui.click(ui.byTestId('vip-back'));
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables');
  });

  it("an old Design Workbench link opens the request's build page", async () => {
    const { ui, calls } = await start(engineer, '/internal/technical-office?tab=design&request=001');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="vip-build-page"]')), 'the build page');
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/request%3A001');
    assert.ok(calls.some((c) => c.url.endsWith('/library/vip/request%3A001')));
  });

  it('a Design Workbench link followed while the Technical Office page is open opens the build page', async () => {
    const { ui } = await start(engineer, '/internal/technical-office?tab=quotations', <GoTo to="/internal/technical-office?tab=design&request=001" />);
    await ui.waitFor(() => Boolean(morePages(ui.host)), 'the quotation box');
    await ui.click(ui.byTestId('go-to'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="vip-build-page"]')), 'the build page');
    assert.equal(ui.where.path, '/internal/technical-office/vip-cables/request%3A001');
  });

  it('the New Quotation route shows only the New Quotation page header', async () => {
    const { ui } = await start(salesRep, '/internal/new-inquiry');
    await ui.waitFor(() => /New quotation/.test(ui.text()), 'the New Quotation page');
    assert.equal(ui.host.querySelector('[data-testid="sales-open-requests"]'), null, 'no list header above it');
    assert.equal(ui.host.querySelector('[data-testid="sales-new-inquiry"]'), null, 'no workbench header');
    assert.doesNotMatch(ui.text(), /Sales quotationsRequests ready for Sales/);
  });
});
