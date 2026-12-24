/**
 * Owner decision (18 Dec), pressed in a real DOM (jsdom) with a mocked server: on a Sales quotation the owner (or
 * whoever priced it) sees "Waiting for a Sales manager to approve the pricing" and no Approve button; a Sales manager
 * sees Approve pricing and presses it. An Eland (VIP) inquiry keeps its button. The rules themselves are pure.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../../../dashboard/domTestHarness';
import { QuotationSectionV2 } from './QuotationSectionV2';
import { approveStepView, approveWaitingText, priceAgainOffered } from './quotationSectionSteps';
import {
  WAITING_FOR_SALES_MANAGER_TEXT,
  decideSalesPricingApproval,
  readSalesPricedBy,
  salesPricingApprovalApplies,
} from '../../../../domain/salesPricingApproval';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const salesManager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

const priced = {
  id: 'q1',
  quotationNumber: 'QUO26-00002',
  versionNo: 1,
  status: 'DRAFT',
  currency: 'USD',
  commercialPricingStatus: 'PRICING_CALCULATED',
  technicalOfferStatus: 'READY',
  commercialOfferStatus: 'READY',
  sellingPrice: '100',
  lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '100' }],
};

function serverWith(pricingApproval: Record<string, unknown> | null) {
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: { quotation: priced, pricingApproval } };
    if (p === '/api/v2/inquiries/inq1/quotation/readiness')
      return { body: { ready: true, stage: 'APPROVE', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    if (p === '/api/v2/inquiries/inq1/quotation/approve') return { body: { quotation: { ...priced, commercialPricingStatus: 'PRICING_APPROVED' } } };
    if (p === '/api/v2/inquiries/inq1/quotation/price' && call.method === 'POST') return { body: { quotation: priced } };
    return undefined;
  };
}

const buttons = (ui: Awaited<ReturnType<typeof mount>>) => ui.all('button').map((b) => b.textContent?.trim());

describe('Sales pricing approval rules (pure)', () => {
  const owners = ['rep', 'mgrOwner'];
  it('refuses the owner and whoever priced it; a Sales manager or an administrator approves', () => {
    const rep = { id: 'rep', roles: ['SALES_REPRESENTATIVE'] };
    assert.match(decideSalesPricingApproval({ actor: rep, ownerUserIds: owners, pricedByUserId: 'rep' }).refusedReason || '', /You own this quotation.*A Sales manager approves it/);
    const mgrOwner = { id: 'mgrOwner', roles: ['SALES_MANAGER'] };
    assert.match(decideSalesPricingApproval({ actor: mgrOwner, ownerUserIds: owners, pricedByUserId: null }).refusedReason || '', /You own this quotation.*Another Sales manager or an administrator/);
    const mgr = { id: 'mgr', roles: ['Sales Manager'] };
    assert.deepEqual(decideSalesPricingApproval({ actor: mgr, ownerUserIds: owners, pricedByUserId: 'rep' }), { canApprove: true, refusedReason: null });
    assert.match(decideSalesPricingApproval({ actor: mgr, ownerUserIds: owners, pricedByUserId: 'mgr' }).refusedReason || '', /You priced this quotation/);
    assert.equal(decideSalesPricingApproval({ actor: { id: 'adm', roles: ['SYSTEM_ADMINISTRATOR'] }, ownerUserIds: owners, pricedByUserId: 'rep' }).canApprove, true);
    assert.match(decideSalesPricingApproval({ actor: { id: 'rep2', roles: ['SALES_REPRESENTATIVE'] }, ownerUserIds: owners, pricedByUserId: 'rep' }).refusedReason || '', /Only a Sales manager/);
    assert.equal(decideSalesPricingApproval({ actor: { id: 'c', roles: ['COSTING_MANAGER'] }, ownerUserIds: owners, pricedByUserId: null }).canApprove, false);
  });

  it('applies to Sales quotations and versions sent on the Technical Office path, not to Eland (VIP) inquiries', () => {
    assert.equal(salesPricingApprovalApplies({ id: 'a', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), true);
    assert.equal(salesPricingApprovalApplies({ id: 'a', commercialMetadata: { quotationFlowLock: { inquiryId: 'a', stage: 'SALES', toStatus: 'RELEASED', sentOnce: true } } }), true);
    assert.equal(salesPricingApprovalApplies({ id: 'a', commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } }), false);
    assert.equal(salesPricingApprovalApplies({ id: 'a', commercialMetadata: null }), false);
  });

  it('reads who priced the draft, and the step shows the button or the waiting line', () => {
    assert.deepEqual(readSalesPricedBy({ salesPricedBy: { userId: 'u1', name: 'U', at: 'x' } }), { userId: 'u1', name: 'U', at: 'x' });
    assert.equal(readSalesPricedBy({ quotationNumber: 'QUO' }), null);
    assert.equal(approveStepView('APPROVE', { canApprove: false }), 'WAITING');
    assert.equal(approveStepView('APPROVE', { canApprove: true }), 'BUTTON');
    assert.equal(approveStepView('APPROVE', null), 'BUTTON');
    assert.equal(approveStepView('ISSUE', { canApprove: false }), null);
    // Nobody knows who priced the draft: the Price button comes back instead of a waiting line.
    assert.equal(approveStepView('APPROVE', { canApprove: false, refusedCode: 'NEEDS_PRICE' }), 'REPRICE');
    assert.equal(approveStepView('APPROVE', { canApprove: false, refusedCode: 'OWNER' }), 'WAITING');
  });

  it("the waiting line says the server's reason, else the plain waiting text", () => {
    assert.equal(approveWaitingText({ canApprove: false, refusedReason: 'You priced this quotation.' }), 'You priced this quotation.');
    assert.equal(approveWaitingText({ canApprove: false, refusedReason: null }), WAITING_FOR_SALES_MANAGER_TEXT);
    assert.equal(approveWaitingText({ canApprove: false, refusedReason: '  ' }), WAITING_FOR_SALES_MANAGER_TEXT);
    assert.equal(approveWaitingText(null), WAITING_FOR_SALES_MANAGER_TEXT);
  });
});

describe('V2 quotation panel: who approves the pricing', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it("the owner sees the server's reason on the waiting line and no Approve pricing button", async () => {
    const reason = 'You own this quotation, so you cannot approve its pricing. A Sales manager approves it.';
    const dom = installDom(salesRep, serverWith({ applies: true, canApprove: false, refusedReason: reason, refusedCode: 'OWNER' }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]')), 'the waiting line');
    assert.equal(ui.byTestId('v2-quotation-approve-waiting').textContent, reason);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-approve"]'), null);
    assert.equal(buttons(ui).includes('Approve pricing'), false);
    assert.equal(dom.calls.some((c) => pathOf(c.url).endsWith('/quotation/approve')), false);
    await ui.unmount();
  });

  it('without a reason from the server the waiting line says a Sales manager approves', async () => {
    const dom = installDom(salesRep, serverWith({ applies: true, canApprove: false, refusedReason: null }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]')), 'the waiting line');
    assert.equal(ui.byTestId('v2-quotation-approve-waiting').textContent, WAITING_FOR_SALES_MANAGER_TEXT);
    assert.equal(buttons(ui).includes('Approve pricing'), false);
    await ui.unmount();
  });

  it('a Sales manager sees Approve pricing and presses it', async () => {
    const dom = installDom(salesManager, serverWith({ applies: true, canApprove: true, refusedReason: null }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => buttons(ui).includes('Approve pricing'), 'Approve pricing');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]'), null);
    await ui.click(ui.button('Approve pricing'));
    await ui.waitFor(() => /Pricing approved\./.test(ui.text()), 'the done message');
    assert.equal(dom.calls.filter((c) => pathOf(c.url).endsWith('/quotation/approve') && c.method === 'POST').length, 1);
    await ui.unmount();
  });

  it('an Eland (VIP) inquiry keeps its Approve pricing button', async () => {
    const dom = installDom(salesRep, serverWith({ applies: false, canApprove: true, refusedReason: null }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => buttons(ui).includes('Approve pricing'), 'Approve pricing');
    await ui.unmount();
  });
  it('a draft whose pricer is unknown shows why and the Price button, not Approve pricing', async () => {
    const reason = 'We do not know who priced this quotation. Price it again before approval.';
    const dom = installDom(salesManager, serverWith({ applies: true, canApprove: false, refusedReason: reason, refusedCode: 'NEEDS_PRICE' }));
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-approve-reprice"]')), 'the re-price line');
    assert.equal(ui.byTestId('v2-quotation-approve-reprice').textContent, reason);
    assert.equal(buttons(ui).includes('Approve pricing'), false);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]'), null);
    await ui.click(ui.byTestId('v2-quotation-price'));
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url).endsWith('/quotation/price') && c.method === 'POST'), 'the Price call');
    await ui.unmount();
  });
});

describe('Price again at Issue (r1 review follow-up)', () => {
  it('is not offered at Issue on a Sales quotation already commercially approved; an Eland (VIP) inquiry keeps it', () => {
    const sales = { applies: true, canApprove: true };
    assert.equal(priceAgainOffered('ISSUE', sales, { commercialApprovalStatus: 'APPROVED' }), false);
    assert.equal(priceAgainOffered('ISSUE', sales, { commercialApprovalStatus: 'PENDING' }), true);
    assert.equal(priceAgainOffered('ISSUE', { applies: false, canApprove: true }, { commercialApprovalStatus: 'APPROVED' }), true);
    assert.equal(priceAgainOffered('ISSUE', null, { commercialApprovalStatus: 'APPROVED' }), true);
    assert.equal(priceAgainOffered('APPROVE', sales, { commercialApprovalStatus: 'APPROVED' }), true);
    for (const step of ['CREATE_DRAFT', 'PRICE', 'DONE'] as const) assert.equal(priceAgainOffered(step, null, null), false);
  });
});

describe('V2 quotation panel: Price again at Issue', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const approvedServer = (pricingApproval: Record<string, unknown>, commercialApprovalStatus: string) => (call: FetchCall) => {
    const p = pathOf(call.url);
    const quotation = { ...priced, commercialPricingStatus: 'PRICING_APPROVED', quotationApprovedAt: '2026-12-19T10:00:00Z', commercialApprovalStatus };
    if (p === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET') return { body: { quotation, pricingApproval } };
    if (p === '/api/v2/inquiries/inq1/quotation/readiness')
      return { body: { ready: true, stage: 'ISSUE', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    return undefined;
  };

  for (const [name, approval, status, shown] of [
    ['a commercially approved Sales quotation has no Price again', { applies: true, canApprove: true, refusedReason: null }, 'APPROVED', false],
    ['a Sales quotation not commercially approved keeps Price again', { applies: true, canApprove: true, refusedReason: null }, 'PENDING', true],
    ['an Eland (VIP) inquiry keeps Price again', { applies: false, canApprove: true, refusedReason: null }, 'APPROVED', true],
  ] as const) {
    it(name, async () => {
      const dom = installDom(salesManager, approvedServer(approval, status));
      restore = dom.restore;
      const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-issue"]')), 'the Issue step');
      await ui.click(ui.byTestId('v2-quotation-more'));
      assert.ok(ui.host.querySelector('[data-testid="v2-quotation-more-actions"]'));
      assert.equal(Boolean(ui.host.querySelector('[data-testid="v2-quotation-reprice"]')), shown);
      await ui.unmount();
    });
  }
});

describe('V2 quotation panel: margin and discount of a Sales quotation', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });
  /** Types into a React-controlled box (its value setter is React's own, so the element's own class is used). */
  const typeInto = async (el: HTMLInputElement, value: string) => {
    const { act } = await import('react');
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  };
  const two = {
    ...priced,
    salesMarginPercent: '20',
    lines: [
      { id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '90', discountAmount: 10 },
      { id: 'l2', lineNumber: 2, itemDescription: 'AL/XLPE 4x50', sellingPrice: '10' },
    ],
  };
  const start = async (approval: Record<string, unknown>, extra: Record<string, unknown> = {}, quotation: unknown = two) => {
    const base = serverWith(approval);
    const dom = installDom(salesRep, (call: FetchCall) =>
      pathOf(call.url) === '/api/v2/inquiries/inq1/quotation' && call.method === 'GET' ? { body: { quotation, pricingApproval: approval, ...extra } } : base(call)
    );
    restore = dom.restore;
    const ui = await mount(<QuotationSectionV2 inquiryId="inq1" />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    return { dom, ui, box: (id: string) => ui.byTestId(id) as HTMLInputElement };
  };
  const waiting = { applies: true, canApprove: false, refusedReason: null };

  it('typed for all cables and for one: Apply and price sends them, and nothing is sent before', async () => {
    const { dom, ui, box } = await start(waiting);
    assert.equal(box('terms-margin-all').value, '20');
    assert.match(ui.byTestId('terms-line-1').textContent || '', /100\.00.*90\.00/, 'before the discount, then the price');
    assert.equal((ui.byTestId('terms-apply') as HTMLButtonElement).disabled, true);
    await typeInto(box('terms-discount-all'), '10');
    await typeInto(box('terms-margin-2'), '30');
    assert.match(ui.byTestId('sales-price-terms').textContent || '', /The prices do not use these numbers until you press Apply and price/);
    await ui.click(ui.byTestId('terms-apply'));
    const post = () => dom.calls.find((c) => pathOf(c.url).endsWith('/quotation/price'));
    await ui.waitFor(() => Boolean(post()), 'the Price call');
    assert.deepEqual((post()!.body as { terms: unknown }).terms, {
      marginPercent: 20, discountPercent: 10,
      lines: [{ lineId: 'l1', marginPercent: null, discountPercent: null }, { lineId: 'l2', marginPercent: 30, discountPercent: null }],
    });
    await ui.unmount();
  });

  it('a draft made again after Costing keeps its margin, and Apply and price is open without a change', async () => {
    const { dom, ui, box } = await start(waiting, {}, { ...two, commercialPricingStatus: 'NOT_CALCULATED' });
    assert.equal(box('terms-margin-all').value, '20');
    assert.equal((ui.byTestId('terms-apply') as HTMLButtonElement).disabled, false);
    await ui.click(ui.byTestId('terms-apply'));
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url).endsWith('/quotation/price')), 'the Price call');
    await ui.unmount();
  });

  it('within the limits: Issue is offered to Sales, and the panel says no Sales manager is needed', async () => {
    const { ui } = await start({ applies: true, canApprove: true, refusedReason: null, managerNeeded: false }, {}, { ...two, commercialPricingStatus: 'PRICING_APPROVED' });
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-issue"]')), 'Issue');
    assert.match(ui.byTestId('v2-quotation-status').textContent || '', /Priced within the limits, no Sales manager needed/);
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-approve-waiting"]'), null);
    await ui.unmount();
  });

  it('a wrong number is said and not sent', async () => {
    const { dom, ui, box } = await start(waiting);
    await typeInto(box('terms-margin-1'), '150');
    await ui.click(ui.byTestId('terms-apply'));
    await ui.waitFor(() => /Margin % of line 1 must be a number from 0 to 99\./.test(ui.text()), 'the reason');
    assert.equal(dom.calls.some((c) => pathOf(c.url).endsWith('/quotation/price')), false);
    await ui.unmount();
  });

  it('read only for a user who may not price it; not shown on an Eland (VIP) quotation', async () => {
    const notOwner = await start(waiting, { offerOwner: { applies: true, canAct: false, refusedReason: 'Only its Sales owner.' } });
    assert.equal(notOwner.box('terms-margin-all').disabled, true);
    assert.equal(notOwner.ui.host.querySelector('[data-testid="terms-apply"]'), null);
    await notOwner.ui.unmount();
    restore?.();
    const vip = await start({ applies: false, canApprove: true, refusedReason: null });
    assert.equal(vip.ui.host.querySelector('[data-testid="sales-price-terms"]'), null);
    await vip.ui.unmount();
  });
});
