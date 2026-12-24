import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterNotifications, isActionRequired, notificationBadge, notificationCounts } from './notificationCenter';
import { technicalOfficeTabFor } from './technicalOfficeLanding';
import { COSTING_NAV_GROUPS, costingNavKeyFor, costingSectionTabsFor, isCostingV3Page, resolveCostingPage } from '../components/costing/v3/costingV3Nav';

const rows = [
  { id: '1', read: false, eventCode: 'CUSTOMER_TO_TO', link: '/internal/technical-office?tab=custom_cables&request=r1' },
  { id: '2', read: true, eventCode: 'TO_TO_COSTING', link: '/internal/costing?request=r1' },
  { id: '3', read: false, eventCode: 'SALES_WON', link: '/internal/quotations' },
  { id: '4', read: false, eventCode: 'SOMETHING_OLD', link: '/internal/quotations?request=inq1' },
];

describe('Notification Center (rc6)', () => {
  it('filters All / Unread / Action required', () => {
    assert.equal(filterNotifications(rows, 'all').length, 4);
    assert.deepEqual(filterNotifications(rows, 'unread').map((r) => r.id), ['1', '3', '4']);
    // read rows never require action; deep links with ?request= count as work items
    assert.deepEqual(filterNotifications(rows, 'action').map((r) => r.id), ['1', '4']);
    assert.deepEqual(notificationCounts(rows), { all: 4, unread: 3, action: 2 });
    assert.equal(isActionRequired({ id: 'x', read: false, eventCode: 'QUOTATION_ISSUED' }), true);
  });

  it('badges notifications by department and audience', () => {
    assert.equal(notificationBadge(rows[0], 'internal').label, 'Technical Office');
    assert.equal(notificationBadge(rows[1], 'internal').label, 'Costing');
    assert.equal(notificationBadge(rows[2], 'internal').label, 'Sales');
    assert.equal(notificationBadge({ eventCode: 'SALES_ORDER_CREATED' }, 'internal').label, 'Orders');
    assert.equal(notificationBadge({ eventCode: 'QUOTATION_ISSUED' }, 'customer').label, 'Offer');
  });
});

describe('Action required: notifications that ask the receiver to act (clean-install finding)', () => {
  const to = (id: string) => `/internal/technical-office/quotations/${id}`;
  const flow = (step: string, link: string, read = false) => ({ id: step, read, eventCode: `QUOTATION_FLOW_${step}`, link });

  it('counts the hand-offs to the receiver', () => {
    for (const n of [
      flow('PROCUREMENT_REPLY', to('q1')), // Procurement answered the engineer
      flow('ASSIGN', to('q1')), // assigned to you
      flow('DELEGATE', to('q1')),
      flow('SEND_TO_TECHNICAL_OFFICE', to('q1')), // new in the box / back with you
      flow('RETURN_TO_BOX', to('q1')),
      flow('RETURN_TO_SALES', '/internal/quotations?inquiry=q1'), // released back to Sales
      flow('COSTING_COMPLETE', '/internal/quotations?inquiry=q1'),
      flow('SEND_TO_COSTING', '/internal/costing?tab=quotation_box&inquiry=q1'), // a question to Costing
      flow('COSTING_REPLY', '/internal/quotations?inquiry=q1'), // its answer to Sales
      flow('SEND_TO_PROCUREMENT', '/internal/procurement?inquiry=q1'), // a question to Procurement
      flow('RELEASE', '/internal/costing?tab=quotation_box&inquiry=q1'),
      flow('REJECT', '/internal/quotations?inquiry=q1'),
      { id: 'cancel', read: false, eventCode: 'CUSTOMER_CANCEL_REQUESTED', link: '/internal/quotations' },
    ]) {
      assert.equal(isActionRequired(n), true, `${n.eventCode} ${n.link}`);
    }
  });

  it('leaves the copies that only inform, and read notifications, out', () => {
    for (const n of [
      flow('HOLD', '/internal/quotations?inquiry=q1'),
      flow('HOLD', to('q1')),
      flow('NEW_VERSION', to('q1')),
      flow('NEW_VERSION', '/internal/costing?tab=quotation_box&inquiry=q1'),
      flow('SEND_TO_PROCUREMENT', to('q1')), // the manager's copy
      flow('RELEASE', '/internal/quotations?inquiry=q1'), // Sales hears it is with Costing
      flow('RELEASE', '/internal/planning?inquiry=q1'),
      flow('REJECT', to('q1')),
      flow('ASSIGN', to('q1'), true),
    ]) {
      assert.equal(isActionRequired(n), false, `${n.eventCode} ${n.link}`);
    }
  });

  it('a Technical Office engineer with assignments and answers sees them all under Action required', () => {
    const inbox = [
      flow('ASSIGN', to('a')),
      flow('PROCUREMENT_REPLY', to('a')),
      flow('SEND_TO_TECHNICAL_OFFICE', to('b')),
      flow('NEW_VERSION', to('c')),
      { id: 'tcr', read: false, eventCode: 'TO_ASSIGNED_TO_ENGINEER', link: '/internal/technical-office/vip-cables/i1' },
    ];
    assert.equal(notificationCounts(inbox).action, 4);
  });
});

describe('Technical Office 5-tab bar (rc6)', () => {
  it('maps every legacy tab onto the 5 tabs', () => {
    assert.deepEqual(technicalOfficeTabFor('mapping'), { tab: 'governance', governance: 'mapping' });
    assert.deepEqual(technicalOfficeTabFor('kpi'), { tab: 'governance', governance: 'kpi' });
    for (const retired of ['catalog', 'bom_materials', 'excel_sync', 'params', 'tcr'] as const) {
      assert.deepEqual(technicalOfficeTabFor(retired), { tab: 'custom_cables', governance: null });
    }
    assert.deepEqual(technicalOfficeTabFor('release'), { tab: 'release', governance: null });
  });
});

describe('Costing navigation (rc6: 18 entries → 6 sections)', () => {
  it('has exactly 6 sections and no Settings / Scrap Rules / Add BOM Line / step-wise bulk entries', () => {
    assert.equal(COSTING_NAV_GROUPS.length, 6);
    const labels = COSTING_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.label));
    for (const gone of ['Settings', 'Scrap Rules', 'Add BOM Line', 'Templates', 'Upload', 'Preview', 'Apply']) {
      assert.equal(labels.includes(gone), false, gone);
    }
    assert.equal(labels.filter((l) => /Bulk/i.test(l)).length, 1);
  });
  it('keeps old page deep links working inside their section', () => {
    assert.equal(costingNavKeyFor('readiness'), 'overview');
    assert.equal(costingNavKeyFor('raw_material_prices'), 'raw_materials');
    assert.equal(costingNavKeyFor('exchange_rates'), 'market_metals');
    assert.equal(costingSectionTabsFor('bom'), null);
    assert.equal(resolveCostingPage('scrap_rules'), 'costsheet_parameters');
    assert.equal(isCostingV3Page('validation'), true);
    assert.equal(isCostingV3Page('settings'), false);
  });
});
