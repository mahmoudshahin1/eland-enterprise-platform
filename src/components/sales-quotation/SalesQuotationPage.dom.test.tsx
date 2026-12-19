/**
 * R2, pressed in a real DOM (jsdom) with a mocked server: the one Sales quotation page. Old addresses open it; its
 * header carries the one next step (Send to Technical Office, Create draft, Price, Approve pricing per D2, Issue);
 * the Technical Office & Costing section has the answers and the files; Back returns to the list.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const salesManager: TestUser = { id: 'm1', fullName: 'Mona Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const admin: TestUser = { id: 'a1', fullName: 'Adam Admin', roles: ['SYSTEM_ADMINISTRATOR'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];

type Over = Record<string, unknown>;

function inquiry(over: Over = {}) {
  return {
    id: 'q1',
    inquiryNumber: 'QUO26-00002',
    versionNo: 1,
    isCurrent: true,
    status: 'DRAFT',
    customerName: 'Acme Cables',
    customerReference: 'PO-7781',
    currency: 'USD',
    lines: [],
    quotations: [],
    commercialMetadata: {
      inquiryProcessSource: 'CREATED_BY_SALES',
      workflowChannel: 'V2_CONFIGURATION',
      quotationFlowLock: { inquiryId: 'q1', stage: 'SALES', toStatus: 'RELEASED', holderUserId: null, sentOnce: true },
    },
    ...over,
  };
}

function flowDetail(over: Over = {}) {
  return {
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
    events: [
      {
        id: 'e1', versionNo: 1, action: 'costing_complete', actionLabel: 'Costing done', department: 'COSTING',
        actorName: 'Cora Costing', comment: 'Costed at today\u2019s copper price.', answer: null, createdAt: '2026-12-10T09:00:00Z',
      },
    ],
    ...over,
  };
}

/** A server whose V2 offer moves through Create draft, Price, Approve pricing and Issue as the buttons are pressed. */
function server(options: { inquiry?: Over; flow?: Over; pricingApproval?: Over | null; offer?: Over | null } = {}) {
  let quotation: Record<string, unknown> | null = options.offer === undefined ? null : options.offer;
  const base = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, status: 'DRAFT', currency: 'USD', technicalOfferStatus: 'READY', sellingPrice: null, lines: [] };
  const priced = (status: string, over: Over = {}) => ({ ...base, ...quotation, commercialPricingStatus: status, sellingPrice: '12500', lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU/XLPE 3x95', sellingPrice: '12500' }], ...over });
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/inquiries/q1' && call.method === 'GET') return { body: { inquiry: inquiry(options.inquiry) } };
    if (p === '/api/quotation-flow/quotations/q1') return { body: flowDetail(options.flow) };
    if (p === '/api/quotation-flow/quotations/q1/files') return { body: { files: [{ id: 'f1', fileName: 'datasheet.pdf', createdAt: '2026-12-02T10:00:00Z' }] } };
    if (p === '/api/quotation-flow/quotations/q1/files/f1') return { body: {} };
    if (p === '/api/quotation-flow/quotations/q1/actions' && call.method === 'POST') return { body: { ok: true } };
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'GET') return { body: { quotation, pricingApproval: options.pricingApproval ?? null } };
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'POST') {
      quotation = { ...base, commercialPricingStatus: null };
      return { body: { quotation } };
    }
    if (p === '/api/v2/inquiries/q1/quotation/readiness') return { body: { ready: true, stage: 'X', blockingReasons: [], warnings: [], decision5Status: 'SIGNED' } };
    if (p === '/api/v2/inquiries/q1/quotation/price' && call.method === 'POST') {
      quotation = priced('PRICING_CALCULATED');
      return { body: { quotation } };
    }
    if (p === '/api/v2/inquiries/q1/quotation/approve' && call.method === 'POST') {
      quotation = priced('PRICING_APPROVED', { quotationApprovedAt: '2026-12-11T10:00:00Z' });
      return { body: { quotation } };
    }
    if (p === '/api/v2/inquiries/q1/quotation/issue' && call.method === 'POST') {
      quotation = priced('PRICING_APPROVED', { issuedAt: '2026-12-12T10:00:00Z' });
      return { body: { quotation } };
    }
    return undefined;
  };
}

type Ui = Awaited<ReturnType<typeof mount>>;
const posts = (calls: FetchCall[], suffix: string) => calls.filter((c) => c.method === 'POST' && pathOf(c.url).endsWith(suffix)).length;
const nextStep = (ui: Ui) => ui.host.querySelector<HTMLElement>('[data-testid="sales-next-step"]');
const waitForStep = (ui: Ui, label: string) => ui.waitFor(() => nextStep(ui)?.textContent?.trim() === label && !(nextStep(ui) as HTMLButtonElement).disabled, `the ${label} step`);

