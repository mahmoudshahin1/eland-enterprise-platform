import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { salesOrderPagePath, salesPrimaryStep, SALES_TAB_ROLES, type SalesPathInput } from './salesPath';

const base: SalesPathInput = {
  canTake: false,
  working: true,
  issued: false,
  accepted: false,
  readyCustomCables: 0,
  hasQuotation: true,
  salesOrder: null,
};

describe('item 14: one sales path from the arriving quotation to the sales order', () => {
  it('walks take → approve → (customer accepts) → create sales order → open it on Sales Orders', () => {
    assert.equal(salesPrimaryStep({ ...base, canTake: true, working: false }), 'take');
    assert.equal(salesPrimaryStep(base), 'approve_issue', 'approve while it waits for sales');
    assert.equal(salesPrimaryStep({ ...base, issued: true }), 'none', 'waiting for the customer');
    assert.equal(salesPrimaryStep({ ...base, issued: true, accepted: true }), 'confirm_and_send_so', 'create the order once accepted');
    assert.equal(
      salesPrimaryStep({ ...base, issued: true, accepted: true, salesOrder: { id: 'so1', documentApprovedAt: null } }),
      'confirm_and_send_so',
      'an order that is not yet sent is still finished from the same button'
    );
    assert.equal(
      salesPrimaryStep({ ...base, issued: true, accepted: true, salesOrder: { id: 'so1', documentApprovedAt: '2026-12-16T00:00:00Z' } }),
      'open_sales_order'
    );
  });

  it('ready custom cables are revised and issued from the request itself', () => {
    assert.equal(salesPrimaryStep({ ...base, issued: true, readyCustomCables: 2 }), 'notify_customer');
  });

  it('links the order on the Sales Orders page', () => {
    assert.equal(salesOrderPagePath('so 1'), '/internal/sales-orders?view=orders&id=so%201');
  });

  it('the drawer has one primary action, uses the shared create flow and keeps every other action in the menu', () => {
    const drawer = readFileSync('src/components/sales/SalesRequestDrawer.tsx', 'utf8');
    assert.match(drawer, /useSalesOrderCreate\(/);
    assert.doesNotMatch(drawer, /createSalesOrderForInquiry/, 'no second create flow');
    assert.equal((drawer.match(/kind: 'primary'/g) || []).length, 1, 'only the picked step is primary');
    assert.doesNotMatch(drawer, /kind: 'accent'/);
    for (const id of ['take', 'approve_issue', 'notify_customer', 'confirm_and_send_so', 'open_sales_order']) {
      assert.match(drawer, new RegExp(`id: '${id}'[\\s\\S]{0,240}placed\\('${id}'\\)`), `${id} follows the state`);
    }
    for (const id of ['revise_v2', 'open_release', 'open_quotation']) {
      assert.match(drawer, new RegExp(`id: '${id}'[\\s\\S]{0,200}inMenu: true`), `${id} stays reachable in the menu`);
    }
    const hook = readFileSync('src/components/inquiry-quotation/useCreateSalesOrder.ts', 'utf8');
    assert.match(hook, /const flow = useSalesOrderCreate\(/, 'the inquiry page uses the same flow');
  });

  it('a Sales Requests row opens in place, and the Sales page keeps Quotations, Customer requests and New Quotation', () => {
    const wb = readFileSync('src/components/sales/SalesWorkbench.tsx', 'utf8');
    assert.match(wb, /shouldOpenOnRowClick\(event\)\) setDrawerId\(r\.id\)/);
    const page = readFileSync('src/components/internal/SalesQuotations.tsx', 'utf8');
    for (const view of ['quotations', 'requests']) assert.match(page, new RegExp(`selectView\\('${view}'\\)`));
    assert.match(page, /data-testid="sales-new-inquiry"/);
    const requests = readFileSync('src/components/internal/SalesCustomerRequestsView.tsx', 'utf8');
    assert.match(requests, /<SalesWorkbench/);
    assert.match(requests, /<CustomCableQueue stage="sales"/);
    assert.deepEqual(Object.keys(SALES_TAB_ROLES), ['quotations', 'requests', 'new_quotation']);
  });
});
