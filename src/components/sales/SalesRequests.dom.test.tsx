/**
 * Customer requests in the approved look, in a real DOM (jsdom, mocked server): the rows of requests and of custom cables back from
 * Costing in the colour of their state, a row and Open open the request, and a reason step asks in its own dialog that Escape leaves first.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesCustomerRequestsView } from '../internal/SalesCustomerRequestsView';

const rep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const NOW = new Date().toISOString();
const flags = { canAssign: false, canTake: false, canRelease: true, canMarkWon: true, canMarkLost: true, canReturnToCosting: true, canReturnToTechnicalOffice: true };
const request = (id: string, state: string, over: Record<string, unknown> = {}) => ({
  id, inquiryNumber: `INQ26-0000${id}`, customerName: 'Nile Works', vip: false, tcrNumbers: ['TCR26-0088'], cableSummary: 'Cu / XLPE 4X70 mm2', cableCodes: [], lineCount: 3, value: 1200, currency: 'USD',
  assigneeUserId: 's1', assigneeName: 'Sara Sales', state, hasTechnicalOfficeLines: true, receivedAt: NOW, updatedAt: NOW, actions: flags, ...over,
});
const requests = [request('1', 'IN_PROGRESS'), request('2', 'RETURNED'), request('3', 'WON'), request('4', 'QUOTED', { cancelRequestPending: true })];
const cable = {
  id: 'c1', requestNumber: 'CCR26-00066', state: 'SALES_READY', inquiryId: null, inquiryNumber: 'INQ26-00230', customerName: 'Orion', lineId: 'l1', lineNumber: 1, description: 'Al / XLPE 1X300 mm2',
  requestedLengthMeters: 3000, requestedQuantity: 1, configuration: null, holderUserId: null, holderName: null, createdMaterialNumber: null, lastReason: null, lineCosted: true, processCode: 'STANDARD_WORKFLOW',
  approvedByUserName: null, approvedAt: null, createdAt: NOW, updatedAt: NOW,
};
const detail = {
  inquiry: { id: '1', inquiryNumber: 'INQ26-00001', status: 'READY', customerName: 'Nile Works', contactPerson: null, currency: 'USD', incoterms: null, paymentTerms: null, deliveryTerms: null, projectName: null, requestedDeliveryDate: null, notes: null, outcome: null, outcomeReason: null, quotation: null },
  vip: false, assigneeUserId: 's1', assigneeName: 'Sara Sales', state: 'IN_PROGRESS', lines: [], tcrs: [], timeline: { steps: [], total: '1 d' }, actions: flags,
};
const route = (call: FetchCall) => {
  const path = call.url.split('?')[0];
  if (path === '/api/sales-workbench') return { body: { requests, statusCounts: { all: 4, ready: 0, inProgress: 1, quoted: 1, won: 1, lostReturned: 1, cancelledByCustomer: 0 }, canAssign: false } };
  if (path === '/api/sales-workbench/sales-users') return { body: { users: [] } };
  if (path.startsWith('/api/sales-workbench/1')) return { body: { detail: call.method === 'GET' ? detail : { ...detail, state: 'LOST' } } };
  if (call.url.includes('stage=sales')) return { body: { requests: [cable], statusCounts: { all: 1 } } };
  return undefined;
};

describe('Customer requests of Sales', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  afterEach(() => {
    env?.restore();
    env = null;
  });
  const start = async () => {
    env = installDom(rep, route);
    const ui = await mount(<SalesCustomerRequestsView focusRequestId={null} focusCustomCables={false} onCount={() => undefined} onOpenQuotation={() => undefined} />, '/internal/quotations?tab=requests');
    await ui.waitFor(() => ui.all('tr[id^="sales-request-"]').length === 4 && ui.text().includes('CCR26-00066'), 'both lists');
    return ui;
  };

  it('a row takes the colour of its state and never the late red; the cable row says where it is', async () => {
    const ui = await start();
    assert.deepEqual(ui.all('tr[id^="sales-request-"]').map((r) => r.getAttribute('data-tone')), ['info', 'returned', 'ok', 'warn']);
    assert.match(ui.byTestId('sales-row-cancel-requested').textContent || '', /Cancel requested/);
    const cables = ui.byTestId('sales-custom-cables');
    assert.equal(cables.querySelector('li')?.getAttribute('data-tone'), 'warn');
    assert.match(cables.textContent || '', /INQ26-00230 · line 1 · CCR26-00066.*3,000 m requested.*awaiting release/);
    assert.ok(!/Release to Customer/.test(cables.textContent || ''), 'the release is a step of the opened request, not of the row');
    assert.ok(ui.button('Open', cables));
    await ui.unmount();
  });

  it('a reason step asks in its own dialog, needs a reason, and Escape leaves the step before the request', async () => {
    const ui = await start();
    await ui.click(ui.all('tr[id="sales-request-1"] td')[1]);
    await ui.waitFor(() => ui.all('[data-testid="sales-more-actions"]').length === 1, 'the request');
    const more = () => ui.byTestId('sales-more-actions');
    const escape = async () => {
      const w = (globalThis as unknown as { window: Window & typeof globalThis }).window;
      await act(async () => {
        w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
      });
    };
    await ui.click(ui.button(/^Mark lost/, more()));
    assert.equal((ui.button('Confirm lost') as HTMLButtonElement).disabled, true, 'a reason is required');
    await escape();
    assert.equal(ui.all('button').filter((b) => b.textContent === 'Confirm lost').length, 0, 'the step is left');
    assert.equal(ui.all('[data-testid="sales-drawer"]').length, 1, 'the request stays open');
    await ui.click(ui.button(/^Mark lost/, more()));
    const box = ui.all('[role="dialog"] textarea').at(-1) as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'The price was high.');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await ui.click(ui.button('Confirm lost'));
    const sent = env!.calls.find((c) => c.method === 'POST' && c.url.startsWith('/api/sales-workbench/1'));
    assert.equal((sent?.body as { reason?: string }).reason, 'The price was high.');
    await escape();
    await ui.unmount();
  });
});
