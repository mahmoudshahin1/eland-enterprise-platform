/**
 * Clean-install finding: the customer finance panel showed "+ Enter figures" and "Download Excel template" to roles
 * that may only read the figures. Finance (financeCollections) sees the entry buttons; Sales sees the figures only.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../dashboard/domTestHarness';
import { CrmFinanceView } from './CrmFinanceView';

const financeUser: TestUser = { id: 'f1', fullName: 'Fatma Finance', roles: ['FINANCE_USER'], permissions: { overview: true, financeCollections: true } };
const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { overview: true, salesQuotations: true } };

const customers = [{ id: 'c1', code: 'C-001', name: 'Delta Grid', status: 'ACTIVE', latest: null }];

function route(call: FetchCall) {
  if (call.url.split('?')[0] === '/api/crm/finance') return { body: { customers, source: 'Manual' } };
  return undefined;
}

describe('Customer finance panel: entry buttons only for Finance', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const labels = (ui: Awaited<ReturnType<typeof mount>>) => ui.all('button, label').map((b) => (b.textContent || '').trim());

  it('Finance sees the figures and the entry buttons', async () => {
    const dom = installDom(financeUser, route);
    restore = dom.restore;
    const ui = await mount(<CrmFinanceView />, '/internal/order-release');
    await ui.waitFor(() => /Delta Grid/.test(ui.text()), 'the customer row');
    const l = labels(ui);
    assert.ok(l.includes('+ Enter figures'));
    assert.ok(l.includes('Download Excel template'));
    assert.ok(l.some((t) => t.startsWith('Upload Excel')));
    assert.ok(l.includes('Update'));
    await ui.unmount();
  });

  it('Sales sees the figures without the entry buttons', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<CrmFinanceView />, '/internal/crm');
    await ui.waitFor(() => /Delta Grid/.test(ui.text()), 'the customer row');
    const l = labels(ui);
    assert.ok(!l.includes('+ Enter figures'));
    assert.ok(!l.includes('Download Excel template'));
    assert.ok(!l.some((t) => t.startsWith('Upload Excel')));
    assert.ok(!l.includes('Update'));
    await ui.unmount();
  });
});