describe('Sales quotation page: old addresses open it', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  for (const url of ['/internal/quotations?tab=technical_path&inquiry=q1', '/internal/quotations?inquiry=q1', '/internal/quotations?tab=quotations&inquiry=q1']) {
    it(`${url} opens the quotation's page on the section where the work is`, async () => {
      const dom = installDom(salesRep, server());
      restore = dom.restore;
      const ui = await mount(<SalesQuotations />, url);
      await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-header"]')), 'the header');
      assert.equal(ui.all('h1').find((h) => /QUO26-00002/.test(h.textContent || ''))?.textContent, 'Quotation QUO26-00002 · V1');
      // Back from Costing: the page opens on the Offer, and the address keeps the quotation.
      await ui.waitFor(() => ui.where.search === '?inquiry=q1&section=offer', 'the address');
      assert.match(ui.byTestId('sales-quotation-header').textContent || '', /Acme Cables.*Substation 4.*Sara Sales.*Local.*PO-7781/);
      await ui.unmount();
    });
  }

  it('the old workflow link opens the Workflow section', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&tab=workflow');
    const selected = () => ui.all('[aria-label="Quotation sections"] [role="tab"]').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.trim();
    await ui.waitFor(() => selected() === 'Workflow', 'the Workflow section');
    await ui.unmount();
  });

  it('Back to quotations returns to the list with the quotation marked', async () => {
    const dom = installDom(salesRep, (call) =>
      pathOf(call.url) === '/api/quotation-flow/sales/quotations' ? { body: { page: 1, pageSize: 25, total: 0, rows: [] } } : server()(call)
    );
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-page"]')), 'the page');
    await ui.click(ui.byTestId('sales-back-to-quotations'));
    assert.equal(ui.where.search, '?tab=quotations&selected=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotations-list"]')), 'the list');
    await ui.unmount();
  });

  it('a VIP (Eland) inquiry keeps the register editor', async () => {
    const dom = installDom(salesRep, server({ flow: { onTechnicalOfficePath: false, recordNoun: 'Inquiry' }, inquiry: { commercialMetadata: {} } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-editor"]')), 'the editor');
    assert.equal(ui.host.querySelector('[data-testid="sales-quotation-header"]'), null);
    await ui.unmount();
  });

  it('a role without Sales keeps the register editor with its Where-now bar', async () => {
    const dom = installDom(admin, server({ flow: { stage: 'SALES', toStatus: 'NOT_SENT', availableActions: ['send_to_technical_office'] } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-technical-path-bar"]')), 'the Where-now bar');
    assert.equal(ui.host.querySelector('[data-testid="sales-quotation-page"]'), null);
    await ui.unmount();
  });
});

describe('Sales quotation page: the steps', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('not sent: Send to Technical Office is the next step and opens the path dialog; Send to Costing beside it', async () => {
    const flow = { toStatus: 'NOT_SENT', whereNow: 'With Sales', sentToTechnicalOfficeAt: null, availableActions: ['send_to_technical_office', 'send_to_costing'], events: [] };
    const dom = installDom(salesRep, server({ flow, inquiry: { commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await waitForStep(ui, 'Send to Technical Office');
    assert.equal(ui.byTestId('sales-quotation-where-now').textContent, 'With Sales · Not sent');
    assert.ok(ui.byTestId('sales-step-send_to_costing'));
    await ui.waitFor(() => ui.where.search === '?inquiry=q1&section=details', 'the Details section');
    await ui.click(nextStep(ui)!);
    assert.match(document.body.textContent || '', /Pick the region and the priority/);
    const confirm = document.querySelector<HTMLElement>('[data-testid="flow-action-confirm"]');
    assert.ok(confirm, 'the send dialog');
    await ui.click(confirm);
    await ui.waitFor(() => posts(dom.calls, '/quotation-flow/quotations/q1/actions') === 1, 'the send');
    assert.equal((dom.calls.find((c) => c.method === 'POST' && pathOf(c.url).endsWith('/actions'))?.body as { action?: string } | undefined)?.action, 'send_to_technical_office');
    await ui.waitFor(() => /Sent to the Technical Office\./.test(ui.text()), 'the notice');
    await ui.unmount();
  });

  it('only the owner sends: another Sales user sees why and no send button', async () => {
    const reason = "Only the quotation's Sales owner sends it to the Technical Office.";
    const flow = { toStatus: 'NOT_SENT', availableActions: [], sendToTechnicalOfficeBlockedReason: reason, events: [] };
    const dom = installDom(salesRep, server({ flow }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-path-send-owner-only"]')), 'the owner line');
    assert.equal(ui.byTestId('sales-path-send-owner-only').textContent, reason);
    assert.equal(ui.all('button').some((b) => /^Send to/.test(b.textContent?.trim() || '')), false);
    await ui.unmount();
  });

  it('a Sales manager creates the draft, prices, approves the pricing and issues it from the header', async () => {
    const dom = installDom(salesManager, server({ pricingApproval: { applies: true, canApprove: true, refusedReason: null } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await waitForStep(ui, 'Create draft');
    // The Offer section's panel leaves the next step to the header: it is pressed in one place only.
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-section"]')), 'the offer panel');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-create"]'), null);
    await ui.click(nextStep(ui)!);
    await waitForStep(ui, 'Price');
    assert.equal(posts(dom.calls, '/v2/inquiries/q1/quotation'), 1);
    await ui.click(nextStep(ui)!);
    await waitForStep(ui, 'Approve pricing');
    assert.equal(posts(dom.calls, '/quotation/price'), 1);
    assert.match(ui.byTestId('sales-quotation-offer-total').textContent || '', /12,500\.00 USD/);
    await ui.click(nextStep(ui)!);
    await waitForStep(ui, 'Issue');
    assert.equal(posts(dom.calls, '/quotation/approve'), 1);
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => posts(dom.calls, '/quotation/issue') === 1, 'the Issue');
    await ui.waitFor(() => /Quotation issued\./.test(ui.text()), 'the done message');
    await ui.waitFor(() => !nextStep(ui), 'no next step once issued');
    await ui.unmount();
  });

  it('the owner of a priced Sales quotation sees the waiting line and no Approve pricing', async () => {
    const reason = 'You own this quotation, so you cannot approve its pricing. A Sales manager approves it.';
    const offer = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, currency: 'USD', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '100', lines: [] };
    const dom = installDom(salesRep, server({ offer, pricingApproval: { applies: true, canApprove: false, refusedReason: reason, refusedCode: 'OWNER' } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-offer-note"]')), 'the waiting line');
    assert.equal(ui.byTestId('sales-offer-note').textContent, reason);
    assert.equal(nextStep(ui), null);
    assert.equal(ui.all('button').some((b) => b.textContent?.trim() === 'Approve pricing'), false);
    assert.equal(posts(dom.calls, '/quotation/approve'), 0);
    await ui.unmount();
  });

  it('a draft whose pricer is unknown: the header says why and offers Price', async () => {
    const reason = 'We do not know who priced this quotation. Price it again before approval.';
    const offer = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, currency: 'USD', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '100', lines: [] };
    const dom = installDom(salesManager, server({ offer, pricingApproval: { applies: true, canApprove: false, refusedReason: reason, refusedCode: 'NEEDS_PRICE' } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await waitForStep(ui, 'Price');
    assert.equal(ui.byTestId('sales-offer-note').textContent, reason);
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => posts(dom.calls, '/quotation/price') === 1, 'the Price');
    await ui.unmount();
  });

  it('Technical Office & Costing: the answers, the files and their download', async () => {
    const dom = installDom(salesRep, server());
    const saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL: () => 'blob:test', revokeObjectURL: () => undefined });
    restore = () => {
      Object.assign(URL, { createObjectURL: saved.create, revokeObjectURL: saved.revoke });
      dom.restore();
    };
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=technical');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-technical-section"]')), 'the section');
    assert.match(ui.byTestId('sales-answers').textContent || '', /Costing done.*Cora Costing.*Costed at today/);
    await ui.waitFor(() => /datasheet\.pdf/.test(ui.text()), 'the files');
    await ui.click(ui.button('Download'));
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/quotations/q1/files/f1'), 'the download');
    await ui.unmount();
  });

  it('the section tabs change the address and the part shown', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => ui.where.search === '?inquiry=q1&section=offer', 'the Offer section');
    await ui.click(ui.button('Technical Office & Costing'));
    assert.equal(ui.where.search, '?inquiry=q1&section=technical');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-technical-section"]')), 'the section');
    await ui.click(ui.button('Details'));
    assert.equal(ui.where.search, '?inquiry=q1&section=details');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-details-actions"]')), 'the Details actions');
    await ui.unmount();
  });
});
