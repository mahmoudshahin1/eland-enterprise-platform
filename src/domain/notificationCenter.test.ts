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
