/**
 * B1, pressed in a real DOM (jsdom) with a mocked server: the Sales quotations list's new filters (Created From /
 * To, customer, Sales owner for a manager, transaction type, Has attachments, rows per page), the Created column,
 * the filters kept in the address, and Take on an unowned quotation (the list row and the quotation page's header).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const salesManager: TestUser = { id: 'sm1', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];
const LIST = '/api/quotation-flow/sales/quotations';

const counters = { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 };
const row = (over: Record<string, unknown> = {}) => ({
  inquiryId: 'q9', inquiryNumber: 'QUO-26-00009', versionNo: 1, isUpdate: false, customerName: 'Delta Grid', projectName: 'Substation',
  marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'SALES', toStatus: 'NOT_SENT', whereNow: 'With Sales',
  counters, versions: [], departmentNow: { department: null, label: null, workingDays: 0 }, versionCreatedAt: '2026-12-01T10:00:00Z',
  salesOwnerName: 'Rana Rep', ...over,
});

/** A list server: rows answer every read; Take marks the row taken. */
function server(opts: { takeable?: boolean; takeStatus?: number } = {}) {
  let taken = false;
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === LIST) {
      const r = opts.takeable && !taken ? row({ salesOwnerName: null, canTakeOwnership: true }) : row(taken ? { salesOwnerName: 'Sara Sales' } : {});
      return { body: { page: 1, pageSize: Number(new URL(call.url, 'http://x').searchParams.get('pageSize') || 25), total: 1, rows: [r] } };
    }
    if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: { all: 0 }, canAssign: false } };
    if (p === '/api/sales-workbench/sales-users') return { body: { users: [{ userId: 'u7', name: 'Rana Rep' }, { userId: 'u8', name: 'Omar Rep' }] } };
    if (p === '/api/rfq-intake/customers') {
      return { body: { customers: [{ id: 'c1', code: 'C-1', name: 'Delta Grid', defaultInquiryProcessCode: 'STANDARD_WORKFLOW', defaultCurrency: 'EGP', paymentTerms: null, contacts: [] }] } };
    }
    if (p === '/api/quotation-flow/quotations/q9/take-ownership' && call.method === 'POST') {
      if (opts.takeStatus) return { status: opts.takeStatus, body: { error: 'This quotation already has a Sales owner. Ask your Sales manager to change the owner.', code: 'CONFLICT' } };
      taken = true;
      return { body: { inquiryId: 'q9' } };
    }
    return undefined;
  };
}

const listParams = (calls: FetchCall[]) => {
  const last = calls.filter((c) => pathOf(c.url) === LIST).pop();
  return new URL(last!.url, 'http://x').searchParams;
};

type Ui = Awaited<ReturnType<typeof mount>>;
/** Types into an input the way a user does (React reads the native value setter). */
async function typeInto(ui: Ui, el: HTMLInputElement, value: string) {
  const { act } = await import('react');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await ui.waitFor(() => true);
}
const settleDebounce = (ui: Ui) => ui.waitFor(() => true).then(() => new Promise((r) => setTimeout(r, 350)));

