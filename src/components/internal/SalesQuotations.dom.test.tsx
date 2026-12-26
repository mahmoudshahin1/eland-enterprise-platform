/**
 * Block 1 review, finding 3 (item 29), pressed in a real DOM (jsdom) with a mocked server: the Sales page has
 * Home, Quotations (one list with where each quotation is now) and Customer requests, plus one New Quotation
 * button. Old ?tab= links still open the same place. Also the Change owner panel (finding 1).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from './SalesQuotations';
import { SalesOwnerPanel } from '../quotation-flow/SalesOwnerPanel';
import { salesListSearch, salesQuotationSearch, salesWorkspaceRoute } from '../../app/salesWorkspaceRoute';
import { internalMenuItems, isInternalMenuItemActive } from '../../app/internalNavMenu';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab } from '../../app/shellRoutes';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { overview: true, salesQuotations: true } };
const salesManager: TestUser = { id: 'sm1', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { overview: true, salesQuotations: true } };

const pathOf = (url: string) => url.split('?')[0];

function route(call: FetchCall) {
  const p = pathOf(call.url);
  // q1 is a record the Technical Office path does not take (as a VIP inquiry): the register's editor opens it.
  if (p === '/api/quotation-flow/quotations/q1') return { body: { inquiryId: 'q1', recordNoun: 'Inquiry', onTechnicalOfficePath: false, isCurrent: true, stage: 'SALES', toStatus: 'NOT_SENT', availableActions: [], events: [], versions: [] } };
  if (p === '/api/quotation-flow/sales/quotations') return { body: { page: 1, pageSize: 25, total: 0, rows: [] } };
  if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: { all: 2 }, canAssign: false } };
  return undefined;
}

describe('Sales page views (item 29)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  /** The path over the title ("Home / My Quotations / Customer requests"): the last part is the page itself. */
  const path = (ui: Awaited<ReturnType<typeof mount>>) =>
    ui.all('[aria-label="Breadcrumb"] > span').map((t) => (t.textContent || '').replace(/^\//, '').replace(/\s*\(\d+\)$/, '').trim());
  const here = (ui: Awaited<ReturnType<typeof mount>>) => path(ui).at(-1);

  it('shows Home, My Quotations and Customer requests, and one New Quotation button (R5: Home in place of Dashboard)', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=requests');
    assert.deepEqual(path(ui), ['Home', 'My Quotations', 'Customer requests']);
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
    await ui.click(ui.button('My Quotations'));
    assert.equal(ui.where.search, '?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotations-list"]')), 'the quotations list');
    assert.equal(here(ui), 'My Quotations');
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/sales/quotations'), 'the list read');
    assert.match(ui.byTestId('sales-open-requests').textContent || '', /^Customer requests \(\d+\)$/, 'the button keeps the count of the requests');
    await ui.click(ui.byTestId('sales-open-requests'));
    assert.equal(ui.where.search, '?tab=requests');
    await ui.unmount();
  });

  it('old ?tab= links still open the same place', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    // R2: the old Technical Office path link opens the quotation itself (its page; here the path does not take the
    // record, so the register's editor), not the list.
    let ui = await mount(<SalesQuotations />, '/internal/quotations?tab=technical_path&inquiry=q1');
    assert.ok(!path(ui).includes('My Quotations') && !ui.host.querySelector('[data-testid="sales-open-requests"]'), 'an open quotation has its own header');
    assert.equal(ui.host.querySelector('[data-testid="sales-quotations-list"]'), null);
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/quotations/q1'), 'the quotation');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-editor"]')), 'the quotation opened');
    await ui.unmount();

    ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations&selected=q1');
    assert.ok(ui.host.querySelector('[data-testid="sales-quotations-list"]'));
    await ui.unmount();

    ui = await mount(<SalesQuotations />, '/internal/quotations?tab=custom_cables');
    assert.equal(here(ui), 'Customer requests');
    await ui.unmount();
  });

  it('a quotation link opens the editor, and Back returns to the list', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    assert.ok(ui.host.querySelector('[data-testid="sales-quotation-editor"]'));
    await ui.click(ui.byTestId('sales-back-to-quotations'));
    assert.ok(ui.host.querySelector('[data-testid="sales-quotations-list"]'));
    await ui.unmount();
  });

  it('Home and New Quotation open their own pages', async () => {
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.click(ui.button('Home'));
    assert.equal(ui.where.path, internalPathForTab('overview'), 'the Sales home page (/internal)');
    await ui.unmount();
    const ui2 = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui2.click(ui2.byTestId('sales-new-inquiry'));
    assert.equal(ui2.where.path, INTERNAL_NEW_INQUIRY_PATH);
    assert.equal(ui2.host.querySelector('[data-testid="sales-new-inquiry"]'), null, 'New Quotation is its own page');
    await ui2.unmount();
  });
});

