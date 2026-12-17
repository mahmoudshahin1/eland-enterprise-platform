/**
 * Live refresh on every screen of item 8 that the review found without it (finding 3), in a real DOM: Sales
 * customer requests, the custom cable queue (Costing and Sales), VIP Custom Cables, the Technical Office request
 * page, Order release and Sales orders. Each reloads when a change it shows arrives, ignores other topics, and
 * (where it has dialogs) holds the reload while one is open. Also: the department box never shows a late detail
 * reply for a quotation the user has left (finding 8).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { useState } from 'react';
import { installDom, mount, skip, type FetchCall, type FetchRoute, type TestUser } from '../../components/dashboard/domTestHarness';
import { liveStream } from './liveStreamClient';
import { SalesWorkbench } from '../../components/sales/SalesWorkbench';
import { CustomCableQueue } from '../../components/custom-cable/CustomCableQueue';
import { VipCustomCablesList } from '../../components/technical-office/vip-cables/VipCustomCablesList';
import { TechnicalOfficeRequestDetailS3 } from '../../components/technical-office/TechnicalOfficeRequestDetailS3';
import OrderReleaseWorkspace from '../../components/fulfillment/OrderReleaseWorkspace';
import { CommercialFulfillmentWorkspace } from '../../components/fulfillment/CommercialFulfillmentWorkspace';
import { DepartmentQuotationBox } from '../../components/quotation-flow/DepartmentQuotationBox';
import type { QuotationFlowDetail } from '../quotationFlowApiService';

const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_MANAGER'], permissions: { salesQuotations: true } };
const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_MANAGER'], permissions: { costing: true } };
const engineer: TestUser = { id: 'e1', fullName: 'Eng One', roles: ['TECHNICAL_OFFICE_MANAGER'], permissions: { technicalOffice: true } };
const finance: TestUser = { id: 'f1', fullName: 'Fin One', roles: ['FINANCE_MANAGER'], permissions: { salesQuotations: true } };

const { act } = React as unknown as { act: (fn: () => Promise<void>) => Promise<void> };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const path = (c: FetchCall) => c.url.split('?')[0];

const ROUTES: FetchRoute = (call) => {
  const p = path(call);
  if (p === '/api/sales-workbench') return { body: { requests: [], statusCounts: {}, canAssign: true } };
  if (p === '/api/sales-workbench/sales-users') return { body: { users: [] } };
  if (p === '/api/custom-cable-requests') return { body: { requests: [], statusCounts: null } };
  if (p === '/api/order-release') return { body: { rows: [], capabilities: {} } };
  if (p === '/api/sales-orders') return { body: { salesOrders: [] } };
  return undefined;
};

/** Mounts a screen and returns a counter of the calls to `endpoint` (path, or a predicate). */
async function start(user: TestUser, element: React.ReactElement, url: string, endpoint: string | ((c: FetchCall) => boolean)) {
  const dom = installDom(user, ROUTES);
  restore = dom.restore;
  const matches = typeof endpoint === 'string' ? (c: FetchCall) => path(c) === endpoint && c.method === 'GET' : endpoint;
  const page = await mount(element, url);
  const loads = () => dom.calls.filter(matches).length;
  await page.waitFor(() => loads() > 0, 'the first load');
  return { page, loads, calls: dom.calls };
}

/** Emits changes on the browser's live channel and lets the debounce run. */
async function emit(...topics: string[][]) {
  await act(async () => {
    for (const t of topics) liveStream.emit({ type: 'change', change: { kind: 'request', topics: t } });
    await wait(650);
  });
}

