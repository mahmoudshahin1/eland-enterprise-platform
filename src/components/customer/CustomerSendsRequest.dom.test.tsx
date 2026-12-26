/**
 * Owner decision (26 Dec), pressed in a real DOM (jsdom) with a mocked server: an ordinary customer sends a request to Sales with a file
 * alone. With neither a file nor a cable the button says what is missing. The VIP customer still sends only what Calculate priced.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CustomerInquiryDetail } from './CustomerInquiryDetail';

const buyer: TestUser = { id: 'c1', fullName: 'Delta Buyer', roles: ['CUSTOMER_ADMIN'], permissions: {}, userType: 'customer' };
const pathOf = (url: string) => url.split('?')[0];
const file = { id: 'f1', fileName: 'request.txt', mimeType: 'text/plain', byteSize: 7, uploadedBy: 'Delta Buyer', createdAt: '2026-12-26T08:00:00Z' };

/** A server that keeps what the customer attaches and sends. */
function server(start: Record<string, unknown> = {}) {
  let inquiry: Record<string, unknown> = {
    id: 'inq-1', inquiryNumber: 'INQ26-00901', customerId: 'c1', customerName: 'Delta', inquiryDate: '2026-12-26', currency: 'USD', status: 'DRAFT', incoterms: 'FOB',
    versionNo: 1, isCurrent: true, commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', workflowChannel: 'V2_CONFIGURATION' }, lines: [], quotations: [], attachments: [], ...start,
  };
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/inquiries/inq-1' && call.method === 'GET') return { body: { inquiry } };
    if (p === '/api/inquiries/inq-1/attachments' && call.method === 'POST') {
      inquiry = { ...inquiry, attachments: [file] };
      return { status: 201, body: { attachment: file } };
    }
    if (p === '/api/inquiries/inq-1/send-to-sales' && call.method === 'POST') {
      inquiry = { ...inquiry, commercialMetadata: { ...(inquiry.commercialMetadata as object), submittedToSales: true, portalLifecycle: 'NOT_SUBMITTED' } };
      return { body: { inquiry, alreadySent: false } };
    }
    return undefined;
  };
}

type Ui = Awaited<ReturnType<typeof mount>>;
const sendButton = (ui: Ui) => ui.host.querySelector<HTMLButtonElement>('[data-action="inquiry-send-to-sales"]');
const sends = (calls: FetchCall[]) => calls.filter((c) => c.method === 'POST' && pathOf(c.url).endsWith('/send-to-sales'));

/** The browser's file reader, for Node's File (jsdom's does not read it). */
class TestFileReader {
  result = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readAsDataURL(f: File) {
    void f.arrayBuffer().then((b) => {
      this.result = `data:text/plain;base64,${Buffer.from(b).toString('base64')}`;
      this.onload?.();
    });
  }
}

describe('An ordinary customer sends the request to Sales', { skip }, () => {
  let restore: (() => void) | null = null;
  const saved = ['CustomEvent', 'FileReader'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  afterEach(() => {
    restore?.();
    restore = null;
    for (const [k, d] of saved) d ? Object.defineProperty(globalThis, k, d) : Reflect.deleteProperty(globalThis, k);
  });
  const open = async (start?: Record<string, unknown>) => {
    const dom = installDom(buyer, server(start));
    restore = dom.restore;
    Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'FileReader', { value: TestFileReader, configurable: true, writable: true });
    const ui = await mount(<CustomerInquiryDetail inquiryId="inq-1" onBack={() => undefined} />, '/');
    await ui.waitFor(() => /INQ26-00901/.test(ui.text()), 'the inquiry');
    return { dom, ui };
  };

  it('nothing on it yet: the button is off and says a file or a cable is missing; a file alone turns it on and sends it', async () => {
    const { dom, ui } = await open();
    const button = sendButton(ui)!;
    assert.equal(button.textContent?.trim(), 'Send to Sales');
    assert.equal(button.disabled, true);
    assert.match(ui.host.innerHTML, /Your request is empty\. Attach a file with what you need, or add at least one cable/);
    assert.match(ui.text(), /Add your first cable, or attach a file with what you need/);

    await ui.click(ui.byTestId('customer-attach-request'));
    const input = ui.all('input[type="file"]').find((el) => el.closest('label')?.textContent?.includes('Upload File')) as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: [new File(['request'], 'request.txt', { type: 'text/plain' })], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await ui.waitFor(() => /request\.txt/.test(ui.text()) && sendButton(ui)?.disabled === false, 'the file, and the button on');

    await ui.click(sendButton(ui)!);
    await ui.waitFor(() => /Your request was sent to Sales\./.test(ui.text()), 'the confirmation');
    assert.equal(sends(dom.calls).length, 1);
    await ui.waitFor(() => !sendButton(ui), 'no second send');
    await ui.unmount();
  });

  it('cable lines alone are enough too', async () => {
    const { ui } = await open({ lines: [{ id: 'l1', lineNumber: 1, cableDescription: 'NYY 4x16', requestedQuantity: 1, requestedLengthMeters: 1000 }] });
    assert.equal(sendButton(ui)!.disabled, false);
    await ui.unmount();
  });

  it('a quotation Sales made for this customer is not theirs to send', async () => {
    const { ui } = await open({ commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' } });
    assert.equal(sendButton(ui), null);
    await ui.unmount();
  });

  it('the VIP customer: a file alone offers no send, and nothing speaks of a file', async () => {
    const { ui } = await open({ commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', workflowChannel: 'V2_CONFIGURATION' }, attachments: [file] });
    assert.equal(sendButton(ui), null);
    assert.equal(ui.host.querySelector('[data-testid="customer-attach-request"]'), null);
    assert.match(ui.text(), /Add your first cable to get started/);
    await ui.unmount();
  });
});