describe('Sales Quotations list: default scope and Owner column (clean-install finding)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });
  const row = {
    inquiryId: 'q9', inquiryNumber: 'QUO-26-00009', versionNo: 1, isUpdate: false, customerName: 'Delta Grid', projectName: 'Substation',
    marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'SALES', toStatus: 'NOT_SENT', whereNow: 'With Sales',
    counters: { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 }, versions: [], departmentNow: { department: null, label: null, workingDays: 0 }, versionCreatedAt: '2026-12-01T00:00:00Z',
    salesOwnerName: 'Rana Rep',
  };
  const listRoute = (call: FetchCall) =>
    pathOf(call.url) === '/api/quotation-flow/sales/quotations' ? { body: { page: 1, pageSize: 25, total: 1, rows: [row] } } : route(call);
  const listCalls = (calls: FetchCall[]) => calls.filter((c) => pathOf(c.url) === '/api/quotation-flow/sales/quotations');

  it('a Sales manager opens on All, with the Owner column', async () => {
    const dom = installDom(salesManager, listRoute);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-path-owner"]')), 'the list row');
    const last = listCalls(dom.calls).pop()!;
    assert.equal(new URL(last.url, 'http://x').searchParams.get('scope'), null, 'every quotation, not only his own');
    assert.equal(ui.byTestId('sales-path-owner').textContent, 'Rana Rep');
    assert.ok(ui.all('[data-testid="sales-path-table"] th').some((th) => th.textContent === 'Owner · Region'));
    await ui.unmount();
  });

  it('a Sales representative still opens on Mine', async () => {
    const dom = installDom(salesRep, listRoute);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => listCalls(dom.calls).length > 0, 'the list read');
    assert.equal(new URL(listCalls(dom.calls).pop()!.url, 'http://x').searchParams.get('scope'), 'mine');
    await ui.unmount();
  });
});

describe('Sales address rules and sidebar highlight', () => {
  it('maps every old and new address to its view', () => {
    assert.equal(salesWorkspaceRoute('?tab=quotations').view, 'quotations');
    assert.equal(salesWorkspaceRoute('?tab=requests').view, 'requests');
    assert.equal(salesWorkspaceRoute('?tab=custom_cables').focusCustomCables, true);
    // R2: a quotation link, old or new, opens the quotation's page; ?selected= marks it in the list.
    assert.equal(salesWorkspaceRoute('?tab=technical_path&inquiry=q1').editInquiryId, 'q1');
    assert.equal(salesWorkspaceRoute('?tab=technical_path&inquiry=q1').listInquiryId, null);
    assert.equal(salesWorkspaceRoute('?tab=quotations&inquiry=q1').editInquiryId, 'q1');
    assert.equal(salesWorkspaceRoute('?inquiry=q1&section=offer').editInquiryId, 'q1');
    assert.deepEqual([salesWorkspaceRoute('?tab=quotations&selected=q1').editInquiryId, salesWorkspaceRoute('?tab=quotations&selected=q1').listInquiryId], [null, 'q1']);
    assert.equal(salesWorkspaceRoute('?tab=technical_path').view, 'quotations');
    assert.equal(salesQuotationSearch('q 1'), '?inquiry=q%201');
    assert.equal(salesListSearch('q1'), '?tab=quotations&selected=q1');
    assert.equal(salesListSearch(null), '?tab=quotations');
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