describe('Live refresh on the screens of finding 3', { skip }, () => {
  it('Sales customer requests reload on a request change, not on an order change, and not under an open drawer', async () => {
    const { page, loads } = await start(sales, <SalesWorkbench />, '/internal/quotations?tab=requests', '/api/sales-workbench');
    const first = loads();
    await emit(['orders', 'order:o1']);
    assert.equal(loads(), first, 'an order is not on this screen');
    await emit(['requests', 'request:r1'], ['requests', 'request:r2']);
    await page.waitFor(() => loads() === first + 1, 'one quiet reload for the burst');
    await page.unmount();

    const held = await start(sales, <SalesWorkbench focusRequestId="r9" />, '/internal/quotations?tab=requests', '/api/sales-workbench');
    const before = held.loads();
    await emit(['requests', 'request:r1']);
    assert.equal(held.loads(), before, 'no reload while the request drawer is open');
    await held.page.unmount();
  });

  it('the custom cable queue (Costing and Sales) reloads on a request change, and not under an open drawer', async () => {
    for (const stage of ['costing', 'sales'] as const) {
      const isQueue = (c: FetchCall) => path(c) === '/api/custom-cable-requests' && c.url.includes(`stage=${stage}`);
      const { page, loads } = await start(stage === 'costing' ? costing : sales, <CustomCableQueue stage={stage} />, '/internal/costing', isQueue);
      const first = loads();
      await emit(['quotations', 'quotation:i1']);
      assert.equal(loads(), first, `${stage}: a quotation-only change is not this queue`);
      await emit(['requests', 'request:r1']);
      await page.waitFor(() => loads() === first + 1, `${stage}: a reload`);
      await page.unmount();
    }
    const isQueue = (c: FetchCall) => path(c) === '/api/custom-cable-requests' && c.url.includes('stage=costing');
    const held = await start(costing, <CustomCableQueue stage="costing" focusRequestId="r9" />, '/internal/costing', isQueue);
    const before = held.loads();
    await emit(['requests', 'request:r1']);
    assert.equal(held.loads(), before, 'no reload while the request drawer is open');
    await held.page.unmount();
  });

  it('VIP Custom Cables reloads its list on a request change', async () => {
    const isList = (c: FetchCall) => path(c) === '/api/custom-cable-requests' && c.url.includes('stage=technical_office');
    const { page, loads } = await start(engineer, <VipCustomCablesList token="tok" onOpen={() => undefined} />, '/internal/technical-office/vip-cables', isList);
    const first = loads();
    await emit(['orders']);
    assert.equal(loads(), first);
    await emit(['requests', 'request:r1']);
    await page.waitFor(() => loads() === first + 1, 'a reload');
    await page.unmount();
  });

  it('the Technical Office request page reloads its own request only', async () => {
    const isDetail = (c: FetchCall) => path(c) === '/api/custom-cable-requests/r1/detail';
    const { page, loads } = await start(engineer, <TechnicalOfficeRequestDetailS3 requestId="r1" />, '/internal/technical-office/requests/r1', isDetail);
    const first = loads();
    await emit(['requests', 'request:r2']);
    assert.equal(loads(), first, 'another request is not this page');
    await emit(['requests', 'request:r1']);
    await page.waitFor(() => loads() === first + 1, 'a reload of this request');
    await page.unmount();
  });

  it('Order release reloads the queue on an order change, and the open order in place', async () => {
    const isQueue = (c: FetchCall) => path(c) === '/api/order-release';
    const isOrder = (c: FetchCall) => path(c) === '/api/order-release/so-1';
    const { page, loads, calls } = await start(finance, <OrderReleaseWorkspace />, '/internal/order-release?order=so-1', isQueue);
    await page.waitFor(() => calls.some(isOrder), 'the open order');
    const first = loads();
    const orderLoads = calls.filter(isOrder).length;
    await emit(['requests']);
    assert.equal(loads(), first, 'a request is not an order');
    await emit(['orders', 'order:so-1']);
    await page.waitFor(() => loads() === first + 1 && calls.filter(isOrder).length === orderLoads + 1, 'queue and open order reloaded');
    await page.unmount();
  });

  it('Sales orders reloads the list on an order change, and the open order on its own change', async () => {
    const { page, loads } = await start(sales, <CommercialFulfillmentWorkspace />, '/internal/sales-orders', '/api/sales-orders');
    const first = loads();
    await emit(['quotations']);
    assert.equal(loads(), first);
    await emit(['orders', 'order:so-1']);
    await page.waitFor(() => loads() === first + 1, 'a quiet list reload');
    await page.unmount();

    const isOrder = (c: FetchCall) => path(c) === '/api/sales-orders/so-1';
    const open = await start(sales, <CommercialFulfillmentWorkspace />, '/internal/sales-orders?view=orders&id=so-1', isOrder);
    const before = open.loads();
    await emit(['orders', 'order:so-2']);
    assert.equal(open.loads(), before, 'another order');
    await emit(['orders', 'order:so-1']);
    await open.page.waitFor(() => open.loads() === before + 1, 'the open order reloaded');
    await open.page.unmount();
  });
});

