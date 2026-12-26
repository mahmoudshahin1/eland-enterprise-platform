/**
 * The Sales Order form on the staff's order page, pressed in a real DOM (jsdom) with a mocked server: who may fill it in
 * and send it, the question before it is sent, and what the page says when the e-mail did not go out.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesOrderFormPanel } from '../common/SalesOrderFormPanel';
import { CommercialFulfillmentWorkspace } from './CommercialFulfillmentWorkspace';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const finance: TestUser = { id: 'f1', fullName: 'Fady Finance', roles: ['FINANCE_MANAGER'], permissions: { salesQuotations: true } };

const ORDER = {
  id: 'so-1', salesOrderNumber: 'SO26-00107', status: 'CONFIRMED', orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: 'c1', customerName: 'Delta Substations Co.',
  customerReference: 'DS-2291', shipTo: 'Cairo', integrationStatus: 'NOT_SENT', formDetails: { bank: 'First Bank' } as Record<string, string>, documentApprovedAt: null as string | null,
  lines: [{ id: 'l1', lineNumber: 1, materialNumber: '20010421', itemDescription: '4X70', quantity: 3, quantityUom: 'KM' }],
};

describe('Sales Order form on My Orders (jsdom)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const open = async (user: TestUser, over: Partial<typeof ORDER> = {}, approveAnswer: { status?: number; body: unknown } = { body: { message: 'Sales Order SO26-00107 approved and sent to the customer.', warnings: [] } }) => {
    let order = { ...ORDER, ...over };
    const dom = installDom(user, (call: FetchCall) => {
      if (call.url === '/api/sales-orders/so-1') return { body: { salesOrder: order } };
      if (call.url === '/api/sales-orders/so-1/form-details' && call.method === 'PUT') {
        order = { ...order, formDetails: call.body as Record<string, string> };
        return { body: { salesOrder: order } };
      }
      if (call.url === '/api/sales-orders/so-1/approve-document' && call.method === 'POST') {
        if ((approveAnswer.status ?? 200) < 400) order = { ...order, documentApprovedAt: '2026-12-26T10:00:00.000Z' };
        return approveAnswer;
      }
      return undefined;
    });
    restore = dom.restore;
    const ui = await mount(<CommercialFulfillmentWorkspace />, '/internal/sales-orders?view=orders&id=so-1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-order-form-panel"]')), 'the order');
    const writes = () => dom.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url}`);
    const has = (id: string) => Boolean(ui.host.querySelector(`[data-testid="${id}"]`));
    const type = (key: string, value: string) =>
      act(async () => {
        const el = ui.host.querySelector<HTMLInputElement>(`#so-form-${key}`)!;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      });
    return { dom, ui, writes, has, type };
  };

  it('Sales fills it in and saves; what is typed stays when the window is closed before saving', async () => {
    const { dom, ui, writes, has, type } = await open(sales);
    assert.equal(ui.all('h1').map((h) => h.textContent).join(), 'SO26-00107', 'the order is the page');
    await ui.click(ui.byTestId('sales-order-form-open'));
    assert.equal(ui.host.querySelector<HTMLInputElement>('#so-form-bank')!.value, 'First Bank');
    assert.equal(ui.all('[id^="so-form-"]').length, 21, 'every field of the form');
    await type('wfCode', 'WF-1107');
    await ui.click(ui.all('[role="dialog"] button[aria-label="Close"]')[0]);
    assert.match(ui.byTestId('sales-order-form-panel').textContent || '', /changes that are not saved yet/);
    await ui.click(ui.byTestId('sales-order-form-open'));
    assert.equal(ui.host.querySelector<HTMLInputElement>('#so-form-wfCode')!.value, 'WF-1107');
    await ui.click(ui.byTestId('sales-order-form-save'));
    await ui.waitFor(() => /SO26-00107 form saved\./.test(ui.text()), 'the saved note');
    assert.deepEqual(writes(), ['PUT /api/sales-orders/so-1/form-details']);
    assert.deepEqual(dom.calls.find((c) => c.method === 'PUT')!.body, { bank: 'First Bank', wfCode: 'WF-1107' });
    assert.equal(has('sales-order-form-save'), false, 'the window closed');
    assert.doesNotMatch(ui.byTestId('sales-order-form-panel').textContent || '', /not saved yet/);
    await ui.unmount();
  });

  it('nothing is sent to the customer before the question is answered; then it is approved and read-only', async () => {
    const { ui, writes, has } = await open(sales);
    await ui.click(ui.byTestId('sales-order-form-open'));
    await ui.click(ui.byTestId('sales-order-approve'));
    assert.match(ui.text(), /Approve SO26-00107 and e-mail the final PDF to the customer\? This cannot be undone\./);
    assert.deepEqual(writes(), [], 'only the question so far');
    await ui.click(ui.button('Cancel'));
    assert.equal(has('sales-order-approve-confirm'), false);
    assert.deepEqual(writes(), []);
    await ui.click(ui.byTestId('sales-order-approve'));
    await ui.click(ui.byTestId('sales-order-approve-confirm'));
    await ui.waitFor(() => /approved on 2026-12-26 and sent to the customer/.test(ui.text()), 'the approved stage');
    assert.deepEqual(writes(), ['PUT /api/sales-orders/so-1/form-details', 'POST /api/sales-orders/so-1/approve-document']);
    await ui.click(ui.byTestId('sales-order-form-open'));
    assert.equal(has('sales-order-approve') || has('sales-order-form-save'), false, 'nothing left to change');
    await ui.unmount();
  });

  it('says so when it was approved but the e-mail did not go out, and shows a refusal of the server', async () => {
    const mail = await open(sales, {}, { body: { message: 'Sales Order SO26-00107 approved and sent to the customer.', warnings: ['notification failed: smtp'] } });
    await mail.ui.click(mail.ui.byTestId('sales-order-form-open'));
    await mail.ui.click(mail.ui.byTestId('sales-order-approve'));
    await mail.ui.click(mail.ui.byTestId('sales-order-approve-confirm'));
    await mail.ui.waitFor(() => /the e-mail to the customer did not go out/.test(mail.ui.text()), 'the warning');
    await mail.ui.unmount();
    restore?.();

    const refused = await open(sales, {}, { status: 409, body: { error: 'Sales Order SO26-00107 is already approved and sent to the customer.' } });
    await refused.ui.click(refused.ui.byTestId('sales-order-form-open'));
    await refused.ui.click(refused.ui.byTestId('sales-order-approve'));
    await refused.ui.click(refused.ui.byTestId('sales-order-approve-confirm'));
    await refused.ui.waitFor(() => refused.ui.all('[role="alert"]').some((e) => /already approved/.test(e.textContent || '')), 'the reason');
    await refused.ui.unmount();
  });

  it('a draft order cannot be approved; a cancelled one and a Finance manager only read the form', async () => {
    const draft = await open(sales, { status: 'DRAFT' });
    await draft.ui.click(draft.ui.byTestId('sales-order-form-open'));
    assert.equal((draft.ui.byTestId('sales-order-approve') as HTMLButtonElement).disabled, true);
    assert.equal((draft.ui.byTestId('sales-order-form-save') as HTMLButtonElement).disabled, false);
    await draft.ui.unmount();
    restore?.();
    for (const [user, over] of [[finance, {}], [sales, { status: 'CANCELLED' }]] as const) {
      const view = await open(user, over);
      await view.ui.click(view.ui.byTestId('sales-order-form-open'));
      assert.equal(view.has('sales-order-approve') || view.has('sales-order-form-save'), false);
      assert.equal(view.ui.host.querySelector<HTMLInputElement>('#so-form-bank')!.closest('fieldset')!.disabled, true);
      await view.ui.unmount();
      restore?.();
    }
  });

  it('a customer sees only the stage of the document', async () => {
    const dom = installDom({ ...sales, userType: 'customer', roles: ['CUSTOMER'] }, () => undefined);
    restore = dom.restore;
    const ui = await mount(<SalesOrderFormPanel orderId="so-1" soNumber="SO26-00107" isCustomer confirmed formDetails={{ bank: 'First Bank' }} documentApprovedAt={null} token="tok" onChanged={() => undefined} />, '/customer/sales-orders');
    assert.match(ui.byTestId('sales-order-document-stage').textContent || '', /Preliminary Sales Order/);
    assert.equal(ui.all('button').length, 0);
    await ui.unmount();
  });
});
