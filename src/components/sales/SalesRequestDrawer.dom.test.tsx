/**
 * Owner decision (26 Dec), pressed in a real DOM (jsdom) with a mocked server: an ordinary customer's request sent as a file opens in
 * Customer requests with its file, and its next step is the quotation page. An offer issued from this drawer to an ordinary customer can
 * be answered by Sales; the VIP customer's cannot.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesRequestDrawer } from './SalesRequestDrawer';

const rep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

const actions = { canAssign: false, canTake: false, canRelease: true, canMarkWon: false, canMarkLost: true, canReturnToCosting: false, canReturnToTechnicalOffice: false };
const detail = (over: Record<string, unknown>) => ({
  inquiry: { id: 'i1', inquiryNumber: 'INQ26-00031', customerName: 'Delta', projectName: null, currency: 'USD', status: 'DRAFT', quotation: null, outcomeReason: null },
  vip: false, assigneeUserId: 's1', assigneeName: 'Sara Sales', state: 'IN_PROGRESS', lines: [], tcrs: [],
  timeline: { steps: [], total: null }, actions, onPath: false, requestFiles: [], customerCancel: { request: null, inquiryCancelled: false, canDecide: false }, ...over,
});

function server(d: Record<string, unknown>, offer: Record<string, unknown> | null) {
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/sales-workbench/i1') return { body: { detail: d } };
    if (p === '/api/v2/inquiries/i1/quotation' && call.method === 'GET') return { body: { quotation: offer } };
    if (p === '/api/v2/inquiries/i1/quotation/customer-reply') {
      const open = { canRecord: true, recordRefusedReason: null, canCloseAsLost: false, decision: null, record: null, salesOutcome: null, salesOutcomeReason: null };
      return { body: { reply: call.method === 'POST' ? { ...open, canRecord: false, decision: { decision: 'ACCEPT', at: null, by: null, reason: null } } : open } };
    }
    return undefined;
  };
}

describe('Customer requests: the request drawer', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });
  const open = async (d: Record<string, unknown>, offer: Record<string, unknown> | null = null) => {
    const dom = installDom(rep, server(d, offer));
    restore = dom.restore;
    const opened: string[] = [];
    const ui = await mount(<SalesRequestDrawer requestId="i1" token="tok" onClose={() => undefined} onAct={async () => null} onChanged={() => undefined} onOpenQuotation={(id) => opened.push(id)} />, '/');
    await ui.waitFor(() => /INQ26-00031/.test(ui.text()), 'the request');
    return { dom, ui, opened };
  };
  const labels = (ui: Awaited<ReturnType<typeof mount>>) => ui.all('button').map((b) => b.textContent?.trim());

  it('a request sent as a file: the file is there, and Open the quotation is the one step to go on', async () => {
    const { ui, opened } = await open(detail({ onPath: true, requestFiles: [{ id: 'f1', fileName: 'BOQ.xlsx', byteSize: 10 }] }));
    assert.ok(ui.byTestId('sales-request-files').textContent?.includes('BOQ.xlsx'));
    assert.match(ui.text(), /The Technical Office adds the cables from the customer's request\./);
    assert.ok(!labels(ui).some((l) => /Approve Pricing|Generate draft quotation|Mark won/.test(l || '')));
    await ui.click(ui.button('Open the quotation'));
    assert.deepEqual(opened, ['i1']);
    await ui.unmount();
  });

  const issued = { id: 'v1', quotationNumber: 'QUO26-1', versionNo: 1, status: 'SUBMITTED', currency: 'USD', issuedAt: '2026-12-20T10:00:00Z', lines: [] };

  it('an offer issued from here to an ordinary customer: Sales records the answer with the same dialog', async () => {
    const { dom, ui } = await open(detail({}), issued);
    await ui.waitFor(() => labels(ui).includes('Record customer reply'), 'the step');
    await ui.click(ui.button('Record customer reply'));
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => dom.calls.some((c) => c.method === 'POST' && pathOf(c.url).endsWith('/customer-reply')), 'the reply');
    await ui.unmount();
  });

  it('the VIP request never offers it, and never asks the server', async () => {
    const { dom, ui } = await open(detail({ vip: true }), issued);
    assert.ok(!labels(ui).includes('Record customer reply'));
    assert.equal(dom.calls.some((c) => pathOf(c.url).endsWith('/customer-reply')), false);
    await ui.unmount();
  });
});
