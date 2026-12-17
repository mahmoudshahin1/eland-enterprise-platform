/**
 * Block 1 review, finding 3 (item 29), pressed in a real DOM (jsdom) with a mocked server: the Sales page has
 * Dashboard, Quotations (one list with where each quotation is now) and Customer requests, plus one New Quotation
 * button. Old ?tab= links still open the same place. Also the Change owner panel (finding 1).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from './SalesQuotations';
import { SalesOwnerPanel } from '../quotation-flow/SalesOwnerPanel';
import { salesWorkspaceRoute } from '../../app/salesWorkspaceRoute';
import { internalMenuItems, isInternalMenuItemActive } from '../../app/internalNavMenu';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab } from '../../app/shellRoutes';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { overview: true, salesQuotations: true } };
const salesManager: TestUser = { id: 'sm1', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { overview: true, salesQuotations: true } };

const pathOf = (url: string) => url.split('?')[0];

function route(call: FetchCall) {
  const p = pathOf(call.url);
  if (p === '/api/quotation-flow/sales/quotations') return { body: { page: 1, pageSize: 25, total: 0, rows: [] } };
  if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: { all: 2 }, canAssign: false } };
  return undefined;
}

describe('Sales page tabs (item 29)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const tabs = (ui: Awaited<ReturnType<typeof mount>>) =>
    ui.all('[aria-label="Sales workspace"] [role="tab"]').map((t) => ({ label: (t.textContent || '').replace(/\s*\(\d+\)$/, '').trim(), selected: t.getAttribute('aria-selected') === 'true' }));

  it('shows Dashboard, Quotations and Customer requests, and one New Quotation button', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=requests');
    assert.deepEqual(tabs(ui).map((t) => t.label), ['Dashboard', 'Quotations', 'Customer requests']);
    assert.deepEqual(tabs(ui).find((t) => t.selected)?.label, 'Customer requests');
    // Requests ready for Sales and custom cables back from Costing are one view.
    assert.match(ui.text(), /Requests ready for Sales/);
    assert.match(ui.text(), /Custom cables back from Costing/);
    const newButtons = ui.all('button').filter((b) => /New Quotation/i.test(b.textContent || ''));
    assert.equal(newButtons.length, 1, 'one New Quotation button');
    await ui.unmount();
  });

  it('Quotations opens the one list with where each quotation is now', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=requests');
    await ui.click(ui.button('Quotations'));
    assert.equal(ui.where.search, '?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotations-list"]')), 'the quotations list');
    assert.equal(tabs(ui).find((t) => t.selected)?.label, 'Quotations');
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/sales/quotations'), 'the list read');
    await ui.unmount();
  });

  it('old ?tab= links still open the same place', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    let ui = await mount(<SalesQuotations />, '/internal/quotations?tab=technical_path&inquiry=q1');
    assert.equal(tabs(ui).find((t) => t.selected)?.label, 'Quotations');
    assert.ok(ui.host.querySelector('[data-testid="sales-quotations-list"]'));
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/quotations/q1'), 'the quotation selected in the list');
    await ui.unmount();

    ui = await mount(<SalesQuotations />, '/internal/quotations?tab=custom_cables');
    assert.equal(tabs(ui).find((t) => t.selected)?.label, 'Customer requests');
    await ui.unmount();
  });

  it('a quotation link opens the editor, and Back returns to the list', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    assert.equal(tabs(ui).find((t) => t.selected)?.label, 'Quotations');
    assert.ok(ui.host.querySelector('[data-testid="sales-quotation-editor"]'));
    await ui.click(ui.byTestId('sales-back-to-quotations'));
    assert.ok(ui.host.querySelector('[data-testid="sales-quotations-list"]'));
    await ui.unmount();
  });

  it('Dashboard and New Quotation open their own pages', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.click(ui.button('Dashboard'));
    assert.equal(ui.where.path, internalPathForTab('sales_dashboard'));
    await ui.unmount();
    const ui2 = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui2.click(ui2.byTestId('sales-new-inquiry'));
    assert.equal(ui2.where.path, INTERNAL_NEW_INQUIRY_PATH);
    assert.equal(ui2.host.querySelector('[aria-label="Sales workspace"]'), null, 'New Quotation is its own page');
    await ui2.unmount();
  });
});

describe('Sales address rules and sidebar highlight', () => {
  it('maps every old and new address to its view', () => {
    assert.equal(salesWorkspaceRoute('?tab=quotations').view, 'quotations');
    assert.equal(salesWorkspaceRoute('?tab=requests').view, 'requests');
    assert.equal(salesWorkspaceRoute('?tab=custom_cables').focusCustomCables, true);
    assert.equal(salesWorkspaceRoute('?tab=technical_path&inquiry=q1').listInquiryId, 'q1');
    assert.equal(salesWorkspaceRoute('?inquiry=q1').editInquiryId, 'q1');
    assert.equal(salesWorkspaceRoute('?inquiry=q1&tab=workflow').editorWorkflowTab, true);
    assert.equal(salesWorkspaceRoute('?request=r1').view, 'requests');
    assert.equal(salesWorkspaceRoute('').view, 'requests');
  });

  it('the sidebar highlights the entry the address opens', () => {
    const items = internalMenuItems(['SALES_REPRESENTATIVE'], () => true);
    const quotations = items.find((i) => i.key === 'quotations')!;
    const requests = items.find((i) => i.key === 'customer_requests')!;
    assert.equal(quotations.path, '/internal/quotations?tab=quotations');
    assert.equal(isInternalMenuItemActive(quotations, '/internal/quotations', '?inquiry=q1'), true);
    assert.equal(isInternalMenuItemActive(requests, '/internal/quotations', '?tab=custom_cables'), true);
    assert.equal(isInternalMenuItemActive(quotations, '/internal/quotations', '?tab=technical_path'), true);
  });
});

describe('Change owner panel (item 0)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('a Sales manager changes the owner from the panel', async () => {
    const dom = installDom(salesManager, (call) => {
      const p = pathOf(call.url);
      if (p === '/api/sales-workbench/sales-users') return { body: { users: [{ userId: 'u2', name: 'Rana Rep' }] } };
      if (call.method === 'POST' && p === '/api/quotation-flow/quotations/q1/sales-owner') return { body: {} };
      return undefined;
    });
    restore = dom.restore;
    let changed = 0;
    const detail = { inquiryId: 'q1', salesOwner: { userId: 'u1', name: 'Away Rep', changedByManager: false }, canChangeSalesOwner: true };
    const ui = await mount(<SalesOwnerPanel token="tok" detail={detail} onChanged={() => (changed += 1)} />, '/internal/quotations');
    assert.match(ui.byTestId('sales-owner-name').textContent || '', /Away Rep/);
    await ui.click(ui.button('Change owner'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('option[value="u2"]')), 'the Sales users');
    const select = ui.host.querySelector<HTMLSelectElement>('#sales-owner-choice')!;
    const { act } = await import('react');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')!.set!;
      setter.call(select, 'u2');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ui.click(ui.button('Save owner'));
    const post = dom.calls.find((c) => c.method === 'POST' && pathOf(c.url) === '/api/quotation-flow/quotations/q1/sales-owner');
    assert.deepEqual(post?.body, { userId: 'u2' });
    assert.equal(changed, 1);
    await ui.unmount();
  });

  it('a Sales representative sees the owner but no Change owner button', async () => {
    const dom = installDom(salesRep, () => undefined);
    restore = dom.restore;
    const detail = { inquiryId: 'q1', salesOwner: { userId: 's1', name: 'Sara Sales', changedByManager: false }, canChangeSalesOwner: false };
    const ui = await mount(<SalesOwnerPanel token="tok" detail={detail} onChanged={() => undefined} />, '/internal/quotations');
    assert.match(ui.text(), /Sara Sales/);
    assert.equal(ui.all('button').some((b) => b.textContent?.trim() === 'Change owner'), false);
    await ui.unmount();
  });
});
