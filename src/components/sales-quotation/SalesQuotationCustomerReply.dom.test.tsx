/**
 * B2, pressed in a real DOM (jsdom) with a mocked server: on an issued Sales offer the header offers "Record customer
 * reply"; Sales records the customer's Accept (PO and date) or Reject on the customer's behalf; an Accept leads to
 * "Create Sales Order", a Reject to "Close as lost". The Offer section says who recorded the reply.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';
import { CUSTOMER_REPLY_REFUSED, cairoToday } from '../../domain/customerDecisionOnBehalf';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const otherRep: TestUser = { id: 's2', fullName: 'Rami Rep', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];
type Over = Record<string, unknown>;

const issuedOffer = {
  id: 'v1',
  quotationNumber: 'QUO26-00002',
  versionNo: 1,
  status: 'SUBMITTED',
  currency: 'USD',
  commercialPricingStatus: 'PRICING_APPROVED',
  technicalOfferStatus: 'ISSUED',
  sellingPrice: '12500',
  issuedAt: '2026-12-12T10:00:00Z',
  quotationApprovedAt: '2026-12-11T10:00:00Z',
  lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '12500' }],
};

function inquiry(state: 'open' | 'accepted' | 'rejected') {
  const quotationStatus = state === 'accepted' ? 'ACCEPTED' : state === 'rejected' ? 'REJECTED' : 'SUBMITTED';
  return {
    id: 'q1',
    inquiryNumber: 'QUO26-00002',
    versionNo: 1,
    isCurrent: true,
    status: 'QUOTED',
    customerName: 'Acme Cables',
    currency: 'USD',
    lines: [],
    quotations: [{ ...issuedOffer, status: quotationStatus, fulfillmentType: 'DIRECT_ORDER' }],
    commercialMetadata: {
      inquiryProcessSource: 'CREATED_BY_SALES',
      workflowChannel: 'V2_CONFIGURATION',
      portalLifecycle: state === 'accepted' ? 'ACCEPTED' : 'NOT_SUBMITTED',
      quotationFlowLock: { inquiryId: 'q1', stage: 'SALES', toStatus: 'RELEASED', holderUserId: null, sentOnce: true },
    },
  };
}

const flowDetail = {
  inquiryId: 'q1',
  recordNoun: 'Quotation',
  inquiryNumber: 'QUO26-00002',
  versionNo: 1,
  isCurrent: true,
  customerName: 'Acme Cables',
  projectName: 'Substation 4',
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'SALES',
  stageLabel: 'Sales',
  toStatus: 'RELEASED',
  toStatusLabel: 'Released',
  whereNow: 'Back with Sales after costing',
  holderUserId: null,
  holderName: null,
  salesUserName: 'Sara Sales',
  salesOwner: { userId: 's1', name: 'Sara Sales', changedByManager: false },
  lastComment: null,
  stageEnteredAt: null,
  counters: { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 }, holdWorkingDays: 0 },
  availableActions: [],
  sendToTechnicalOfficeBlockedReason: null,
  containerStudyShownByDefault: false,
  sentToTechnicalOfficeAt: '2026-12-01T10:00:00Z',
  onTechnicalOfficePath: true,
  versions: [],
  events: [],
};

const noReply = { canRecord: true, recordRefusedReason: null, canCloseAsLost: false, decision: null, record: null, salesOutcome: null, salesOutcomeReason: null };

/** A server whose customer reply moves as Sales records it. */
function server(start: Over = {}, options: { replyGetFails?: boolean } = {}) {
  let state: 'open' | 'accepted' | 'rejected' = 'open';
  let reply: Record<string, unknown> = { ...noReply, ...start };
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/inquiries/q1' && call.method === 'GET') return { body: { inquiry: inquiry(state) } };
    if (p === '/api/quotation-flow/quotations/q1') return { body: flowDetail };
    if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [] } };
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'GET') return { body: { quotation: issuedOffer, pricingApproval: null } };
    if (p === '/api/v2/inquiries/q1/quotation/readiness') return { body: { ready: true, stage: 'X', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    if (p === '/api/v2/inquiries/q1/quotation/customer-reply' && call.method === 'GET') {
      return options.replyGetFails ? { status: 500, body: { error: 'Database is not reachable.' } } : { body: { reply } };
    }
    if (p === '/api/v2/inquiries/q1/quotation/customer-reply' && call.method === 'POST') {
      const body = call.body as { decision: string; customerReference?: string; customerDecisionDate?: string; reason?: string };
      state = body.decision === 'ACCEPT' ? 'accepted' : body.decision === 'REJECT' ? 'rejected' : 'open';
      const record = {
        decision: body.decision,
        customerReference: body.customerReference ?? null,
        customerDecisionDate: body.customerDecisionDate ?? null,
        reason: body.reason ?? null,
        recordedByUserId: 's1',
        recordedByName: 'Sara Sales',
        recordedAt: '2026-12-19T08:00:00Z',
        attachmentId: null,
        attachmentName: null,
      };
      reply = {
        ...noReply,
        canRecord: body.decision === 'CLARIFICATION',
        canCloseAsLost: body.decision === 'REJECT',
        decision: { decision: body.decision, at: '2026-12-19T08:00:00Z', by: 'Sara Sales (on behalf of the customer)', reason: body.reason ?? null },
        record,
      };
      return { body: { reply } };
    }
    if (p === '/api/v2/inquiries/q1/quotation/close-as-lost' && call.method === 'POST') {
      reply = { ...reply, canCloseAsLost: false, salesOutcome: 'LOST', salesOutcomeReason: (call.body as { reason: string }).reason };
      return { body: { reply } };
    }
    return undefined;
  };
}