const detailOf = (id: string, number: string): QuotationFlowDetail =>
  ({
    inquiryId: id,
    inquiryNumber: number,
    versionNo: 1,
    isCurrent: true,
    customerName: 'Nile Contracting',
    projectName: 'Substation 4',
    marketRegion: 'EXPORT_AFRICA',
    marketRegionLabel: 'Export Africa',
    priority: 'NORMAL',
    stage: 'PROCUREMENT',
    stageLabel: 'Procurement',
    toStatus: 'IN_PROGRESS',
    toStatusLabel: 'In progress',
    whereNow: 'Procurement',
    holderUserId: null,
    holderName: null,
    salesUserName: 'Sara Sales',
    lastComment: null,
    stageEnteredAt: '2026-12-15T11:10:00.000Z',
    counters: {
      totalWorkingDays: 1,
      technicalOfficeWorkingDays: 1,
      technicalOfficeDueDays: 3,
      technicalOfficeTone: 'DONE',
      departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
      holdWorkingDays: 0,
    },
    availableActions: [],
    containerStudyShownByDefault: false,
    sentToTechnicalOfficeAt: '2026-12-13T08:40:00.000Z',
    onTechnicalOfficePath: true,
    created: { at: '2026-12-13T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@energya.test' },
    technicalSummary: null,
    versions: [{ id, inquiryNumber: number, versionNo: 1, isCurrent: true, createdAt: '2026-12-13T08:00:00.000Z', stage: 'PROCUREMENT', toStatus: 'IN_PROGRESS' }],
    events: [],
  }) as unknown as QuotationFlowDetail;

describe('Department box: a late live reply for the quotation the user left is dropped (finding 8)', { skip }, () => {
  it('shows the quotation now selected, not the previous one', async () => {
    const procurement: TestUser = { id: 'p1', fullName: 'Pat Procurement', roles: ['PROCUREMENT_MANAGER'], permissions: { procurement: true } };
    const dom = installDom(procurement, (call) => {
      const p = path(call);
      if (p === '/api/quotation-flow/departments/procurement/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
      if (p === '/api/quotation-flow/quotations/qa') return { body: detailOf('qa', 'QUO26-000A') };
      if (p === '/api/quotation-flow/quotations/qb') return { body: detailOf('qb', 'QUO26-000B') };
      if (p.startsWith('/api/quotation-flow/')) return { body: {} };
      return undefined;
    });
    restore = dom.restore;
    // The detail of A answers slowly from now on (a live refresh in flight when the user picks B).
    const harnessFetch = globalThis.fetch;
    let slowA = false;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (slowA && String(input).startsWith('/api/quotation-flow/quotations/qa')) await wait(600);
      return harnessFetch(input, init);
    }) as typeof fetch;
    let pick: (id: string) => void = () => undefined;
    const Host: React.FC = () => {
      const [selected, setSelected] = useState<string | null>('qa');
      pick = setSelected;
      return <DepartmentQuotationBox department="procurement" selectedId={selected} onSelect={setSelected} />;
    };
    const page = await mount(<Host />, '/internal/procurement');
    await page.waitFor(() => page.text().includes('QUO26-000A'), 'quotation A');
    slowA = true;
    await act(async () => {
      liveStream.emit({ type: 'change', change: { kind: 'status', topics: ['quotations', 'quotation:qa'] } });
      await wait(450); // the debounce ran: A's detail is on its way (slowly)
    });
    await act(async () => pick('qb')); // B opens and loads at once
    await page.waitFor(() => page.text().includes('QUO26-000B'), 'quotation B');
    await act(async () => wait(700)); // then A's late reply arrives
    await page.waitFor(() => page.text().includes('QUO26-000B'), 'quotation B');
    assert.ok(!page.text().includes('QUO26-000A'), 'the late reply for A did not replace B');
    await page.unmount();
  });
});

