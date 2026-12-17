/**
 * WP-F pure rules of the dashboards: where each card, chart part and attention item goes (item 31), the
 * Assign screen's row rules and engineer suggestions (items 1, 34), and the More filters count.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assignLink,
  attentionLink,
  engineerBoxLink,
  followNowLink,
  followUpLink,
  liveCardLink,
  overviewCardLink,
  parseFollow,
  salesFiltersFromSearch,
  salesListLink,
} from './dashboardLinks';
import { ASSIGN_CARDS, assignRowLink, canAssignRow, cardCount, engineerChoices, isAssignSource, isAssignView } from '../quotation-flow/AssignModel';
import { moreFiltersCount } from '../quotation-flow/ToFlowFilters';
import { EMPTY_FILTER, liveView } from '../quotation-flow/ToFlowModel';
import type { AssignRow, AssignSummary } from '../../services/technicalOfficeDashboardApiService';

const params = (link: string) => Object.fromEntries(new URL(link, 'http://x').searchParams);

describe('dashboard links (item 31)', () => {
  it('Assign, engineer box, live card and follow-up links carry their filters', () => {
    assert.equal(assignLink('late', { source: 'VIP' }), '/internal/technical-office?tab=quotations&view=late&source=VIP');
    assert.deepEqual(params(assignLink('open', { engineer: 'e1', region: 'LOCAL' })), { tab: 'quotations', view: 'open', engineer: 'e1', region: 'LOCAL' });
    assert.equal(engineerBoxLink('doneToday'), '/internal/technical-office?tab=quotations&card=doneToday');
    assert.equal(liveCardLink('late'), '/internal/technical-office?tab=quotations-live&card=late');
    assert.equal(followUpLink('office'), '/internal/technical-office?tab=quotations-live&follow=office');
    assert.equal(params(followUpLink('team', 'EXPORT_AFRICA')).follow, 'team:EXPORT_AFRICA');
  });

  it('parses ?follow= back and refuses anything else', () => {
    assert.deepEqual(parseFollow('office'), { scope: 'office', id: null });
    assert.deepEqual(parseFollow('engineer:e7'), { scope: 'engineer', id: 'e7' });
    assert.deepEqual(parseFollow('team:LOCAL'), { scope: 'team', id: 'LOCAL' });
    assert.equal(parseFollow('team:'), null);
    assert.equal(parseFollow('boss:1'), null);
    assert.equal(parseFollow(null), null);
  });

  it('an attention item opens a live card or an Assign card', () => {
    assert.equal(attentionLink({ screen: 'live', card: 'late' }), liveCardLink('late'));
    assert.equal(attentionLink({ screen: 'assign', view: 'unassigned', source: 'VIP' }), assignLink('unassigned', { source: 'VIP' }));
  });

  it('a follow-up "Now" card: my own page goes to my box; the manager to Assign filtered to the engineer or team', () => {
    assert.equal(followNowLink('late', 'engineer', 'e1', true), engineerBoxLink('late'));
    assert.equal(followNowLink('onHold', 'engineer', 'e1', true), engineerBoxLink('myWork'));
    assert.equal(followNowLink('vipOpen', 'engineer', 'e1', true), '/internal/technical-office/vip-cables');
    assert.deepEqual(params(followNowLink('late', 'engineer', 'e2', false)), { tab: 'quotations', view: 'late', engineer: 'e2' });
    assert.deepEqual(params(followNowLink('inBox', 'team', 'LOCAL', false)), { tab: 'quotations', view: 'unassigned', source: 'SALES', region: 'LOCAL' });
    assert.deepEqual(params(followNowLink('vipOpen', 'office', null, false)), { tab: 'quotations', view: 'open', source: 'VIP' });
  });

  it('Sales links: where-now becomes the Status filter; the team scope and region pass through, and are read back', () => {
    assert.deepEqual(params(salesListLink({ whereNow: 'COSTING', region: 'LOCAL', team: true })), { tab: 'technical_path', status: 'COSTING', region: 'LOCAL', scope: 'all' });
    assert.equal(params(salesListLink({ whereNow: 'RETURNED' })).status, 'SALES');
    assert.equal(params(salesListLink({ region: 'NONE' })).region, undefined);
    assert.deepEqual(salesFiltersFromSearch('?status=COSTING&region=LOCAL&scope=all'), { status: 'COSTING', region: 'LOCAL', scope: 'all' });
    assert.deepEqual(salesFiltersFromSearch('?status=DROP&region=MARS&scope=x'), {});
  });

  it('company overview cards link only where the reader may go (item 30)', () => {
    const none = { technicalOffice: false, sales: false, costing: false, procurement: false, orders: false, masterData: false };
    for (const section of ['sales', 'technicalOffice', 'procurement', 'costing', 'orders', 'masterData']) assert.equal(overviewCardLink(section, 'x', none), null, section);
    const all = { technicalOffice: true, sales: true, costing: true, procurement: true, orders: true, masterData: true };
    // An engineer opens their own lists; the manager the Assign screen.
    assert.equal(overviewCardLink('technicalOffice', 'inBox', all), '/internal/technical-office?tab=quotations&card=inBox');
    assert.equal(overviewCardLink('technicalOffice', 'vip', all), '/internal/technical-office/vip-cables');
    const manager = { ...all, technicalOfficeManager: true };
    assert.deepEqual(params(overviewCardLink('technicalOffice', 'vip', manager)!), { tab: 'quotations', view: 'open', source: 'VIP' });
    assert.deepEqual(params(overviewCardLink('technicalOffice', 'late', manager)!), { tab: 'quotations', view: 'late' });
    assert.equal(overviewCardLink('costing', 'box', all), '/internal/costing?tab=quotation_box');
    // Procurement and Planning have their own pages; Orders opens Order Release on the card's stage.
    assert.equal(overviewCardLink('procurement', 'atProcurement', all), '/internal/procurement');
    assert.equal(overviewCardLink('planning', 'released', { ...all, planning: true }), '/internal/planning');
    assert.equal(overviewCardLink('planning', 'released', all), null);
    assert.equal(overviewCardLink('orders', 'financialRelease', all), '/internal/order-release?stage=FINANCIAL_RELEASE');
    assert.equal(overviewCardLink('masterData', 'customers', all), '/internal/master-data');
    assert.equal(params(overviewCardLink('sales', 'returned', all)!).status, 'SALES');
    assert.equal(overviewCardLink('unknown', 'x', all), null);
  });

  it('the live dashboard cards added by items 16 and 36 filter the table', () => {
    assert.equal(liveView({ kind: 'card', card: 'nearLimit' }).filter.nearOnly, true);
    assert.equal(liveView({ kind: 'card', card: 'doneToday' }).scope, 'done_today');
    assert.equal(liveView({ kind: 'card', card: 'open' }).scope, 'all');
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
    assert.equal(canAssignRow(row({ kind: 'VIP', requestIds: ['t1'], flow: null }), mgr), true);
    assert.equal(canAssignRow(row({ kind: 'VIP', requestIds: ['t1'], flow: null, status: 'done' }), mgr), false);
  });

  it('a row opens the TO quotation page or the VIP request page', () => {
    assert.equal(assignRowLink(row()), '/internal/technical-office/quotations/inq-1');
    assert.equal(assignRowLink(row({ kind: 'VIP', requestIds: ['t 1', 't2'] })), '/internal/technical-office/requests/t%201');
    assert.equal(assignRowLink(row({ kind: 'VIP', requestIds: [] })), null);
  });

  it('suggests the least loaded engineer of the row’s team first and leaves out the current one', () => {
    const list = engineerChoices(summary, { marketRegion: 'LOCAL', assigneeId: null });
    assert.deepEqual(list.map((e) => e.id), ['d', 'c', 'b', 'a']);
    assert.deepEqual(list.map((e) => e.suggested), [true, false, false, false]);
    assert.deepEqual(engineerChoices(summary, { marketRegion: 'LOCAL', assigneeId: 'd' }).map((e) => e.id), ['c', 'b', 'a']);
    assert.equal(engineerChoices(summary, { marketRegion: null, assigneeId: null })[0].id, 'a', 'no region: least loaded in the office');
  });

  it('More filters counts what is set besides Search', () => {
    assert.equal(moreFiltersCount(EMPTY_FILTER), 0);
    assert.equal(moreFiltersCount({ ...EMPTY_FILTER, search: 'x' }), 0);
    assert.equal(moreFiltersCount({ ...EMPTY_FILTER, region: 'LOCAL', salesUserId: 's1', hasAttachments: true }), 3);
  });
});
