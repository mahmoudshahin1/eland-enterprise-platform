/**
 * P1, pressed in a real DOM (jsdom) with a mocked server: Copy to new version on the one Sales quotation page.
 * The new version opens as a new page (the page is keyed by the quotation), and the notice that confirms the copy
 * shows on it, in the page's notice line (role="status"), with the version number the server gave the copy.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { SalesQuotations } from '../internal/SalesQuotations';

const salesRep: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: { salesQuotations: true } };
const pathOf = (url: string) => url.split('?')[0];
const NUMBER = 'QUO26-00007';

/** A version; every one but the copy was sent to the Technical Office (so the newest is no working draft). */
function inquiry(id: string, versionNo: number, isCurrent: boolean, sent = id !== 'q-new') {
  return {
    id,
    inquiryNumber: NUMBER,
    inquiryGroupKey: NUMBER,
    versionNo,
    isCurrent,
    status: 'DRAFT',
    customerName: 'Acme Cables',
    customerReference: 'PO-7781',
    currency: 'USD',
    lines: [],
    quotations: [],
    commercialMetadata: {
      inquiryProcessSource: 'CREATED_BY_SALES',
      workflowChannel: 'V2_CONFIGURATION',
      quotationFlowLock: { inquiryId: id, stage: 'SALES', toStatus: sent ? 'RELEASED' : 'NOT_SENT', holderUserId: null, sentOnce: sent },
    },
  };
}

function flowDetail(id: string, versionNo: number, isCurrent: boolean, newest: { id: string; versionNo: number }) {
  const sent = id !== 'q-new';
  return {
    inquiryId: id,
    recordNoun: 'Quotation',
    inquiryNumber: NUMBER,
    versionNo,
    isCurrent,
    canCopyToNewVersion: !isCurrent,
    copyBlockedReason: null,
    customerName: 'Acme Cables',
    projectName: 'Substation 4',
    marketRegion: 'LOCAL',
    marketRegionLabel: 'Local',
    priority: 'NORMAL',
    stage: 'SALES',
    stageLabel: 'Sales',
    toStatus: sent ? 'RELEASED' : 'NOT_SENT',
    toStatusLabel: sent ? 'Released' : 'Not sent',
    whereNow: 'With Sales',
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
    sentToTechnicalOfficeAt: sent ? '2026-12-01T10:00:00Z' : null,
    onTechnicalOfficePath: true,
    versions: [
      { id: 'q1', versionNo: 1, isCurrent: false, stage: 'CLOSED', toStatus: 'RELEASED', createdAt: '2026-12-01T09:00:00Z' },
      { id: newest.id, versionNo: newest.versionNo, isCurrent: true, stage: 'SALES', toStatus: 'NOT_SENT', createdAt: '2026-12-12T09:00:00Z' },
    ],
    events: [],
  };
}

/**
 * A family: V1 (q1, an older version, opened by the test) and the newest version. Copy to new version on V1 makes
 * the version `copyNo` (q-new), which the server then serves as the newest.
 */
function server(copyNo: number) {
  let copied = false;
  const newestBefore = { id: 'q2', versionNo: copyNo - 1 };
  const newest = () => (copied ? { id: 'q-new', versionNo: copyNo } : newestBefore);
  const rows = () => [
    inquiry('q1', 1, false),
    inquiry(newestBefore.id, newestBefore.versionNo, !copied),
    ...(copied ? [inquiry('q-new', copyNo, true)] : []),
  ];
  const byId = (id: string) => rows().find((r) => r.id === id);
  return (call: FetchCall) => {
    const p = pathOf(call.url);
    const m = p.match(/^\/api\/inquiries\/([^/]+)(\/[a-z-]+)?$/);
    if (m && call.method === 'POST' && m[2] === '/new-version' && m[1] === 'q1') {
      copied = true;
      return { status: 201, body: { inquiry: byId('q-new') } };
    }
    if (m && call.method === 'GET' && !m[2] && byId(m[1])) return { body: { inquiry: byId(m[1]) } };
    if (m && call.method === 'GET' && m[2] === '/versions') return { body: { versions: rows() } };
    const f = p.match(/^\/api\/quotation-flow\/quotations\/([^/]+)(\/files)?$/);
    if (f && byId(f[1])) {
      if (f[2]) return { body: { files: [] } };
      const row = byId(f[1])!;
      return { body: flowDetail(row.id, row.versionNo, row.isCurrent, newest()) };
    }
    const v = p.match(/^\/api\/v2\/inquiries\/([^/]+)\/quotation$/);
    if (v && call.method === 'GET') return { body: { quotation: null, pricingApproval: null } };
    return undefined;
  };
}

