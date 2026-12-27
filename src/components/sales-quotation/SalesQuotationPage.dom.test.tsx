/**
 * R2, pressed in a real DOM (jsdom) with a mocked server: the one Sales quotation page. Old addresses open it; its
 * header carries the one next step (Send to Technical Office, Create draft, Price, Approve pricing per D2, Issue);
 * the Replies & progress section has the answers and the files; Back returns to the list.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';
import { ALARM_REASON_FIRST, APPLY_TERMS_FIRST } from './SalesQuotationPage';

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
function server(options: { inquiry?: Over; flow?: Over; pricingApproval?: Over | null; offer?: Over | null; pricingAlarm?: Over | null } = {}) {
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
    if (p === '/api/v2/inquiries/q1/quotation' && call.method === 'GET') return { body: { quotation, pricingApproval: options.pricingApproval ?? null, pricingAlarm: options.pricingAlarm ?? null } };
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
async function typeInto(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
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
      assert.equal(ui.all('h1')[0]?.textContent, 'Acme Cables', 'the page is headed by the customer');
      assert.match(ui.byTestId('sales-quotation-header').textContent || '', /Quotation QUO26-00002 · V1/);
      // Back from Costing: the page opens on the Offer, and the address keeps the quotation.
      await ui.waitFor(() => ui.where.search === '?inquiry=q1&section=offer', 'the address');
      assert.match(ui.byTestId('sales-quotation-header').textContent || '', /Acme Cables.*QUO26-00002.*Substation 4.*Sara Sales.*Local.*PO-7781/);
      await ui.unmount();
    });
  }

  it('the old workflow link opens Replies & progress', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&tab=workflow');
    const selected = () => ui.all('[aria-label="Quotation sections"] [role="tab"]').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.trim();
    await ui.waitFor(() => selected() === 'Replies & progress', 'the progress section');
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

  it('prices with alarms: the header Approve asks for the reason in the Offer section first, then sends it', async () => {
    const offer = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, status: 'DRAFT', currency: 'USD', technicalOfferStatus: 'READY', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '12500', lines: [] };
    const pricingAlarm = { applies: true, hardBlockedLines: [], approvalRequiredLines: [{ lineNumber: 1, codes: ['FALLBACK_0PCT_MARGIN'] }], approved: false };
    const pricingApproval = { applies: true, canApprove: true, refusedReason: null, refusedCode: null };
    const dom = installDom(salesManager, server({ offer, pricingAlarm, pricingApproval }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await waitForStep(ui, 'Approve pricing');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="v2-quotation-alarm-reason"]')), 'the reason box in the Offer section');
    assert.match(ui.byTestId('v2-quotation-pricing-alarms').textContent || '', /Line 1: No approved pricing rule matched/);
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => ui.text().includes(ALARM_REASON_FIRST), 'what to do first');
    assert.equal(posts(dom.calls, '/quotation/approve'), 0);
    await typeInto(ui.host.querySelector<HTMLTextAreaElement>('[data-testid="v2-quotation-alarm-reason"]')!, 'Agreed with the customer');
    await ui.click(nextStep(ui)!);
    await ui.waitFor(() => posts(dom.calls, '/quotation/approve') === 1, 'the approval');
    const sent = dom.calls.find((c) => c.method === 'POST' && pathOf(c.url).endsWith('/quotation/approve'))!.body as { alarmApprovalReason?: string };
    assert.equal(sent.alarmApprovalReason, 'Agreed with the customer');
    await waitForStep(ui, 'Issue');
    await ui.unmount();
  });

  it('the header has the path line; changed margin or discount boxes are applied before Approve pricing', async () => {
    const offer = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, status: 'DRAFT', currency: 'USD', technicalOfferStatus: 'READY', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '100', lines: [{ id: 'l1', lineNumber: 1, itemDescription: 'CU 3x95', sellingPrice: '100' }] };
    const dom = installDom(salesManager, server({ offer, pricingApproval: { applies: true, canApprove: true, refusedReason: null, refusedCode: null } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=offer');
    await waitForStep(ui, 'Approve pricing');
    const path = ui.byTestId('sales-quotation-header').querySelector('[data-testid="techquote-stage-strip"]')!;
    assert.deepEqual([...path.querySelectorAll('li')].map((li) => li.getAttribute('data-state')), ['done', 'done', 'done', 'now']);
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="terms-discount-all"]')), 'the boxes');
    await typeInto(ui.byTestId('terms-discount-all') as never, '10');
    await ui.click(nextStep(ui)!);
    assert.equal(ui.byTestId('sales-step-warning').textContent?.trim(), APPLY_TERMS_FIRST);
    assert.equal(posts(dom.calls, '/quotation/approve'), 0);
    await ui.click(ui.byTestId('terms-apply'));
    await ui.waitFor(() => posts(dom.calls, '/quotation/price') === 1, 'the Price');
    await ui.waitFor(() => !ui.host.querySelector('[data-testid="sales-step-warning"]'), 'the warning to go');
    await ui.unmount();
  });

  it('a cable with no cost: no reason is asked, the page says what blocks the approval', async () => {
    const offer = { id: 'v1', quotationNumber: 'QUO26-00002', versionNo: 1, status: 'DRAFT', currency: 'USD', technicalOfferStatus: 'READY', commercialPricingStatus: 'PRICING_CALCULATED', sellingPrice: '12500', lines: [] };
    const pricingAlarm = { applies: true, hardBlockedLines: [{ lineNumber: 2, codes: ['BOM_MISSING'] }], approvalRequiredLines: [{ lineNumber: 2, codes: ['FALLBACK_0PCT_MARGIN'] }], approved: false };
    const dom = installDom(salesManager, server({ offer, pricingAlarm, pricingApproval: { applies: true, canApprove: true, refusedReason: null, refusedCode: null } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await waitForStep(ui, 'Approve pricing');
    await ui.waitFor(() => /Cannot be approved or issued until fixed: Line 2: The cable has no BOM\./.test(ui.text()), 'the reason');
    assert.equal(ui.host.querySelector('[data-testid="v2-quotation-alarm-reason"]'), null);
    await ui.unmount();
  });

  it('the page adds no container freight and no drum count to the Sales quotation', async () => {
    const dom = installDom(salesRep, server({ inquiry: { commercialProductsTotal: 12500 } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=details');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-header"]')), 'the header');
    assert.doesNotMatch(ui.text(), /Grand Total|Freight \(40HQ\)|Total Drums/);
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

  it('Replies & progress: the answers, the files and their download', async () => {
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
    await ui.click(ui.button('Replies & progress'));
    assert.equal(ui.where.search, '?inquiry=q1&section=technical');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-technical-section"]')), 'the section');
    await ui.click(ui.button('Details'));
    assert.equal(ui.where.search, '?inquiry=q1&section=details');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-details-actions"]')), 'the Details actions');
    await ui.unmount();
  });
});

describe('Sales quotation page: R2 review follow-ups', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });
  const shown = (ui: Ui, testId: string) => Boolean(ui.host.querySelector(`[data-testid="${testId}"]`));

  it('a quotation handed over in the router state (CRM, notifications, TO dashboards) opens the page and stays open', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, { pathname: '/internal/quotations', state: { inquiryId: 'q1' } });
    await ui.waitFor(() => shown(ui, 'sales-quotation-header'), 'the header');
    // The quotation went into the address, and the section is written beside it.
    await ui.waitFor(() => ui.where.search === '?inquiry=q1&section=offer', 'the address');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(shown(ui, 'sales-quotation-page'), 'the page is still open');
    await ui.click(ui.button('Files & cables'));
    assert.equal(ui.where.search, '?inquiry=q1&section=lines');
    assert.ok(shown(ui, 'sales-quotation-page'));
    await ui.unmount();
  });

  const toEvents = [
    { id: 'e0', versionNo: 1, action: 'send_to_technical_office', actionLabel: 'Sent', department: 'SALES', actorName: 'Sara Sales', comment: null, answer: null, createdAt: '2026-12-01T10:00:00Z' },
    { id: 'e1', versionNo: 1, action: 'release', actionLabel: 'Released', department: 'TECHNICAL_OFFICE', actorName: 'Tarek Engineer', comment: null, answer: null, createdAt: '2026-12-05T10:00:00Z' },
    { id: 'e2', versionNo: 1, action: 'costing_complete', actionLabel: 'Costing done', department: 'COSTING', actorName: 'Cora Costing', comment: null, answer: null, createdAt: '2026-12-10T09:00:00Z' },
  ];

  it('Replies & progress states the results without a comment; a representative gets no Costing workbench', async () => {
    const dom = installDom(salesRep, server({ flow: { events: toEvents } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=technical');
    await ui.waitFor(() => shown(ui, 'sales-path-results'), 'the results');
    const to = ui.byTestId('sales-result-technical-office');
    assert.equal(to.getAttribute('data-state'), 'released');
    assert.match(to.textContent || '', /Released · Released by Tarek Engineer · /);
    const costing = ui.byTestId('sales-result-costing');
    assert.equal(costing.getAttribute('data-state'), 'done');
    assert.match(costing.textContent || '', /Costing done · Done by Cora Costing · /);
    // No comment was given, so nothing is listed under Answers: the results still say it.
    assert.match(ui.text(), /No answer from the Technical Office or Costing yet\./);
    await ui.waitFor(() => Boolean(ui.host.querySelector('#inquiry-workspace')), 'the detail');
    assert.doesNotMatch(ui.text(), /Costing Engine Workbench/);
    assert.equal(ui.host.querySelector<HTMLElement>('#inquiry-workspace')?.hidden, true, 'nothing of the detail under the section');
    await ui.unmount();
  });

  it('a Sales manager keeps the Costing workbench under Replies & progress, below the results', async () => {
    const dom = installDom(salesManager, server({ flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', events: toEvents.slice(0, 1) } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=technical');
    await ui.waitFor(() => shown(ui, 'sales-path-results'), 'the results');
    assert.match(ui.byTestId('sales-result-technical-office').textContent || '', /With the Technical Office · Sent by Sara Sales/);
    assert.equal(ui.byTestId('sales-result-costing').getAttribute('data-state'), 'not_yet');
    await ui.waitFor(() => /Costing Engine Workbench/.test(ui.text()), 'the Costing workbench');
    await ui.unmount();
  });

  const withLine = { lines: [{ id: 'l1', lineNumber: 1, cableDescription: 'CU/XLPE 3x95', requestedQuantity: 1, requestedLengthMeters: 1000, attachments: [] }] };
  const lineCostingCalls = (calls: FetchCall[]) => calls.filter((c) => c.method === 'GET' && /^\/api\/inquiries\/[^/]+\/lines\/[^/]+\/costing$/.test(pathOf(c.url))).length;
  const costingServer = () => {
    const base = server({ inquiry: withLine, flow: { events: toEvents } });
    return (call: FetchCall) =>
      pathOf(call.url) === '/api/inquiries/q1/lines/l1/costing' ? { body: { breakdown: null } } : base(call);
  };

  it('a representative going from Lines to Replies & progress never loads the line costing', async () => {
    const dom = installDom(salesRep, costingServer());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=lines');
    await ui.waitFor(() => /CU\/XLPE 3x95/.test(ui.text()), 'the line under Lines');
    await ui.click(ui.button('Replies & progress'));
    assert.equal(ui.where.search, '?inquiry=q1&section=technical');
    await ui.waitFor(() => shown(ui, 'sales-path-results'), 'the results');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(lineCostingCalls(dom.calls), 0, 'no line costing reaches a representative');
    assert.doesNotMatch(ui.text(), /Costing Engine Workbench/);
    await ui.unmount();
  });

  it('a Sales manager going from Lines to Replies & progress gets the line costing', async () => {
    const dom = installDom(salesManager, costingServer());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=lines');
    await ui.waitFor(() => /CU\/XLPE 3x95/.test(ui.text()), 'the line under Lines');
    assert.equal(lineCostingCalls(dom.calls), 0, 'not loaded under Lines');
    await ui.click(ui.button('Replies & progress'));
    await ui.waitFor(() => lineCostingCalls(dom.calls) > 0, 'the line costing');
    await ui.waitFor(() => /Costing Engine Workbench/.test(ui.text()), 'the Costing workbench');
    await ui.unmount();
  });

  it('the attachments sit under Lines, not under Offer', async () => {
    const dom = installDom(salesRep, server());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1&section=lines');
    await ui.waitFor(() => /Quotation Documents & Attachments/.test(ui.text()), 'the attachments under Lines');
    await ui.click(ui.button('Offer'));
    assert.equal(ui.where.search, '?inquiry=q1&section=offer');
    await ui.waitFor(() => !/Quotation Documents & Attachments/.test(ui.text()), 'no attachments under Offer');
    await ui.unmount();
  });

  it('the quotation cannot be read: a short message and Retry, which opens it', async () => {
    let fail = true;
    const base = server();
    const dom = installDom(salesRep, (call) => {
      if (pathOf(call.url) === '/api/quotation-flow/quotations/q1' && fail) return { status: 500, body: { error: 'The quotation could not be loaded. Try again.' } };
      return base(call);
    });
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => shown(ui, 'sales-quotation-load-error'), 'the message');
    assert.match(ui.byTestId('sales-quotation-load-error').textContent || '', /could not be loaded/);
    assert.equal(shown(ui, 'sales-quotation-editor'), false, 'not the old editor');
    fail = false;
    await ui.click(ui.button('Retry'));
    await ui.waitFor(() => shown(ui, 'sales-quotation-header'), 'the header after Retry');
    assert.equal(shown(ui, 'sales-quotation-load-error'), false);
    await ui.unmount();
  });

  it('the quotation is not found: the message and Back to quotations, no Retry', async () => {
    const dom = installDom(salesRep, (call) =>
      pathOf(call.url) === '/api/quotation-flow/quotations/q1'
        ? { status: 404, body: { error: 'Quotation not found.', code: 'NOT_FOUND' } }
        : pathOf(call.url) === '/api/quotation-flow/sales/quotations'
          ? { body: { page: 1, pageSize: 25, total: 0, rows: [] } }
          : server()(call)
    );
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => shown(ui, 'sales-quotation-load-error'), 'the message');
    const box = ui.byTestId('sales-quotation-load-error');
    assert.match(box.textContent || '', /Quotation not found\./);
    assert.equal([...box.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Retry'), false, 'no Retry');
    await ui.click(ui.byTestId('sales-load-error-back'));
    assert.equal(ui.where.search, '?tab=quotations&selected=q1');
    await ui.waitFor(() => shown(ui, 'sales-quotations-list'), 'the list');
    await ui.unmount();
  });

  const withRegister = (options: Parameters<typeof server>[0] = {}) => {
    const base = server(options);
    return (call: FetchCall) => {
      const p = pathOf(call.url);
      if (p === '/api/inquiries' && call.method === 'GET') return { body: { inquiries: [inquiry(options.inquiry)], total: 1, page: 1, pageSize: 25 } };
      if (p === '/api/quotation-flow/sales/quotations') return { body: { page: 1, pageSize: 25, total: 0, rows: [] } };
      return base(call);
    };
  };

  it('Search all records: a Sales quotation on the path opens its page', async () => {
    const dom = installDom(salesRep, withRegister());
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.click(ui.byTestId('sales-open-register'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[title="Open QUO26-00002"]')), 'the record in the register');
    await ui.click(ui.host.querySelector<HTMLElement>('[title="Open QUO26-00002"]')!);
    await ui.waitFor(() => shown(ui, 'sales-quotation-header'), 'the quotation page');
    assert.match(ui.where.search, /^\?inquiry=q1/);
    await ui.unmount();
  });

  it('Search all records: a VIP (Eland) inquiry stays in the register editor', async () => {
    const dom = installDom(salesRep, withRegister({ flow: { onTechnicalOfficePath: false, recordNoun: 'Inquiry' }, inquiry: { commercialMetadata: {} } }));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?tab=quotations');
    await ui.click(ui.byTestId('sales-open-register'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[title="Open QUO26-00002"]')), 'the record in the register');
    await ui.click(ui.host.querySelector<HTMLElement>('[title="Open QUO26-00002"]')!);
    await ui.waitFor(() => dom.calls.some((c) => pathOf(c.url) === '/api/quotation-flow/quotations/q1'), 'the path read');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(shown(ui, 'sales-quotation-editor'));
    assert.equal(shown(ui, 'sales-quotation-header'), false);
    await ui.unmount();
  });
});