describe('Department box: picking another quotation clears the previous one while it loads', { skip }, () => {
  it("never shows the previous quotation's panel for the new selection", async () => {
    const procurement: TestUser = { id: 'p1', fullName: 'Pat Procurement', roles: ['PROCUREMENT_MANAGER'], permissions: { procurement: true } };
    const dom = installDom(procurement, (call) => {
      const p = path(call);
      if (p === '/api/quotation-flow/departments/procurement/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
      if (p === '/api/quotation-flow/quotations/qa') return { body: detailOf('qa', 'QUO26-000A') };
      if (p === '/api/quotation-flow/quotations/qb') return { body: detailOf('qb', 'QUO26-000B') };
      if (p.startsWith('/api/quotation-flow/')) return { body: {} };
      return undefined;
    });
    restore = dom.restore;
    const harnessFetch = globalThis.fetch;
    globalThis.fetch = (async (input: string, init?: RequestInit) => {
      if (String(input).startsWith('/api/quotation-flow/quotations/qb')) await wait(400);
      return harnessFetch(input, init);
    }) as typeof fetch;
    let pick: (id: string) => void = () => undefined;
    const Host: React.FC = () => {
      const [selected, setSelected] = useState<string | null>('qa');
      pick = setSelected;
      return <DepartmentQuotationBox department="procurement" selectedId={selected} onSelect={setSelected} />;
    };
    const page = await mount(<Host />, '/internal/procurement');
    try {
      await page.waitFor(() => page.text().includes('QUO26-000A'), 'quotation A');
      await act(async () => {
        pick('qb');
        await wait(50); // B is still loading
      });
      assert.ok(!page.text().includes('QUO26-000A'), "A's panel (and its buttons) is gone");
      assert.ok(page.text().includes('Loading'), 'B shows as loading');
      await page.waitFor(() => page.text().includes('QUO26-000B'), 'quotation B');
    } finally {
      await page.unmount();
    }
  });
});

describe('Inquiry page: live refresh waits under its dialogs (finding 9)', { skip }, () => {
  it('the line attachments overlay is a modal dialog, so a refresh waits while it is open', async () => {
    const { InquiryLineAttachmentsCell } = await import('../../components/inquiry-quotation/InquiryLineAttachmentsCell');
    const { isUserEditing } = await import('./liveRefresh');
    const dom = installDom(sales, (call) => (call.url.includes('/attachments') ? { body: { attachments: [] } } : undefined));
    restore = dom.restore;
    const line = { id: 'l1', lineNumber: 1, materialNumber: null, attachments: [] } as unknown as Parameters<typeof InquiryLineAttachmentsCell>[0]['line'];
    const page = await mount(<InquiryLineAttachmentsCell inquiryId="i1" line={line} jwtToken="tok" canEdit onChanged={() => undefined} />, '/internal/quotations');
    assert.equal(isUserEditing(), false);
    const trigger = page.all('button')[0];
    await page.click(trigger);
    assert.ok(page.host.querySelector('[role="dialog"][aria-modal="true"]'), 'the overlay is a modal dialog');
    assert.equal(isUserEditing(), true, 'a live refresh is held while it is open');
    await page.unmount();
  });

  it('the submit and missing-information modals hold the refresh too', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync(new URL('../../components/inquiry-quotation/CommercialInquiryDetail.tsx', import.meta.url), 'utf8');
    const live = source.slice(source.indexOf('useLiveRefresh([liveTopics.quotation(inquiryId)]'), source.indexOf('});', source.indexOf('useLiveRefresh([liveTopics.quotation(inquiryId)]')));
    assert.match(live, /showMissingModal/);
    assert.match(live, /showSubmitModal/);
  });
});
