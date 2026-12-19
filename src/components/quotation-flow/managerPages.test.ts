/**
 * R3 pure rules of the Technical Office manager's pages: how a link sets the Incoming page's filters,
 * which buttons an Incoming row shows (the server's path rules), the Dashboard's cards, region rows,
 * Local against Export meters and where each click goes, and the More filters count with Region and
 * Engineer in the row.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ASSIGN_CARDS, RECEIVED_TITLE, incomingDueApplies, incomingDueFor, incomingRowActions, incomingStateFromSearch } from './AssignModel';
import { MANAGER_CARDS, TODAY_LINKS, engineerIncomingLink, forecastState, managerCard, percentText, receivedRings, regionMeters, regionTableRows, workingDaysText } from './ManagerDashboardModel';
import { moreFiltersCount } from './ToFlowFilters';
import { EMPTY_FILTER } from './ToFlowModel';
import { regionProgress } from '../../domain/technicalOfficeManagerOverview';
import type { AssignRow, AssignSummary, TodayForecast } from '../../services/technicalOfficeDashboardApiService';
import type { ManagerDashboard } from '../../services/quotationFlowApiService';

const params = (link: string) => Object.fromEntries(new URL(link, 'http://x').searchParams);
const search = (q: string) => new URLSearchParams(q);

const manager = { id: 'm', roles: ['TECHNICAL_OFFICE_MANAGER'] };
const engineer = { id: 'e', roles: ['TECHNICAL_OFFICE_ENGINEER'] };

const row = (over: Partial<AssignRow> = {}): AssignRow => ({
  kind: 'SALES',
  key: 'k',
  number: 'Q1',
  versionNo: 1,
  requestNumbers: [],
  requestIds: [],
  inquiryId: 'inq-1',
  customerName: 'C',
  projectName: null,
  cableCount: 1,
  cables: [],
  sentByName: null,
  sentAt: null,
  marketRegion: 'LOCAL',
  priority: 'NORMAL',
  status: 'unassigned',
  statusLabel: '',
  assigneeId: null,
  assigneeName: null,
  timer: { tone: 'ON_TIME', label: '' },
  attachmentCount: 0,
  lastActionAt: null,
  isUpdate: false,
  flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null },
  assignableRequestIds: [],
  vipGroupKey: null,
  ...over,
});

describe('Incoming page: a link sets the filters (R3)', () => {
  it('reads view, due, type, region, priority and engineer; anything unknown falls back', () => {
    assert.deepEqual(incomingStateFromSearch(search('tab=incoming&view=unassigned&due=late&source=VIP&region=EXPORT_AFRICA&priority=URGENT&engineer=e7')), {
      view: 'unassigned',
      due: 'late',
      source: 'VIP',
      region: 'EXPORT_AFRICA',
      priority: 'URGENT',
      engineerId: 'e7',
      received: '',
    });
    assert.deepEqual(incomingStateFromSearch(search('view=box&due=soon&source=vip&region=MARS&priority=HIGH')), {
      view: 'open',
      due: '',
      source: '',
      region: '',
      priority: '',
      engineerId: '',
      received: '',
    });
    assert.equal(incomingStateFromSearch(search('received=today_open&region=LOCAL')).received, 'today_open');
    assert.equal(incomingStateFromSearch(search('received=yesterday')).received, '');
    assert.equal(RECEIVED_TITLE.today, 'Received today');
  });

  it('Due applies to open work only: finished views and "Received today" do not send it (the server ignores it there too)', () => {
    for (const view of ['open', 'unassigned', 'in_progress', 'on_hold', 'at_procurement'] as const) {
      assert.equal(incomingDueApplies(view), true, view);
      assert.equal(incomingDueFor(view, 'late'), 'late', view);
    }
    for (const view of ['done_today', 'released_week', 'released_month'] as const) {
      assert.equal(incomingDueApplies(view), false, view);
      assert.equal(incomingDueFor(view, 'late'), '', view);
    }
    assert.equal(incomingDueFor('open', 'near_limit', 'today'), '', '"Received today" lists sends, done or not');
  });

  it('an old view of late or close to the limit is all open work with that Due filter', () => {
    const late = incomingStateFromSearch(search('view=late'));
    assert.deepEqual([late.view, late.due], ['open', 'late']);
    const near = incomingStateFromSearch(search('view=near_limit&due=late'));
    assert.deepEqual([near.view, near.due], ['open', 'late'], 'an explicit Due wins');
  });
});

describe('Incoming page: the row buttons follow the path rules (R3)', () => {
  it('a Sales quotation in the box: the manager may Take and Assign; an engineer may only Take', () => {
    assert.deepEqual(incomingRowActions(row(), manager), ['take', 'assign']);
    assert.deepEqual(incomingRowActions(row(), engineer), ['take']);
    assert.deepEqual(incomingRowActions(row(), null), []);
  });

  it("a Sales quotation an engineer holds: the manager reassigns; Delegate only on the manager's own work", () => {
    const held = row({ status: 'in_progress', assigneeId: 'x', flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'x' } });
    assert.deepEqual(incomingRowActions(held, manager), ['assign']);
    const mine = row({ status: 'in_progress', assigneeId: 'm', flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: 'm' } });
    assert.ok(incomingRowActions(mine, manager).includes('delegate'));
    assert.equal(incomingRowActions(mine, manager).includes('take'), false);
  });

  it('a finished Sales quotation has no step; a VIP row is assigned only, while a request can still be', () => {
    assert.deepEqual(incomingRowActions(row({ status: 'done', flow: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } }), manager), []);
    const vip = row({ kind: 'VIP', inquiryId: 'inq-9', requestIds: ['t1'], assignableRequestIds: ['t1'], flow: null });
    assert.deepEqual(incomingRowActions(vip, manager), ['assign']);
    assert.deepEqual(incomingRowActions({ ...vip, assignableRequestIds: [] }, manager), []);
  });

  it('More filters leaves out Region and Engineer when they sit in the row', () => {
    const f = { ...EMPTY_FILTER, region: 'LOCAL' as const, engineerId: 'e1', priority: 'URGENT' as const };
    assert.equal(moreFiltersCount(f), 3);
    assert.equal(moreFiltersCount(f, true), 1);
  });
});

const summary: AssignSummary = {
  generatedAt: '2026-12-17T08:00:00.000Z',
  cards: Object.fromEntries(ASSIGN_CARDS.map((c, i) => [c.view, { sales: i, vip: 1, total: i + 1 }])) as AssignSummary['cards'],
  engineers: [],
};

describe('Dashboard: cards, regions and engineers open the lists they count (R3)', () => {
  it('each card counts Sales and VIP together and opens Incoming on its view', () => {
    assert.equal(MANAGER_CARDS.length, 8);
    const late = MANAGER_CARDS.find((c) => c.view === 'late')!;
    const card = managerCard(late, summary);
    assert.equal(card.count, summary.cards.late.total);
    assert.equal(card.split, `${summary.cards.late.sales} Sales · 1 VIP`);
    assert.deepEqual(params(card.link), { tab: 'incoming', view: 'open', due: 'late' });
    assert.deepEqual(params(managerCard(MANAGER_CARDS.find((c) => c.view === 'released_week')!, summary).link), { tab: 'incoming', view: 'released_week' });
    assert.deepEqual(managerCard(late, null), { count: null, split: null, link: card.link });
  });

  const progress = regionProgress({
    arrivals: [{ region: 'LOCAL' }, { region: 'EXPORT_EUROPE' }, { region: null }],
    open: [
      { region: 'LOCAL', inBox: true },
      { region: 'EXPORT_AFRICA', inBox: false },
      { region: 'EXPORT_EUROPE', inBox: false },
    ],
    rounds: [
      { region: 'LOCAL', finish: 'release', late: false },
      { region: 'LOCAL', finish: 'release', late: true },
      { region: 'EXPORT_EUROPE', finish: 'reject', late: false },
    ],
  });

  it('region rows: Local, Export with Europe and Africa under it, No region, Total; a region opens its open work', () => {
    const rows = regionTableRows(progress);
    assert.deepEqual(
      rows.map((r) => [r.key, r.indent, r.sum]),
      [
        ['LOCAL', false, false],
        ['EXPORT', false, true],
        ['EXPORT_EUROPE', true, false],
        ['EXPORT_AFRICA', true, false],
        ['NONE', false, false],
        ['TOTAL', false, true],
      ]
    );
    // The table counts Sales quotations, so a region opens the Sales list of its open work (not Sales + VIP).
    assert.deepEqual(params(rows[0].link!), { tab: 'incoming', view: 'open', source: 'SALES', region: 'LOCAL' });
    assert.deepEqual(params(rows[3].link!), { tab: 'incoming', view: 'open', source: 'SALES', region: 'EXPORT_AFRICA' });
    assert.equal(rows[1].link, null, 'a sum has no list');
    assert.equal(rows[4].link, null, 'no region has no filter');
    assert.equal(rows[1].row.finished, 1);
    assert.equal(rows[5].row.received, 3);
  });

  it('Local against Export: finished in the period out of finished plus open now', () => {
    const [local, exp] = regionMeters(progress);
    assert.deepEqual([local.label, local.done, local.total], ['Local', 2, 3]);
    assert.deepEqual(params(local.openLink!), { tab: 'incoming', view: 'open', source: 'SALES', region: 'LOCAL' });
    assert.deepEqual([exp.label, exp.done, exp.total, exp.openLink], ['Export', 1, 3, null]);
  });

  it('an engineer opens Incoming on their open work; figures read in plain words', () => {
    assert.deepEqual(params(engineerIncomingLink('e7')), { tab: 'incoming', view: 'open', engineer: 'e7' });
    assert.equal(percentText(null), '—');
    assert.equal(percentText(66.6), '67%');
    assert.equal(workingDaysText(null), '—');
    assert.notEqual(workingDaysText(1.5), '—');
  });
});

describe('Dashboard: today (R3, from the retired Live dashboard)', () => {
  const live = {
    receivedByRegion: { LOCAL: { new: 2, updates: 1, done: 1 }, EXPORT_EUROPE: { new: 1, updates: 0, done: 1 } },
    newToday: 3,
    updatesToday: 1,
    finishedOfReceivedToday: 2,
  } as unknown as ManagerDashboard;

  it('a ring per region and the total: new and updates, done and not done; each opens those sends on Incoming', () => {
    const rings = receivedRings(live);
    assert.deepEqual(
      rings.map((r) => [r.key, r.total, r.done, r.notDone]),
      [
        ['LOCAL', 3, 1, 2],
        ['EXPORT_EUROPE', 1, 1, 0],
        ['EXPORT_AFRICA', 0, 0, 0],
        ['TOTAL', 4, 2, 2],
      ]
    );
    assert.deepEqual(params(rings[0].link), { tab: 'incoming', view: 'open', source: 'SALES', region: 'LOCAL', received: 'today' });
    assert.deepEqual(params(rings[3].link), { tab: 'incoming', view: 'open', source: 'SALES', received: 'today' });
    assert.deepEqual(params(TODAY_LINKS.receivedOpen), { tab: 'incoming', view: 'open', source: 'SALES', received: 'today_open' });
    assert.deepEqual(params(TODAY_LINKS.doneToday), { tab: 'incoming', view: 'done_today', source: 'SALES' });
  });

  it('the forecast to 17:00: not a working day, too early for a pace, or the projection', () => {
    const f: TodayForecast = { workingDay: true, hoursElapsed: 3, hoursLeft: 5, pacePerHour: 0.5, receivedToday: 4, finishedOfReceivedToday: 1, projectedOfReceivedToday: 3, projectedFinishedToday: 4, projectedLeftOpen: 1 };
    assert.deepEqual(forecastState(f), { kind: 'pace', pacePerHour: 0.5, finished: 4, received: 4, leftOpen: 1 });
    assert.equal(forecastState({ ...f, pacePerHour: null }).kind, 'early');
    assert.deepEqual(forecastState({ ...f, workingDay: false }), { kind: 'off', text: 'Not a working day.' });
  });
});