type Ui = Awaited<ReturnType<typeof mount>>;
/** The number and version line under the customer's name. */
const headerTitle = (ui: Ui) =>
  [...ui.host.querySelectorAll('[data-testid="sales-quotation-header"] span')].map((e) => e.textContent?.trim() ?? '').find((t) => /^Quotation \S+ · V\d+$/.test(t)) ?? '';
const statusLines = () => [...document.querySelectorAll('[role="status"]')].map((e) => e.textContent?.trim() ?? '');
const copyStep = (ui: Ui) => {
  const b = ui.host.querySelector<HTMLButtonElement>('[data-testid="sales-next-step"]');
  return b && b.textContent?.trim() === 'Copy to new version' && !b.disabled ? b : null;
};

/** Opens V1, presses the header's Copy to new version and confirms the dialog. */
async function copyV1(ui: Ui, calls: FetchCall[]) {
  await ui.waitFor(() => headerTitle(ui) === `Quotation ${NUMBER} · V1`, 'the V1 page');
  assert.equal(ui.host.querySelector('[data-testid="sales-quotation-header"] h1')?.textContent?.trim(), 'Acme Cables', 'headed by the customer');
  await ui.waitFor(() => Boolean(copyStep(ui)), `Copy to new version (${ui.host.querySelector('[data-testid="sales-quotation-header"]')?.textContent})`);
  await ui.click(copyStep(ui)!);
  await ui.waitFor(() => Boolean(document.querySelector('[data-testid="copy-version-dialog"]')), 'the copy dialog');
  const dialog = document.querySelector<HTMLElement>('[data-testid="copy-version-dialog"]')!;
  await ui.click(ui.button('Copy to new version', dialog));
  await ui.waitFor(() => calls.some((c) => c.method === 'POST' && pathOf(c.url) === '/api/inquiries/q1/new-version'), 'the copy');
}

describe('Sales quotation page: Copy to new version confirms the copy on the new version', { skip }, () => {
  let restore: (() => void) | null = null;
  afterEach(() => {
    restore?.();
    restore = null;
  });

  for (const copyNo of [3, 5]) {
    it(`the copy opens V${copyNo} and its page says "V${copyNo} created. It is with you as a draft."`, async () => {
      const dom = installDom(salesRep, server(copyNo));
      restore = dom.restore;
      const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
      await copyV1(ui, dom.calls);
      // The new version's own page, in the address.
      await ui.waitFor(() => headerTitle(ui) === `Quotation ${NUMBER} · V${copyNo}`, `the V${copyNo} page`);
      assert.match(ui.where.search, /^\?inquiry=q-new/);
      const expected = `V${copyNo} created. It is with you as a draft.`;
      await ui.waitFor(() => statusLines().includes(expected), `the notice; status lines: ${statusLines().join(' | ')}`);
      // The number is the server's: no other version number is announced.
      assert.equal(statusLines().filter((t) => /created\. It is with you as a draft/.test(t)).length, 1);
      // It stays while the version is open: a change of section keeps it.
      await ui.click(ui.button('Files & cables'));
      assert.ok(statusLines().includes(expected), 'still shown after a change of section');
      await ui.unmount();
    });
  }

  it('the notice goes with another version and does not come back when the new version is opened again', async () => {
    const dom = installDom(salesRep, server(3));
    restore = dom.restore;
    const ui = await mount(<SalesQuotations />, '/internal/quotations?inquiry=q1');
    await copyV1(ui, dom.calls);
    await ui.waitFor(() => statusLines().includes('V3 created. It is with you as a draft.'), 'the notice');
    // Versions (Replies & progress): open V1 again.
    await ui.click(ui.button('Replies & progress'));
    await ui.waitFor(() => Boolean(ui.host.querySelector('[data-testid="sales-technical-section"] button')), 'the versions');
    const openV1 = [...ui.host.querySelectorAll<HTMLButtonElement>('[data-testid="sales-technical-section"] tr')]
      .find((tr) => /^V1/.test(tr.textContent?.trim() ?? ''))
      ?.querySelector<HTMLButtonElement>('button');
    assert.ok(openV1, 'Open on V1');
    await ui.click(openV1);
    await ui.waitFor(() => headerTitle(ui) === `Quotation ${NUMBER} · V1`, 'the V1 page');
    assert.ok(!statusLines().some((t) => /created\. It is with you as a draft/.test(t)), statusLines().join(' | '));
    // The older-version banner opens V3 again: no copy notice this time.
    await ui.waitFor(() => /Open V3/.test(ui.text()), 'the banner');
    await ui.click(ui.button('Open V3'));
    await ui.waitFor(() => headerTitle(ui) === `Quotation ${NUMBER} · V3`, 'the V3 page again');
    await new Promise((r) => setTimeout(r, 50));
    assert.ok(!statusLines().some((t) => /created\. It is with you as a draft/.test(t)), statusLines().join(' | '));
    await ui.unmount();
  });
});
