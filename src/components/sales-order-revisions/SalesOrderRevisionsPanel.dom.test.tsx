/**
 * R13-10B, pressed in a real DOM (jsdom): the revisions of a Sales Order and "Approve Sales Order Amendment". The button is there only where the
 * server says the viewer is the quotation's Sales owner and needs a reason; Compare asks the server; nothing edits or deletes a revision.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import type { SalesOrderRevisionsDto } from '../../services/salesOrderRevisionApiService';
import { SalesOrderRevisionsPanel } from './SalesOrderRevisionsPanel';

const rep: TestUser = { id: 'r1', fullName: 'Rana Rep', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };

const rev = (n: number, over: Record<string, unknown> = {}) => ({
  id: `rev${n}`, revNo: n, label: `SO-001 Rev.${n}`, quotationId: `q${n + 1}`, quotationNumber: 'QUO-1', quotationVersionNo: n + 1, approvedBy: n === 0 ? 'Rana Rep' : 'Rana Rep', approvedAt: `2026-12-2${n}T10:00:00Z`,
  reason: n === 0 ? 'Revision 0: the order as it was created' : 'The customer asked for 12 km', previousRevisionId: n === 0 ? null : `rev${n - 1}`, amendmentId: n === 0 ? null : `am${n}`, lineCount: 2 + n, ...over,
});
const pendingAmendment = { id: 'am1', status: 'PENDING_APPROVAL' as const, path: 'A' as const, fromRevNo: 0, toQuotationId: 'q2', toQuotationNumber: 'QUO-1', toQuotationVersionNo: 2, preparedBy: 'Eland Customer', preparedAt: '2026-12-22T09:00:00Z', decidedBy: null, decidedAt: null, decisionReason: null, supersededByAmendmentId: null };
const view = (over: Partial<SalesOrderRevisionsDto> = {}): SalesOrderRevisionsDto => ({
  salesOrderId: 'so1', salesOrderNumber: 'SO-001', status: 'CONFIRMED', integrationStatus: 'NOT_SENT', currentRevNo: 0, currentLabel: 'SO-001 Rev.0', revisions: [rev(0) as never],
  amendments: [pendingAmendment], pending: pendingAmendment, canApprove: true, approveBlockedReason: null, ...over,
});

describe('R13-10B Sales Order revisions in the browser', { skip }, () => {
  let dom: ReturnType<typeof installDom> | null = null;
  let ui: Awaited<ReturnType<typeof mount>> | null = null;
  afterEach(async () => {
    await ui?.unmount();
    dom?.restore();
    ui = dom = null;
  });
  const calls = (): FetchCall[] => dom!.calls;

  const open = async (answers: SalesOrderRevisionsDto[], extra: (call: FetchCall) => ReturnType<Parameters<typeof installDom>[1]> = () => undefined) => {
    let i = 0;
    dom = installDom(rep, (call: FetchCall) => {
      if (call.method === 'GET' && call.url.endsWith('/api/sales-orders/SO-001/revisions')) return { body: answers[Math.min(i++, answers.length - 1)] };
      return extra(call);
    });
    ui = await mount(<SalesOrderRevisionsPanel token="t" salesOrder="SO-001" />, '/internal/quotations?inquiry=i1');
    await ui.waitFor(() => Boolean(ui!.byTestId('so-revisions')), 'the revisions');
  };

  const typeReason = async (text: string) => {
    const box = ui!.host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Reason for approving the amendment"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor((box.ownerDocument.defaultView as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement }).HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };

  it('lists the revisions newest first with who approved, when, why and the quotation version', async () => {
    await open([view({ currentRevNo: 1, currentLabel: 'SO-001 Rev.1', revisions: [rev(0), rev(1)] as never, pending: null, amendments: [] })]);
    assert.match(ui!.byTestId('so-revisions-current').textContent ?? '', /Now SO-001 Rev\.1/);
    const body = ui!.byTestId('so-revisions-table').querySelector('tbody')!.textContent ?? '';
    assert.ok(body.indexOf('SO-001 Rev.1') < body.indexOf('SO-001 Rev.0'), 'newest first');
    assert.match(ui!.byTestId('so-revision-row-1').textContent ?? '', /QUO-1 V2.*Rana Rep.*2026-12-21.*The customer asked for 12 km/);
  });

  it('the owner sees the waiting amendment and the Approve button, which waits for a reason, then sends it; the new revision is shown after', async () => {
    const after = view({ currentRevNo: 1, currentLabel: 'SO-001 Rev.1', revisions: [rev(0), rev(1)] as never, pending: null, amendments: [{ ...pendingAmendment, status: 'APPROVED', decidedBy: 'Rana Rep' }], canApprove: false });
    await open([view(), after], (call) => (call.method === 'POST' && call.url.endsWith('/amendments/am1/approve') ? { body: { amendmentId: 'am1', salesOrderNumber: 'SO-001', revNo: 1, label: 'SO-001 Rev.1' } } : undefined));
    assert.match(ui!.byTestId('so-amendment-pending').textContent ?? '', /SO-001 would become Rev\.1 from QUO-1 V2/);
    const approve = () => ui!.byTestId('so-amendment-approve') as HTMLButtonElement;
    assert.equal(approve().disabled, true, 'no reason yet');
    await typeReason('The customer asked for 12 km');
    assert.equal(approve().disabled, false);
    await ui!.click(approve());
    assert.deepEqual(calls().find((c) => c.method === 'POST')!.body, { reason: 'The customer asked for 12 km' });
    await ui!.waitFor(() => /SO-001 Rev\.1 approved/.test(ui!.byTestId('so-revisions-notice')?.textContent ?? ''), 'the notice');
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-pending"]'), null);
    assert.ok(ui!.byTestId('so-revision-row-1'));
  });

  it('a viewer who is not the owner sees the amendment and why they cannot approve, and no button', async () => {
    await open([view({ canApprove: false, approveBlockedReason: "Only the quotation's Sales owner can approve the Sales Order amendment (not a Sales manager, another Sales representative, the Head of Sales or an administrator)." })]);
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-approve"]'), null);
    assert.match(ui!.byTestId('so-amendment-blocked').textContent ?? '', /Only the quotation's Sales owner/);
  });

  it('on an order that can no longer be amended a reader who is not the owner reads that reason too, not who would approve', async () => {
    const why = 'The Sales Order is cancelled, so it cannot be amended.';
    await open([view({ status: 'CANCELLED', canApprove: false, approveBlockedReason: "Only the quotation's Sales owner can approve.", orderRefusal: why })]);
    assert.equal(ui!.byTestId('so-amendment-blocked').textContent, why);
    assert.ok(!/Sales owner/.test(ui!.byTestId('so-revisions').textContent ?? ''));
  });

  it('on an order that can no longer be amended the owner has no Approve button and no reason box, and reads why as the server says it', async () => {
    const why = 'The Sales Order was replaced by another order, so it cannot be amended.';
    await open([view({ status: 'SUPERSEDED', canApprove: false, approveBlockedReason: why, orderRefusal: why })]);
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-approve"]'), null);
    assert.equal(ui!.host.querySelector('textarea'), null);
    assert.equal(ui!.byTestId('so-amendment-blocked').textContent, why);
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-pending"]'), null);
    assert.ok(!/waiting|until the quotation|would become/i.test(ui!.byTestId('so-revisions').textContent ?? ''), 'nothing says it still waits');
  });

  it('when the revised version is no longer the accepted one there is no Approve button and the server\'s reason is shown, without an origin line', async () => {
    const why = 'The revised quotation version is no longer the accepted or released version that prepared this amendment.';
    await open([view({ canApprove: false, approveBlockedReason: why, orderRefusal: why, sentToErp: false })]);
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-approve"]'), null);
    assert.equal(ui!.byTestId('so-amendment-blocked').textContent, why);
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-origin"]'), null);
  });

  it('on an order sent to the ERP one neutral line keeps which version the amendment came from and who prepared it', async () => {
    const why = 'Order already sent to the ERP: the amendment stays pending and nothing is sent.';
    await open([view({ integrationStatus: 'SYNCED', canApprove: false, approveBlockedReason: why, orderRefusal: why, sentToErp: true })]);
    assert.equal(ui!.byTestId('so-amendment-origin').textContent, 'Amendment from QUO-1 V2, prepared by Eland Customer.');
    assert.equal(ui!.host.querySelector('[data-testid="so-amendment-approve"]'), null);
  });

  it('Compare asks the server for the chosen revisions or the prepared version and lists the differences', async () => {
    await open([view()], (call) =>
      call.method === 'GET' && call.url.includes('/revisions/compare')
        ? { body: { from: 'SO-001 Rev.0', to: 'SO-001 prepared from QUO-1 V2', differences: [{ scope: 'LINE', lineNumber: 1, key: 'quantity', label: 'Quantity', kind: 'CHANGED', from: 10, to: 12 }, { scope: 'LINE', lineNumber: 3, key: 'line', label: 'Line added', kind: 'ADDED', from: null, to: 'Cable 3' }] } }
        : undefined
    );
    await ui!.click(ui!.byTestId('so-revisions-compare-button'));
    assert.ok(calls().some((c) => c.method === 'GET' && c.url.includes('/revisions/compare?from=0&to=pending')));
    assert.match(ui!.byTestId('so-diff-line1-quantity').textContent ?? '', /Line 1.*Quantity.*10.*12/);
    assert.match(ui!.byTestId('so-diff-line3-line').textContent ?? '', /Line 3.*Line added.*none.*Cable 3/);
  });

  it('there is no button that edits or deletes a revision or an amendment', async () => {
    await open([view({ canApprove: false, approveBlockedReason: 'Only the owner.' })]);
    const labels = [...ui!.host.querySelectorAll('button')].map((b) => `${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''}`);
    assert.equal(labels.some((l) => /delete|remove|edit|decline|reject/i.test(l)), false, labels.join(' | '));
  });

  it('the server refusing the approval is shown and nothing else changes', async () => {
    await open([view()], (call) => (call.method === 'POST' ? { status: 403, body: { error: "Only the quotation's Sales owner can approve the Sales Order amendment.", code: 'UNAUTHORIZED' } } : undefined));
    await typeReason('Please');
    await ui!.click(ui!.byTestId('so-amendment-approve'));
    assert.match(ui!.byTestId('so-revisions-error').textContent ?? '', /Only the quotation's Sales owner/);
    assert.ok(ui!.byTestId('so-amendment-pending'));
  });
});