type Ui = Awaited<ReturnType<typeof mount>>;
const nextStep = (ui: Ui) => ui.host.querySelector<HTMLButtonElement>('[data-testid="sales-next-step"]');
const waitForStep = (ui: Ui, label: string) => ui.waitFor(() => nextStep(ui)?.textContent?.trim() === label && !nextStep(ui)!.disabled, `the ${label} step`);
const posts = (calls: FetchCall[], suffix: string) => calls.filter((c) => c.method === 'POST' && pathOf(c.url).endsWith(suffix));

/** Types into a React-controlled field the way a user does (the value setter, then an input event). */
async function type(el: HTMLElement, value: string) {
  const win = el.ownerDocument.defaultView as unknown as { HTMLTextAreaElement: typeof HTMLTextAreaElement; HTMLInputElement: typeof HTMLInputElement };
  const proto = el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Sales quotation page: the customer reply recorded by Sales (B2)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('Accepted with PO and date: recorded on the customer’s behalf, then Create Sales Order is the next step', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await waitForStep(ui, 'Record customer reply');
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-save"]')), 'the reply dialog');
    await type(ui.byTestId('customer-reply-reference'), 'PO-4500123');
    assert.equal((ui.byTestId('customer-reply-date') as HTMLInputElement).value, cairoToday());
    await type(ui.byTestId('customer-reply-date'), '2026-12-18');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/customer-reply').length === 1, 'the reply');
    assert.deepEqual(posts(dom.calls, '/quotation/customer-reply')[0].body, { decision: 'ACCEPT', customerReference: 'PO-4500123', customerDecisionDate: '2026-12-18' });
    await ui.waitFor(() => !ui.host.querySelector('[data-testid="customer-reply-save"]'), 'the dialog to close');
    await waitForStep(ui, 'Create Sales Order');
    assert.equal(ui.byTestId('customer-reply-decision').textContent, 'Accepted');
    assert.match(ui.byTestId('customer-reply-panel').textContent || '', /PO \/ reference PO-4500123 · dated 2026-12-18/);
    assert.match(ui.byTestId('customer-reply-by').textContent || '', /^Recorded by Sara Sales on behalf of the customer/);
    await ui.unmount();
  });

  it('Accepted without waiting for the customer: no PO is asked for (owner decision, 26 Dec), and the panel says so', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await waitForStep(ui, 'Record customer reply');
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-save"]')), 'the reply dialog');
    assert.match(ui.text(), /You can approve the offer without waiting for the customer\./);
    assert.match(ui.text(), /PO \/ reference number \(optional\)/);
    // Without its date nothing is sent.
    await type(ui.byTestId('customer-reply-date'), '');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => /Enter the date of the PO or the acceptance\./.test(ui.text()), 'the missing date');
    assert.equal(posts(dom.calls, '/quotation/customer-reply').length, 0);
    await type(ui.byTestId('customer-reply-date'), '2026-12-18');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/customer-reply').length === 1, 'the reply');
    assert.deepEqual(posts(dom.calls, '/quotation/customer-reply')[0].body, { decision: 'ACCEPT', customerDecisionDate: '2026-12-18' });
    await waitForStep(ui, 'Create Sales Order');
    assert.match(ui.byTestId('customer-reply-panel').textContent || '', /No PO \/ reference · dated 2026-12-18/);
    await ui.unmount();
  });

  it('Refused or a question opens the same window on Rejected; every choice stays open', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-step-customer_reply_other"]')), 'the second reply button');
    await ui.click(ui.button('Refused or a question'));
    assert.equal((ui.byTestId('customer-reply-reject') as HTMLInputElement).checked, true);
    assert.equal(ui.host.querySelector('[data-testid="customer-reply-reference"]'), null);
    await ui.click(ui.byTestId('customer-reply-clarification'));
    await type(ui.byTestId('customer-reply-reason'), 'Can it be delivered earlier?');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/customer-reply').length === 1, 'the reply');
    assert.deepEqual(posts(dom.calls, '/quotation/customer-reply')[0].body, { decision: 'CLARIFICATION', reason: 'Can it be delivered earlier?' });
    await ui.unmount();
  });

  it('Rejected with a reason, then Close as lost with the customer’s reason', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await waitForStep(ui, 'Record customer reply');
    await ui.click(nextStep(ui)!);
    await ui.click(ui.byTestId('customer-reply-reject'));
    assert.equal(ui.host.querySelector('[data-testid="customer-reply-reference"]'), null, 'no PO for a rejection');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => /Enter the reason the customer gave\./.test(ui.text()), 'the missing reason');
    await type(ui.byTestId('customer-reply-reason'), 'Price too high');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/customer-reply').length === 1, 'the reply');
    assert.deepEqual(posts(dom.calls, '/quotation/customer-reply')[0].body, { decision: 'REJECT', reason: 'Price too high' });
    await waitForStep(ui, 'Close as lost');
    assert.equal(ui.byTestId('customer-reply-decision').textContent, 'Rejected');
    await ui.click(nextStep(ui)!);
    assert.equal((ui.byTestId('close-lost-reason') as HTMLTextAreaElement).value, 'Price too high');
    await ui.click(ui.byTestId('close-lost-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/close-as-lost').length === 1, 'the close');
    assert.deepEqual(posts(dom.calls, '/quotation/close-as-lost')[0].body, { reason: 'Price too high' });
    await ui.waitFor(() => /Closed as lost: Price too high/.test(ui.text()), 'the outcome');
    await ui.waitFor(() => !nextStep(ui), 'no step left');
    await ui.unmount();
  });

  it('a customer who decides on the portal: no reply step, and the portal decision is shown as the customer’s', async () => {
    const portalDecision = {
      canRecord: false,
      recordRefusedReason: CUSTOMER_REPLY_REFUSED.ON_PORTAL,
      decision: { decision: 'CLARIFICATION', at: '2026-12-18T09:00:00Z', by: 'Portal Buyer', reason: 'Which drums?' },
    };
    const dom = installDom(salesRep, server(portalDecision));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-panel"]')), 'the reply panel');
    assert.equal(nextStep(ui), null);
    assert.equal(ui.all('button').some((b) => b.textContent?.trim() === 'Record customer reply'), false);
    assert.match(ui.byTestId('customer-reply-by').textContent || '', /^Recorded by Portal Buyer on the portal/);
    await ui.unmount();
  });

  it('no reply yet and the customer is on the portal, or not linked: one line says why there is no reply step', async () => {
    for (const reason of [CUSTOMER_REPLY_REFUSED.ON_PORTAL, CUSTOMER_REPLY_REFUSED.NO_CUSTOMER]) {
      const dom = installDom(salesRep, server({ canRecord: false, recordRefusedReason: reason }));
      try {
        const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
        await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-note"]')), 'the note');
        assert.equal(ui.byTestId('customer-reply-note').textContent, reason);
        assert.equal(ui.host.querySelector('[data-testid="customer-reply-panel"]'), null);
        assert.equal(ui.all('button').some((b) => b.textContent?.trim() === 'Record customer reply'), false);
        await ui.unmount();
      } finally {
        dom.restore();
      }
    }
  });

  it('a reply Sales recorded earlier is not shown as "on behalf" once the customer decided again on the portal', async () => {
    const later = {
      canRecord: false,
      recordRefusedReason: CUSTOMER_REPLY_REFUSED.ON_PORTAL,
      decision: { decision: 'CLARIFICATION', at: '2026-12-18T09:00:00Z', by: 'Portal Buyer', reason: 'Which drums?' },
      record: {
        decision: 'CLARIFICATION',
        customerReference: null,
        customerDecisionDate: null,
        reason: 'Old question',
        recordedByUserId: 's1',
        recordedByName: 'Sara Sales',
        recordedAt: '2026-12-15T09:00:00Z',
        attachmentId: null,
        attachmentName: null,
      },
    };
    const dom = installDom(salesRep, server(later));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-panel"]')), 'the reply panel');
    assert.match(ui.byTestId('customer-reply-by').textContent || '', /^Recorded by Portal Buyer on the portal/);
    await ui.unmount();
  });

  it('the reply could not be loaded: one line for the Sales owner, nothing for another Sales rep', async () => {
    const dom = installDom(salesRep, server({}, { replyGetFails: true }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="customer-reply-load-error"]')), 'the error line');
    assert.equal(ui.byTestId('customer-reply-load-error').textContent, "The customer's reply could not be loaded. Reload the page to try again.");
    assert.equal(ui.all('button').some((b) => b.textContent?.trim() === 'Record customer reply'), false);
    await ui.unmount();
    restore();
    restore = null;

    const dom2 = installDom(otherRep, server({}, { replyGetFails: true }));
    restore = dom2.restore;
    const ui2 = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await ui2.waitFor(() => dom2.calls.some((c) => pathOf(c.url) === '/api/v2/inquiries/q1/quotation/customer-reply'), 'the reply asked');
    // Let the failed answer land before checking that nothing is said.
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    assert.equal(ui2.host.querySelector('[data-testid="customer-reply-load-error"]'), null);
    await ui2.unmount();
  });

  it('the attachment: only the allowed types, up to 8 MB, checked before anything is uploaded', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await waitForStep(ui, 'Record customer reply');
    await ui.click(nextStep(ui)!);
    const input = ui.byTestId('customer-reply-file') as HTMLInputElement;
    assert.equal(input.getAttribute('accept'), '.pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx,.msg,.eml');
    const win = input.ownerDocument.defaultView as unknown as { File: typeof File };
    const pick = async (file: File) => {
      Object.defineProperty(input, 'files', { value: [file], configurable: true });
      await act(async () => {
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    await pick(new win.File(['x'], 'tool.exe', { type: 'application/octet-stream' }));
    await ui.waitFor(() => /Attach a PDF, a picture \(PNG or JPG\), a Word or Excel file, or an e-mail \(MSG or EML\)\./.test(ui.text()), 'the type message');
    const big = new win.File(['%PDF-1.4'], 'po.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 8 * 1024 * 1024 + 1 });
    await pick(big);
    await ui.waitFor(() => /The attached file is larger than 8 MB\. Attach a smaller file\./.test(ui.text()), 'the size message');
    // The refused file is not kept: the reply goes without it.
    await type(ui.byTestId('customer-reply-reference'), 'PO-1');
    await type(ui.byTestId('customer-reply-date'), '2026-12-18');
    await ui.click(ui.byTestId('customer-reply-save'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/customer-reply').length === 1, 'the reply');
    assert.equal((posts(dom.calls, '/quotation/customer-reply')[0].body as Record<string, unknown>).attachment, undefined);
    await ui.unmount();
  });
});