describe('Sales list: more filters (B1)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('Created from / to go to the server and into the address, with a Created column', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-path-created"]')), 'the list row');
    assert.ok(ui.all('[data-testid="sales-path-table"] th').some((th) => th.textContent === 'Quotation · Created'));
    assert.match(ui.byTestId('sales-path-created').textContent ?? '', /2026/);
    await typeInto(ui, ui.byTestId('sales-filter-created-from') as HTMLInputElement, '2026-12-01');
    await typeInto(ui, ui.byTestId('sales-filter-created-to') as HTMLInputElement, '2026-12-31');
    await ui.waitFor(() => listParams(dom.calls).get('dateTo') === '2026-12-31', 'the list read with the dates');
    assert.equal(listParams(dom.calls).get('dateFrom'), '2026-12-01');
    const address = new URLSearchParams(ui.where.search);
    assert.equal(address.get('dateFrom'), '2026-12-01');
    assert.equal(address.get('dateTo'), '2026-12-31');
    assert.equal(address.get('tab'), 'quotations', 'the tab stays');
    await ui.unmount();
  });

  it('a range the wrong way round is not sent and says why', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await typeInto(ui, ui.byTestId('sales-filter-created-to') as HTMLInputElement, '2026-12-01');
    await typeInto(ui, ui.byTestId('sales-filter-created-from') as HTMLInputElement, '2026-12-10');
    assert.match(ui.text(), /Created from must be on or before Created to/);
    assert.equal(listParams(dom.calls).get('dateFrom'), null, 'no read with the impossible range');
    await ui.unmount();
  });

  it('the customer picker filters by the customer picked, and clears', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    const search = ui.host.querySelector<HTMLInputElement>('[data-testid="sales-more-filters"] input[role="combobox"]')!;
    search.dispatchEvent(new Event('focus'));
    await typeInto(ui, search, 'delta');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[role="option"]')), 'the customer options');
    await ui.click(ui.host.querySelector<HTMLElement>('[role="option"]')!);
    await ui.waitFor(() => listParams(dom.calls).get('customer') === 'Delta Grid', 'the list read for the customer');
    assert.match(ui.byTestId('sales-filter-customer-chosen').textContent ?? '', /Delta Grid/);
    assert.equal(new URLSearchParams(ui.where.search).get('customer'), 'Delta Grid');
    await ui.click(ui.button(/Clear the customer filter/));
    await ui.waitFor(() => listParams(dom.calls).get('customer') === null, 'the customer filter removed');
    await ui.unmount();
  });

  it('a Sales manager filters by Sales owner; a representative has no owner filter', async () => {
    let dom = installDom(salesManager, server());
    restore = dom.restore;
    let ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => ui.all('[data-testid="sales-filter-owner"] option').length === 3, 'the Sales users');
    await ui.change(ui.byTestId('sales-filter-owner') as HTMLSelectElement, 'u8');
    await ui.waitFor(() => listParams(dom.calls).get('owner') === 'u8', 'the list read for the owner');
    assert.equal(listParams(dom.calls).get('scope'), null, 'still every quotation of that owner (All)');
    assert.equal(new URLSearchParams(ui.where.search).get('owner'), 'u8');
    await ui.unmount();
    restore();

    dom = installDom(salesRep, server());
    restore = dom.restore;
    ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-more-filters"]')), 'the filters');
    assert.equal(ui.host.querySelector('[data-testid="sales-filter-owner"]'), null);
    assert.ok(ui.host.querySelector('[aria-label="Whose quotations"]'), 'Mine / All stays');
    await ui.unmount();
  });

  it('transaction type, Has attachments and rows per page go to the server', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-page-size"]')), 'the pager');
    await ui.change(ui.byTestId('sales-filter-type') as HTMLSelectElement, 'Tender Inquiry');
    await ui.waitFor(() => listParams(dom.calls).get('transactionType') === 'Tender Inquiry', 'the type filter');
    await ui.click(ui.byTestId('sales-filter-attachments'));
    await ui.waitFor(() => listParams(dom.calls).get('hasAttachments') === 'true', 'the attachments filter');
    await ui.change(ui.byTestId('sales-page-size') as HTMLSelectElement, '50');
    await ui.waitFor(() => listParams(dom.calls).get('pageSize') === '50', 'fifty rows a page');
    const address = new URLSearchParams(ui.where.search);
    assert.equal(address.get('type'), 'Tender Inquiry');
    assert.equal(address.get('attachments'), '1');
    assert.equal(address.get('pageSize'), '50');
    // Clear these filters removes them all at once.
    await ui.click(ui.button('Clear these filters'));
    await ui.waitFor(() => listParams(dom.calls).get('transactionType') === null && listParams(dom.calls).get('hasAttachments') === null, 'filters cleared');
    await ui.unmount();
  });

  it('a link (or Back) with filters in the address opens the list already filtered', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(
      <SalesQuotations />,
      '/internal/quotations?tab=quotations&dateFrom=2026-11-01&dateTo=2026-11-30&type=Sales+Quotation&attachments=1&q=sub&pageSize=100&customer=Delta+Grid'
    );
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === LIST), 'the list read');
    await settleDebounce(ui);
    const p = listParams(dom.calls);
    assert.equal(p.get('dateFrom'), '2026-11-01');
    assert.equal(p.get('dateTo'), '2026-11-30');
    assert.equal(p.get('transactionType'), 'Sales Quotation');
    assert.equal(p.get('hasAttachments'), 'true');
    assert.equal(p.get('search'), 'sub');
    assert.equal(p.get('pageSize'), '100');
    assert.equal(p.get('customer'), 'Delta Grid');
    assert.equal((ui.byTestId('sales-filter-created-from') as HTMLInputElement).value, '2026-11-01');
    assert.equal((ui.byTestId('sales-filter-attachments') as HTMLInputElement).checked, true);
    await ui.unmount();
  });
});

