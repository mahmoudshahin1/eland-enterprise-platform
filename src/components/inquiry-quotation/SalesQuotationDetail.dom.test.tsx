/**
 * Block 2 (UX review), items 4-8, pressed in a real DOM (jsdom) with a mocked server: a quotation Sales made,
 * opened on a staff screen, reads its where-now line instead of the legacy status, has no legacy Submit, one way
 * back, a "Quotation QUO… · Vn" title, one "Drums & cutting" tab, no tab shortcuts in the header, and a copy dialog
 * that is a real dialog (Esc closes it) and says where the new version goes. The Sales quotation page header (R2) offers
 * Send to Technical Office while the version is with Sales and not sent.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CommercialInquiryDetail } from './CommercialInquiryDetail';
import { SalesQuotationsView } from '../internal/SalesQuotationsView';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const salesManager: TestUser = { id: 'sm1', fullName: 'Sami Manager', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true, costingPricing: false } };
const pathOf = (url: string) => url.split('?')[0];

function salesQuotation(over: Record<string, unknown> = {}) {
  return {
    id: 'q1',
    inquiryNumber: 'QUO26-00002',
    versionNo: 1,
    isCurrent: true,
    status: 'SUBMITTED',
    customerName: 'Acme Cables',
    customerReference: 'PO-7781',
    currency: 'USD',
    lines: [],
    quotations: [],
    commercialMetadata: {
      inquiryProcessSource: 'CREATED_BY_SALES',
      quotationFlowLock: { inquiryId: 'q1', stage: 'SALES', toStatus: 'RELEASED', holderUserId: null, sentOnce: true },
    },
    ...over,
  };
}

function flowDetail(over: Record<string, unknown> = {}) {
  return {
    inquiryId: 'q1',
    recordNoun: 'Quotation',
    inquiryNumber: 'QUO26-00002',
    versionNo: 1,
    isCurrent: true,
    customerName: 'Acme Cables',
    projectName: null,
    marketRegion: 'LOCAL',
    marketRegionLabel: 'Local',
    priority: 'NORMAL',
    stage: 'SALES',
    stageLabel: 'Sales',
    toStatus: 'NOT_SENT',
    toStatusLabel: 'Not sent',
    whereNow: 'With Sales',
    holderUserId: null,
    holderName: null,
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: null,
    counters: { totalWorkingDays: 0, technicalOfficeWorkingDays: 0, technicalOfficeDueDays: 3, technicalOfficeTone: 'NOT_STARTED', departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 0, PROCUREMENT: 0, COSTING: 0 } },
    availableActions: ['send_to_technical_office', 'send_to_costing'],
    sendToTechnicalOfficeBlockedReason: null,
    containerStudyShownByDefault: false,
    sentToTechnicalOfficeAt: null,
    onTechnicalOfficePath: true,
    events: [],
    ...over,
  };
}

function route(inquiry: Record<string, unknown>, flow?: Record<string, unknown>) {
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    if (p === '/api/inquiries/q1' && call.method === 'GET') return { body: { inquiry } };
    if (p === '/api/inquiries/q1/new-version' && call.method === 'POST')
      return { body: { inquiry: { ...inquiry, id: 'q2', versionNo: 2, status: 'DRAFT', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } } } };
    if (p === '/api/inquiries/q2' && call.method === 'GET')
      return { body: { inquiry: { ...inquiry, id: 'q2', versionNo: 2, status: 'DRAFT', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } } } };
    if (flow && p === '/api/quotation-flow/quotations/q1/actions' && call.method === 'POST') return { body: { ok: true } };
    if (flow && p === '/api/quotation-flow/quotations/q1') return { body: flow };
    return undefined;
  };
}

type Ui = Awaited<ReturnType<typeof mount>>;
const tabLabels = (ui: Ui) => ui.all('[role="tab"]').map((t) => (t.textContent || '').replace(/\d+$/, '').trim());
const HEADER_WORKFLOW = 'button[title="Open Workflow Status Tab"]';
const buttonLabels = (ui: Ui) => ui.all('button').map((b) => b.textContent?.trim() || '');

describe('Sales quotation detail (staff)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('reads its where-now line, has a quotation title, one way back and no legacy Submit or header Workflow', async () => {
    const dom = installDom(salesRep, route(salesQuotation({ status: 'DRAFT' })));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} hideBackLink hideWorkflowButton />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    assert.equal(ui.all('h1')[0]?.textContent, 'Quotation QUO26-00002 · V1');
    assert.match(ui.text(), /Customer ref: PO-7781/);
    assert.equal(ui.byTestId('sales-quotation-where-now').textContent, 'Back with Sales after costing');
    assert.equal(ui.byTestId('header-status-where-now').textContent, 'Back with Sales after costing');
    assert.doesNotMatch(ui.text(), /Draft|Submitted/);
    const labels = buttonLabels(ui);
    assert.equal(labels.includes('Submit'), false, 'no legacy Submit');
    assert.equal(labels.some((b) => /^Back to/.test(b)), false, 'no second back link');
    assert.equal(ui.host.querySelector(HEADER_WORKFLOW), null, 'the Where-now bar carries Workflow');
    await ui.unmount();
  });

  for (const [name, over] of [
    ['approved', { status: 'CLOSED' }],
    ['ordered', { status: 'SUBMITTED', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES', releasedSalesOrderId: 'so1' } }],
    ['older', { status: 'SUBMITTED', isCurrent: false }],
  ] as const) {
    it(`an ${name} version keeps its own status chip, not the where-now line`, async () => {
      const dom = installDom(salesRep, route(salesQuotation(over)));
      restore = dom.restore;
      const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} />, '/');
      await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
      assert.equal(ui.host.querySelector('[data-testid="sales-quotation-where-now"]'), null);
      assert.equal(ui.host.querySelector('[data-testid="header-status-where-now"]'), null);
      await ui.unmount();
    });
  }

  it('elsewhere the back link names quotations and the Workflow button stays', async () => {
    const dom = installDom(salesRep, route(salesQuotation()));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    assert.ok(ui.button('Back to quotations'));
    assert.ok(ui.host.querySelector(HEADER_WORKFLOW));
    await ui.unmount();
  });

  it('a customer (VIP) inquiry on the same screen keeps its status chip, Submit and Back to inquiries', async () => {
    const vip = salesQuotation({ status: 'DRAFT', inquiryNumber: 'INQ26-00009', customerReference: null, commercialMetadata: {} });
    const dom = installDom(salesRep, route(vip));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} hideBackLink hideWorkflowButton />, '/');
    await ui.waitFor(() => /INQ26-00009/.test(ui.text()), 'the inquiry');
    assert.equal(ui.all('h1')[0]?.textContent, 'Inquiry / INQ26-00009');
    assert.equal(ui.host.querySelector('[data-testid="sales-quotation-where-now"]'), null);
    const labels = buttonLabels(ui);
    assert.ok(labels.includes('Submit'));
    assert.ok(labels.includes('Back to inquiries'));
    assert.ok(tabLabels(ui).includes('Cutting'));
    await ui.unmount();
  });

  it('one Drums & cutting tab, no header tab shortcuts; a Sales representative gets no Costing or Audit Trail', async () => {
    const dom = installDom(salesRep, route(salesQuotation()));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    const tabs = tabLabels(ui);
    assert.ok(tabs.includes('Drums & cutting'));
    for (const gone of ['Drums', 'Cutting', 'Costing', 'Audit Trail']) assert.equal(tabs.includes(gone), false, gone);
    const nav = ui.byTestId('inquiry-header-nav');
    const navButtons = Array.from(nav.querySelectorAll('button')).map((b) => b.textContent?.trim() || '');
    assert.deepEqual(navButtons.filter((b) => !/^Versions/.test(b)), []);
    await ui.unmount();
  });

  it('a Sales manager keeps the Costing and Audit Trail tabs', async () => {
    const dom = installDom(salesManager, route(salesQuotation()));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    const tabs = tabLabels(ui);
    assert.ok(tabs.includes('Costing'));
    assert.ok(tabs.includes('Audit Trail'));
    assert.ok(tabs.includes('Drums & cutting'));
    await ui.unmount();
  });

  it('Copy to new version is a dialog that says where the copy goes, closes on Esc, and confirms the copy', async () => {
    const dom = installDom(salesRep, route(salesQuotation()));
    // The page tells other screens with a CustomEvent: use the jsdom window's own constructor.
    const savedCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
    Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true, writable: true });
    restore = () => {
      if (savedCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', savedCustomEvent);
      dom.restore();
    };
    // The page around the detail opens the new version (as InquiryQuotationWorkspace does).
    const Host: React.FC = () => {
      const [id, setId] = React.useState('q1');
      return <CommercialInquiryDetail inquiryId={id} onBack={() => undefined} onInquiryChanged={(next) => setId(next.id)} />;
    };
    const ui = await mount(<Host />, '/');
    await ui.waitFor(() => /QUO26-00002/.test(ui.text()), 'the quotation');
    await ui.click(ui.button('Copy to new version'));
    const dialog = ui.byTestId('copy-version-dialog');
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby') || '')?.textContent, 'Copy to new version');
    assert.match(ui.byTestId('copy-version-where').textContent || '', /opens here as a draft with you/);
    const { act } = await import('react');
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    assert.equal(ui.host.querySelector('[data-testid="copy-version-dialog"]'), null);
    await ui.click(ui.button('Copy to new version'));
    await ui.click(ui.button('Copy to new version', ui.byTestId('copy-version-dialog')));
    await ui.waitFor(() => /V2 created\.\s*It is with you as a draft\./.test(document.body.textContent || ''), 'the notice');
    assert.ok(dom.calls.some((c) => c.method === 'POST' && pathOf(c.url) === '/api/inquiries/q1/new-version'));
    await ui.unmount();
  });
});

describe('Staff screens of other records keep their wording', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  it('a customer (VIP) inquiry: the copy dialog has no Sales wording and the notice is the old one', async () => {
    const vip = salesQuotation({ inquiryNumber: 'INQ26-00009', customerReference: null, commercialMetadata: {} });
    const dom = installDom(salesManager, route(vip));
    const savedCustomEvent = Object.getOwnPropertyDescriptor(globalThis, 'CustomEvent');
    Object.defineProperty(globalThis, 'CustomEvent', { value: window.CustomEvent, configurable: true, writable: true });
    restore = () => {
      if (savedCustomEvent) Object.defineProperty(globalThis, 'CustomEvent', savedCustomEvent);
      dom.restore();
    };
    const Host: React.FC = () => {
      const [id, setId] = React.useState('q1');
      return <CommercialInquiryDetail inquiryId={id} onBack={() => undefined} onInquiryChanged={(next) => setId(next.id)} />;
    };
    const ui = await mount(<Host />, '/');
    await ui.waitFor(() => /INQ26-00009/.test(ui.text()), 'the inquiry');
    await ui.click(ui.button('Copy to new version'));
    assert.equal(ui.host.querySelector('[data-testid="copy-version-where"]'), null);
    await ui.click(ui.button('Copy to new version', ui.byTestId('copy-version-dialog')));
    await ui.waitFor(() => /Copied V1 to new version V2\./.test(document.body.textContent || ''), 'the notice');
    assert.doesNotMatch(document.body.textContent || '', /It is with you as a draft/);
    await ui.unmount();
  });
});

describe('Sends from the quotation page (R2: the Sales quotation page header, which replaced the Where-now bar for Sales)', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  const view = (
    <SalesQuotationsView
      editing={{ inquiryId: 'q1', workflowTab: false }}
      listInquiryId={null}
      search=""
      onEdit={() => undefined}
      onShowInList={() => undefined}
      onNewQuotation={() => undefined}
    />
  );
  const steps = (ui: Ui) => ui.byTestId('sales-quotation-steps');
  const withPath = (over: Record<string, unknown> = {}) => flowDetail({ versions: [], ...over });

  it('with Sales and not sent: Send to Technical Office and Send to Costing open the path dialog', async () => {
    const dom = installDom(salesRep, route(salesQuotation({ status: 'DRAFT', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), withPath()));
    restore = dom.restore;
    const ui = await mount(view, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-steps"]')), 'the page header');
    assert.ok(ui.button('Send to Technical Office', steps(ui)));
    assert.ok(ui.button('Send to Costing', steps(ui)));
    // Headed by the customer; the number and version are the one line under it.
    const header = ui.byTestId('sales-quotation-header');
    assert.deepEqual([...header.querySelectorAll('h1')].map((h) => h.textContent), ['Acme Cables']);
    assert.deepEqual([...header.querySelectorAll('span')].map((e) => e.textContent).filter((t) => /^Quotation \S+ · V\d+$/.test(t || '')), ['Quotation QUO26-00002 · V1']);
    // One way back, and no Workflow button in the header (Workflow is a section).
    assert.equal(ui.host.querySelector(HEADER_WORKFLOW), null);
    assert.equal(buttonLabels(ui).filter((b) => /^Back to/.test(b)).length, 1);
    await ui.click(ui.button('Send to Technical Office', steps(ui)));
    assert.match(document.body.textContent || '', /Pick the region and the priority/);
    await ui.unmount();
  });

  it('only the Sales owner gets the send buttons; others see why', async () => {
    const reason = "Only the quotation's Sales owner sends it to the Technical Office.";
    const dom = installDom(salesRep, route(salesQuotation(), withPath({ availableActions: [], sendToTechnicalOfficeBlockedReason: reason })));
    restore = dom.restore;
    const ui = await mount(view, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-steps"]')), 'the page header');
    assert.equal(buttonLabels(ui).includes('Send to Technical Office'), false);
    assert.match(ui.text(), new RegExp(reason.replace(/[.']/g, '.')));
    await ui.unmount();
  });

  it('once sent, the header has no send buttons', async () => {
    const dom = installDom(salesRep, route(salesQuotation(), withPath({ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', whereNow: 'Technical Office box', availableActions: [] })));
    restore = dom.restore;
    const ui = await mount(view, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-steps"]')), 'the page header');
    assert.equal(buttonLabels(ui).some((b) => /^Send to/.test(b)), false);
    await ui.unmount();
  });

  it('returned to Sales: Send to Technical Office is offered again when the server allows it', async () => {
    const dom = installDom(
      salesRep,
      route(salesQuotation(), withPath({ toStatus: 'RETURNED_TO_SALES', whereNow: 'Returned to Sales', sentToTechnicalOfficeAt: '2026-12-01T10:00:00Z' }))
    );
    restore = dom.restore;
    const ui = await mount(view, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-steps"]')), 'the page header');
    assert.ok(ui.button('Send to Technical Office', steps(ui)));
    assert.ok(ui.button('Send to Costing', steps(ui)));
    await ui.unmount();
  });

  it('after a send from the header, the quotation below reloads too', async () => {
    const dom = installDom(salesRep, route(salesQuotation({ status: 'DRAFT', commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } }), withPath()));
    restore = dom.restore;
    const ui = await mount(view, '/internal/quotations?inquiry=q1');
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-quotation-steps"]')), 'the page header');
    await ui.waitFor(() => dom.calls.some((c) => c.method === 'GET' && pathOf(c.url) === '/api/inquiries/q1'), 'the quotation');
    const detailReads = () => dom.calls.filter((c) => c.method === 'GET' && pathOf(c.url) === '/api/inquiries/q1').length;
    const before = detailReads();
    await ui.click(ui.button('Send to Technical Office', steps(ui)));
    const confirm = document.querySelector<HTMLElement>('[data-testid="flow-action-confirm"]');
    assert.ok(confirm, 'the send dialog');
    await ui.click(confirm);
    await ui.waitFor(() => dom.calls.some((c) => c.method === 'POST' && pathOf(c.url) === '/api/quotation-flow/quotations/q1/actions'), 'the send');
    await ui.waitFor(() => detailReads() > before, 'the quotation reloads');
    await ui.unmount();
  });

  const lineDto = {
    id: 'l1', lineNumber: 1, cableDescription: 'NYY 4x16 made by the Technical Office', materialNumber: null, requestedQuantity: 1, requestedLengthMeters: 1000,
    cableTolerancePercent: 1, status: 'DRAFT', attachments: [], drumSchedule: null, configurationPayload: null,
  };
  const draftMeta = { inquiryProcessSource: 'CREATED_BY_SALES', inquiryProcessCode: 'STANDARD_WORKFLOW' };
  const lineControls = (ui: Ui) => ({
    buttons: buttonLabels(ui).filter((b) => /^(Add Line|Add Cable|Edit Line|Duplicate|Recalculate Line)$/.test(b)),
    rowActions: ui.all('button[title="Edit Line"], button[title="Cutting"], button[title="Delete Line"], button[title="Move Up"], button[title="Move Down"]').length,
    inputs: ui.all('input[type="number"]').filter((el) => /length|tolerance/i.test(el.getAttribute('aria-label') || '')).length,
  });

  for (const user of [salesRep, salesManager]) {
    it(`${user.roles[0]}: a draft shows the Technical Office's cables with nothing to add, change, copy, move or delete`, async () => {
      const dom = installDom(user, route(salesQuotation({ status: 'DRAFT', commercialMetadata: draftMeta, lines: [lineDto] })));
      restore = dom.restore;
      const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} initialTab="lines" />, '/');
      await ui.waitFor(() => /NYY 4x16 made by the Technical Office/.test(ui.text()), 'the cable');
      assert.deepEqual(lineControls(ui), { buttons: [], rowActions: 0, inputs: 0 });
      assert.equal(ui.all('tbody input[type="checkbox"]').length, 0, 'no line to select');
      await ui.unmount();
    });
  }

  it('a draft without a cable tells Sales who adds them', async () => {
    const dom = installDom(salesRep, route(salesQuotation({ status: 'DRAFT', commercialMetadata: draftMeta })));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} initialTab="lines" />, '/');
    await ui.waitFor(() => /No cables added yet/.test(ui.text()), 'the empty list');
    assert.match(ui.text(), /The Technical Office adds the cables from the customer's request\./);
    assert.deepEqual(lineControls(ui).buttons, []);
    await ui.unmount();
  });

  it('the VIP inquiry keeps its line buttons for Sales', async () => {
    const vip = { inquiryProcessSource: 'CUSTOMER_OVERRIDE', inquiryProcessCode: 'VIP_FAST_TRACK' };
    const dom = installDom(salesRep, route(salesQuotation({ status: 'DRAFT', commercialMetadata: vip, lines: [lineDto] })));
    restore = dom.restore;
    const ui = await mount(<CommercialInquiryDetail inquiryId="q1" onBack={() => undefined} initialTab="lines" />, '/');
    await ui.waitFor(() => /NYY 4x16/.test(ui.text()), 'the cable');
    assert.deepEqual(lineControls(ui).buttons, ['Add Line']);
    assert.equal(lineControls(ui).rowActions, 3);
    await ui.unmount();
  });
});
