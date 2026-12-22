/**
 * WP-F pure rules of the dashboards: where each card, chart part and attention item goes (item 31), the
 * Incoming page's row rules and engineer suggestions (items 1, 34; R3), old manager links, and the More filters count.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  attentionLink,
  engineerBoxLink,
  followNowLink,
  incomingLink,
  MANAGER_DASHBOARD_LINK,
  managerFollowLink,
  managerLegacyLink,
  overviewCardLink,
  RETURNED_TO_SALES_LINK,
  overviewFlowLink,
  parseFollow,
  parseHolder,
  parseYmd,
  salesFiltersFromSearch,
  salesListLink,
} from './dashboardLinks';
import { ASSIGN_CARDS, assignRowLink, canAssignRow, cardCount, engineerChoices, isAssignSource, isAssignView, vipAssignOutcome } from '../quotation-flow/AssignModel';
import { vipCableBuildPath } from '../../domain/technicalOfficeTabs';
import { moreFiltersCount } from '../quotation-flow/ToFlowFilters';
import { EMPTY_FILTER } from '../quotation-flow/ToFlowModel';
import type { AssignRow, AssignSummary } from '../../services/technicalOfficeDashboardApiService';

const params = (link: string) => Object.fromEntries(new URL(link, 'http://x').searchParams);

describe('dashboard links (item 31)', () => {
  it('Incoming and engineer box links carry their filters; late and close to the limit are the Due filter (R3)', () => {
    assert.equal(incomingLink('late', { source: 'VIP' }), '/internal/technical-office?tab=incoming&view=open&due=late&source=VIP');
    assert.deepEqual(params(incomingLink('open', { engineer: 'e1', region: 'LOCAL' })), { tab: 'incoming', view: 'open', engineer: 'e1', region: 'LOCAL' });
    assert.deepEqual(params(incomingLink('near_limit')), { tab: 'incoming', view: 'open', due: 'near_limit' });
    assert.deepEqual(params(incomingLink('released_month', { priority: 'URGENT' })), { tab: 'incoming', view: 'released_month', priority: 'URGENT' });
    assert.equal(engineerBoxLink('doneToday'), '/internal/technical-office?tab=quotations&card=doneToday');
    assert.equal(MANAGER_DASHBOARD_LINK, '/internal/technical-office?tab=manager-dashboard');
  });

  it("the manager's old links open the Dashboard or Incoming with the same filters (R3)", () => {
    // The old Assign tab: Incoming, filters kept.
    assert.deepEqual(params(managerLegacyLink('?tab=quotations&view=unassigned&source=VIP&region=LOCAL')!), { tab: 'incoming', view: 'unassigned', source: 'VIP', region: 'LOCAL' });
    assert.deepEqual(params(managerLegacyLink('?tab=quotations&view=late&holder=any')!), { tab: 'incoming', view: 'open', due: 'late', holder: 'any' });
    assert.deepEqual(params(managerLegacyLink('?tab=quotations')!), { tab: 'incoming' });
    // The old Live dashboard: the Dashboard; its cards the list they counted; its follow-up pages.
    assert.equal(managerLegacyLink('?tab=quotations-live'), MANAGER_DASHBOARD_LINK);
    assert.deepEqual(params(managerLegacyLink('?tab=quotations-live&card=late')!), { tab: 'incoming', view: 'open', due: 'late' });
    assert.deepEqual(params(managerLegacyLink('?tab=quotations-live&card=urgent')!), { tab: 'incoming', view: 'open', priority: 'URGENT' });
    // Returned to Sales: the Sales list for a reader who may open it, else the Dashboard.
    assert.equal(managerLegacyLink('?tab=quotations-live&card=returnedToSales'), MANAGER_DASHBOARD_LINK);
    assert.equal(managerLegacyLink('?tab=quotations-live&card=returnedToSales', true), RETURNED_TO_SALES_LINK);
    // Its follow-up pages: the same follow-up page on the Dashboard (not Incoming).
    assert.deepEqual(params(managerLegacyLink('?tab=quotations-live&follow=office')!), { tab: 'manager-dashboard', follow: 'office' });
    assert.deepEqual(params(managerLegacyLink('?tab=quotations-live&follow=team:EXPORT_AFRICA')!), { tab: 'manager-dashboard', follow: 'team:EXPORT_AFRICA' });
    assert.deepEqual(params(managerLegacyLink('?tab=quotations-live&follow=engineer:e7')!), { tab: 'manager-dashboard', follow: 'engineer:e7' });
    assert.equal(managerLegacyLink('?tab=quotations-live&follow=boss:1'), MANAGER_DASHBOARD_LINK, 'an unknown follow-up is the Dashboard');
    // Anything else is not an old link.
    for (const search of ['', '?tab=incoming&view=late', '?tab=manager-dashboard', '?tab=manager-dashboard&follow=office', '?tab=dashboard', '?tab=queue'])
      assert.equal(managerLegacyLink(search), null, search);
  });

  it("the Dashboard's follow-up pages: the whole office, a team, an engineer", () => {
    assert.equal(managerFollowLink('office'), '/internal/technical-office?tab=manager-dashboard&follow=office');
    assert.deepEqual(params(managerFollowLink('team', 'LOCAL')), { tab: 'manager-dashboard', follow: 'team:LOCAL' });
    assert.deepEqual(params(managerFollowLink('engineer', 'e7')), { tab: 'manager-dashboard', follow: 'engineer:e7' });
    assert.deepEqual(params(managerFollowLink('engineer', null)), { tab: 'manager-dashboard', follow: 'office' }, 'no id: the whole office');
    assert.deepEqual(parseFollow(params(managerFollowLink('team', 'EXPORT_EUROPE')).follow), { scope: 'team', id: 'EXPORT_EUROPE' });
  });

  it('parses ?follow= back and refuses anything else', () => {
    assert.deepEqual(parseFollow('office'), { scope: 'office', id: null });
    assert.deepEqual(parseFollow('engineer:e7'), { scope: 'engineer', id: 'e7' });
    assert.deepEqual(parseFollow('team:LOCAL'), { scope: 'team', id: 'LOCAL' });
    assert.equal(parseFollow('team:'), null);
    assert.equal(parseFollow('boss:1'), null);
    assert.equal(parseFollow(null), null);
  });

  it('an attention item opens the Incoming list it counts (R3)', () => {
    assert.equal(attentionLink({ screen: 'live', card: 'late' }), incomingLink('open', { due: 'late' }));
    assert.equal(attentionLink({ screen: 'live', card: 'inBox' }), incomingLink('unassigned'));
    // Waiting on Sales: the Sales list of returned quotations (whole team), as the company overview links it,
    // for a reader who may open the Sales list; no link for one who may not.
    assert.equal(attentionLink({ screen: 'live', card: 'returnedToSales' }, true), salesListLink({ whereNow: 'RETURNED', team: true }));
    assert.deepEqual(params(RETURNED_TO_SALES_LINK), { tab: 'technical_path', whereNow: 'RETURNED', scope: 'all' });
    assert.equal(attentionLink({ screen: 'live', card: 'returnedToSales' }), null);
    assert.equal(attentionLink({ screen: 'live', card: 'late' }, true), incomingLink('open', { due: 'late' }), 'the Sales access changes only the Sales link');
    assert.equal(attentionLink({ screen: 'assign', view: 'unassigned', source: 'VIP' }), incomingLink('unassigned', { source: 'VIP' }));
    // "In the box since yesterday" opens the box sent before today, not the whole box (review fx-4 #8).
    assert.deepEqual(params(attentionLink({ screen: 'assign', view: 'unassigned', source: 'SALES', sentBefore: '2026-12-17' })!), {
      tab: 'incoming',
      view: 'unassigned',
      source: 'SALES',
      sentBefore: '2026-12-17',
    });
    assert.equal(parseYmd('2026-12-17'), '2026-12-17');
    assert.equal(parseYmd('17/12/2026'), null);
  });

  it('a follow-up "Now" card opens the list of what it counts: held by the engineer, the team or anyone (review fx-4 #4)', () => {
    // My own page: my box, on the card and status the number counts.
    assert.equal(followNowLink('late', 'engineer', 'e1', true, 'e1'), engineerBoxLink('late', { engineer: 'e1' }));
    assert.equal(followNowLink('onHold', 'engineer', 'e1', true), engineerBoxLink('myWork', { status: 'ON_HOLD' }));
    assert.equal(followNowLink('atProcurement', 'engineer', 'e1', true), engineerBoxLink('myWork', { status: 'AT_PROCUREMENT' }));
    assert.equal(followNowLink('vipOpen', 'engineer', 'e1', true), '/internal/technical-office/vip-cables');
    // The manager: Incoming, Sales rows held by the engineer, the team's engineers or anyone.
    assert.deepEqual(params(followNowLink('late', 'engineer', 'e2', false)), { tab: 'incoming', view: 'open', due: 'late', source: 'SALES', engineer: 'e2' });
    assert.deepEqual(params(followNowLink('open', 'team', 'LOCAL', false)), { tab: 'incoming', view: 'open', source: 'SALES', holder: 'team:LOCAL' });
    assert.deepEqual(params(followNowLink('onHold', 'office', null, false)), { tab: 'incoming', view: 'on_hold', source: 'SALES', holder: 'any' });
    assert.deepEqual(params(followNowLink('inBox', 'team', 'LOCAL', false)), { tab: 'incoming', view: 'unassigned', source: 'SALES', region: 'LOCAL' });
    assert.deepEqual(params(followNowLink('vipOpen', 'office', null, false)), { tab: 'incoming', view: 'open', source: 'VIP', holder: 'any' });
    assert.equal(parseHolder('team:LOCAL'), 'team:LOCAL');
    assert.equal(parseHolder('team:MARS'), null);
  });

  it('Sales links carry the exact "where now" group the dashboard counted; filters are read back (review fx-4 #1)', () => {
    assert.deepEqual(params(salesListLink({ whereNow: 'COSTING', region: 'LOCAL', team: true })), { tab: 'technical_path', whereNow: 'COSTING', region: 'LOCAL', scope: 'all' });
    assert.equal(params(salesListLink({ whereNow: 'RETURNED' })).whereNow, 'RETURNED');
    assert.deepEqual(params(salesListLink({ approval: true, team: true })), { tab: 'technical_path', scope: 'all', approval: '1' });
    assert.equal(params(salesListLink({ whereNow: ['DRAFT', 'RETURNED'] })).whereNow, 'DRAFT,RETURNED');
    assert.equal(params(salesListLink({ whereNow: 'OPEN' })).whereNow, 'OPEN');
    assert.equal(params(salesListLink({ region: 'NONE' })).region, 'NONE');
    assert.deepEqual(params(salesListLink({ customer: 'Acme & Co', dateFrom: '2026-09-18', team: true })), { tab: 'technical_path', customer: 'Acme & Co', dateFrom: '2026-09-18', scope: 'all' });
    assert.equal(params(salesListLink({ sentFrom: '2026-12-01' })).sentFrom, '2026-12-01');
    assert.deepEqual(salesFiltersFromSearch('?whereNow=COSTING&region=LOCAL&scope=all'), { whereNow: 'COSTING', region: 'LOCAL', scope: 'all' });
    assert.deepEqual(salesFiltersFromSearch('?whereNow=DROP&region=MARS&scope=x&sentFrom=yesterday'), {});
    assert.deepEqual(salesFiltersFromSearch('?customer=Acme&dateFrom=2026-09-18&sentFrom=2026-12-01&region=NONE'), { customer: 'Acme', dateFrom: '2026-09-18', sentFrom: '2026-12-01', region: 'NONE' });
  });

  it('company overview cards link only where the reader may go (item 30)', () => {
    const none = { technicalOffice: false, sales: false, costing: false, procurement: false, orders: false, masterData: false };
    for (const section of ['sales', 'technicalOffice', 'procurement', 'costing', 'orders', 'masterData']) assert.equal(overviewCardLink(section, 'x', none), null, section);
    const all = { technicalOffice: true, sales: true, costing: true, procurement: true, orders: true, masterData: true };
    // An engineer opens their own lists; the manager his Incoming page.
    assert.equal(overviewCardLink('technicalOffice', 'inBox', all), '/internal/technical-office?tab=quotations&card=inBox');
    // The overview counts the whole office's VIP requests; an engineer's VIP page shows only theirs: no link (review fx-4 #17).
    assert.equal(overviewCardLink('technicalOffice', 'vip', all), null);
    const manager = { ...all, technicalOfficeManager: true };
    assert.deepEqual(params(overviewCardLink('technicalOffice', 'vip', manager)!), { tab: 'incoming', view: 'open', source: 'VIP' });
    assert.deepEqual(params(overviewCardLink('technicalOffice', 'late', manager)!), { tab: 'incoming', view: 'open', due: 'late', source: 'SALES' });
    assert.equal(overviewCardLink('costing', 'box', all), '/internal/costing?tab=quotation_box');
    // Procurement and Planning have their own pages; Orders opens Order Release on the card's stage.
    assert.equal(overviewCardLink('procurement', 'atProcurement', all), '/internal/procurement');
    assert.equal(overviewCardLink('planning', 'released', { ...all, planning: true }), '/internal/planning');
    assert.equal(overviewCardLink('planning', 'released', all), null);
    assert.equal(overviewCardLink('orders', 'financialRelease', all), '/internal/order-release?stage=FINANCIAL_RELEASE');
    assert.equal(overviewCardLink('masterData', 'customers', all), '/internal/master-data');
    assert.deepEqual(params(overviewCardLink('sales', 'returned', all)!), { tab: 'technical_path', whereNow: 'RETURNED', scope: 'all' });
    assert.deepEqual(params(overviewCardLink('sales', 'sentToday', all, '2026-12-17')!), { tab: 'technical_path', scope: 'all', sentFrom: '2026-12-17' });
    assert.deepEqual(params(overviewFlowLink(['DRAFT', 'RETURNED'], all)!), { tab: 'technical_path', whereNow: 'DRAFT,RETURNED', scope: 'all' });
    assert.equal(overviewFlowLink(['COSTING'], none), null);
    assert.equal(overviewCardLink('procurement', 'answeredToday', all), null, 'today\'s answers have no list');
    assert.equal(overviewCardLink('unknown', 'x', all), null);
  });
});

const summary: AssignSummary = {
  generatedAt: '2026-12-17T08:00:00.000Z',
  cards: Object.fromEntries(ASSIGN_CARDS.map((c) => [c.view, { sales: 2, vip: 1, total: 3 }])) as AssignSummary['cards'],
  engineers: [
    { id: 'a', name: 'Adel', teamName: 'Export Europe', marketRegion: 'EXPORT_EUROPE', open: 0, late: 0 },
    { id: 'b', name: 'Basma', teamName: 'Local', marketRegion: 'LOCAL', open: 3, late: 0 },
    { id: 'c', name: 'Camal', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 1 },
    { id: 'd', name: 'Dina', teamName: 'Local', marketRegion: 'LOCAL', open: 1, late: 0 },
  ],
};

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

describe('Assign screen rules (items 1, 34)', () => {
  it('eight cards, no tabs; views and sources are checked', () => {
    assert.equal(ASSIGN_CARDS.length, 8);
    assert.equal(isAssignView('near_limit'), true);
    assert.equal(isAssignView('box'), false);
    assert.equal(isAssignSource('VIP'), true);
    assert.equal(isAssignSource('vip'), false);
  });

  it('a card counts the chosen source', () => {
    assert.equal(cardCount(summary, 'late', ''), 3);
    assert.equal(cardCount(summary, 'late', 'SALES'), 2);
    assert.equal(cardCount(summary, 'late', 'VIP'), 1);
    assert.equal(cardCount(null, 'late', ''), null);
  });

  it('the manager may assign an open Sales row (path rule) or a VIP row not done; an engineer may not assign', () => {
    const mgr = { id: 'm', roles: ['TECHNICAL_OFFICE_MANAGER'] };
    assert.equal(canAssignRow(row(), mgr), true);
    assert.equal(canAssignRow(row(), { id: 'e', roles: ['TECHNICAL_OFFICE_ENGINEER'] }), false);
    assert.equal(canAssignRow(row({ flow: { stage: 'COSTING', toStatus: 'RELEASED', holderUserId: null } }), mgr), false);
    assert.equal(canAssignRow(row({ kind: 'VIP', requestIds: ['t1'], assignableRequestIds: ['t1'], flow: null }), mgr), true);
    assert.equal(canAssignRow(row({ kind: 'VIP', requestIds: ['t1'], assignableRequestIds: ['t1'], flow: null, status: 'done' }), mgr), false);
    // Every open cable already built: nothing the workflow lets the manager assign (review fx-4 #2).
    assert.equal(canAssignRow(row({ kind: 'VIP', requestIds: ['t1'], assignableRequestIds: [], flow: null }), mgr), false);
  });

  it('a row opens the TO quotation page or the VIP build page of its inquiry, done or not (review fx-4 #14)', () => {
    assert.equal(assignRowLink(row()), '/internal/technical-office/quotations/inq-1');
    assert.equal(assignRowLink(row({ kind: 'VIP', requestIds: ['t 1', 't2'], vipGroupKey: 'inq-1' })), vipCableBuildPath('inq-1'));
    assert.equal(assignRowLink(row({ kind: 'VIP', requestIds: ['t9'], inquiryId: null, vipGroupKey: 'request:t9', status: 'done' })), vipCableBuildPath('request:t9'));
  });

  it('a VIP Assign that moved only some cables says which did not move (review fx-4 #2)', () => {
    assert.deepEqual(vipAssignOutcome(2, []), { ok: true, message: null });
    const some = vipAssignOutcome(3, [{ requestNumber: 'TCR-2', message: 'A request in state CABLE_CREATED cannot be assigned.' }]);
    assert.equal(some.ok, false);
    assert.match(some.message!, /Assigned 2 of 3 cable requests\. Not assigned: TCR-2/);
    const none = vipAssignOutcome(1, [{ requestNumber: 'TCR-1', message: 'Denied.' }]);
    assert.match(none.message!, /Assign did not go through/);
  });

  it('suggests the least loaded engineer of the row’s team first and leaves out the current one', () => {
    const list = engineerChoices(summary, { marketRegion: 'LOCAL', assigneeId: null });
    assert.deepEqual(list.map((e) => e.id), ['d', 'c', 'b', 'a']);
    assert.deepEqual(list.map((e) => e.suggested), [true, false, false, false]);
    assert.deepEqual(engineerChoices(summary, { marketRegion: 'LOCAL', assigneeId: 'd' }).map((e) => e.id), ['c', 'b', 'a']);
    assert.equal(engineerChoices(summary, { marketRegion: null, assigneeId: null })[0].id, 'a', 'no region: least loaded in the office');
  });

  it('suggests only an engineer of the row’s region team; no team, other regions and managers stay selectable below', () => {
    const office: AssignSummary = {
      ...summary,
      engineers: [
        { id: 'mgr', name: 'Manager Mona', teamName: 'Local', marketRegion: 'LOCAL', isManager: true, open: 0, late: 0 },
        { id: 'tarek', name: 'Eng. Tarek Hasan', teamName: null, marketRegion: null, open: 0, late: 0 },
        { id: 'eu', name: 'Adel', teamName: 'Export Europe', marketRegion: 'EXPORT_EUROPE', open: 0, late: 0 },
        { id: 'loc1', name: 'Basma', teamName: 'Local', marketRegion: 'LOCAL', open: 4, late: 0 },
        { id: 'loc2', name: 'Dina', teamName: 'Local', marketRegion: 'LOCAL', open: 2, late: 0 },
      ],
    };
    const local = engineerChoices(office, { marketRegion: 'LOCAL', assigneeId: null });
    assert.deepEqual(local.map((e) => e.id), ['loc2', 'loc1', 'eu', 'tarek', 'mgr'], 'region team, other teams, no team, managers');
    assert.deepEqual(local.filter((e) => e.suggested).map((e) => e.id), ['loc2']);
    assert.deepEqual(local.map((e) => e.group), ['team', 'team', 'other', 'other', 'other']);

    // A region no team covers: nobody is suggested, everyone can still be picked.
    const africa = engineerChoices(office, { marketRegion: 'EXPORT_AFRICA', assigneeId: null });
    assert.equal(africa.length, 5);
    assert.equal(africa.some((e) => e.suggested), false);

    // No region: the least loaded engineer with a team, never the manager or the engineer with no team.
    const none = engineerChoices(office, { marketRegion: null, assigneeId: null });
    assert.deepEqual(none.filter((e) => e.suggested).map((e) => e.id), ['eu']);
    assert.deepEqual(none.slice(-2).map((e) => e.id), ['tarek', 'mgr']);
  });

  it('More filters counts what is set besides Search', () => {
    assert.equal(moreFiltersCount(EMPTY_FILTER), 0);
    assert.equal(moreFiltersCount({ ...EMPTY_FILTER, search: 'x' }), 0);
    assert.equal(moreFiltersCount({ ...EMPTY_FILTER, region: 'LOCAL', salesUserId: 's1', hasAttachments: true }), 3);
  });
});