describe('Take ownership (B1)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('a representative takes an unowned quotation from its list row', async () => {
    const dom = installDom(salesRep, server({ takeable: true }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-take-ownership"]')), 'the Take button');
    await ui.click(ui.byTestId('sales-take-ownership'));
    assert.equal(dom.calls.filter((c) => c.method === 'POST' && pathOf(c.url) === '/api/quotation-flow/quotations/q9/take-ownership').length, 1);
    assert.equal(ui.where.search.includes('inquiry='), false, 'Take does not open the quotation');
    await ui.waitFor(() => ui.byTestId('sales-path-owner').textContent === 'Sara Sales', 'the new owner in the row');
    assert.match(ui.byTestId('sales-list-notice').textContent ?? '', /QUO-26-00009 V1 is now yours/);
    assert.equal(ui.host.querySelector('[data-testid="sales-take-ownership"]'), null);
    await ui.unmount();
  });

  it('a refused take says why and keeps the list', async () => {
    const dom = installDom(salesRep, server({ takeable: true, takeStatus: 409 }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-take-ownership"]')), 'the Take button');
    await ui.click(ui.byTestId('sales-take-ownership'));
    await ui.waitFor(() => /already has a Sales owner/.test(ui.byTestId('sales-list-notice').textContent ?? ''), 'the refusal');
    await ui.unmount();
  });

  it('no Take where the server did not allow it (an owned row)', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-path-owner"]')), 'the row');
    assert.equal(ui.host.querySelector('[data-testid="sales-take-ownership"]'), null);
    assert.equal(ui.byTestId('sales-path-owner').textContent, 'Rana Rep');
    await ui.unmount();
  });

  it('Take on the quotation page header makes the reader its owner', async () => {
    let taken = false;
    const flow = () => ({
      inquiryId: 'q1', recordNoun: 'Quotation', inquiryNumber: 'QUO26-00002', versionNo: 1, isCurrent: true, customerName: 'Acme Cables',
      projectName: 'Substation 4', marketRegion: 'LOCAL', marketRegionLabel: 'Local', priority: 'NORMAL', stage: 'SALES', stageLabel: 'Sales',
      toStatus: 'NOT_SENT', toStatusLabel: 'Not sent', whereNow: 'With Sales', holderUserId: null, holderName: null, salesUserName: null,
      salesOwner: taken ? { userId: 's1', name: 'Sara Sales', changedByManager: false } : null, canTakeSalesOwnership: !taken,
      lastComment: null, stageEnteredAt: null, counters, availableActions: [], sendToTechnicalOfficeBlockedReason: null,
      containerStudyShownByDefault: false, sentToTechnicalOfficeAt: null, onTechnicalOfficePath: true, versions: [], events: [],
    });
    const route = (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/quotation-flow/quotations/q1/take-ownership' && call.method === 'POST') {
        taken = true;
        return { body: flow() };
      }
      if (p === '/api/quotation-flow/quotations/q1') return { body: flow() };
      if (p === '/api/inquiries/q1' && call.method === 'GET') {
        return {
          body: {
            inquiry: {
              id: 'q1', inquiryNumber: 'QUO26-00002', versionNo: 1, isCurrent: true, status: 'DRAFT', customerName: 'Acme Cables', currency: 'USD', lines: [], quotations: [],
              commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', workflowChannel: 'V2_CONFIGURATION' },
            },
          },
        };
      }
      if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
      if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: { all: 0 }, canAssign: false } };
      return undefined;
    };
    const dom = installDom(salesRep, route);
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-header"] [data-testid="sales-take-ownership"]')), 'Take in the header');
    assert.equal(ui.byTestId('sales-quotation-owner').textContent?.includes('Nobody yet'), true);
    await ui.click(ui.byTestId('sales-take-ownership'));
    assert.equal(dom.calls.filter((c) => c.method === 'POST' && pathOf(c.url) === '/api/quotation-flow/quotations/q1/take-ownership').length, 1);
    await ui.waitFor(() => /Sara Sales/.test(ui.byTestId('sales-quotation-owner').textContent ?? ''), 'the new owner on the page');
    assert.match(ui.text(), /This quotation is now yours/);
    assert.equal(ui.host.querySelector('[data-testid="sales-take-ownership"]'), null, 'no Take once owned');
    await ui.unmount();
  });
});
