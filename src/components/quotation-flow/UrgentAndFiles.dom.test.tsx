/**
 * R13-5 on the screen: the Urgent panel (Sales asks, the Sales Manager approves or rejects, everyone else reads),
 * the manager's list of waiting requests, the combined Technical Offer PDF, the files of the quotation with their
 * visibility, and the Admin region-coverage warning. jsdom with a mocked fetch: the buttons are pressed and the
 * requests they send are checked.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import React from 'react';
import { installDom, mount, skip, type FetchCall } from '../cable-build/jsdomHarness';
import { UrgentPanel } from './UrgentPanel';
import { UrgentRequestsPanel } from './UrgentRequestsPanel';
import { CombinedOfferPanel } from './CombinedOfferPanel';
import { QuotationFilesPanel } from './QuotationFilesPanel';
import { RegionCoverageBanner } from '../internal/RegionCoverageBanner';

const AT = '2026-12-22T09:00:00.000Z';

const row = (over: Record<string, unknown> = {}) => ({
  id: 'u1',
  inquiryId: 'q1',
  inquiryNumber: 'INQ-100',
  versionNo: 1,
  customerName: 'Acme',
  region: 'LOCAL',
  regionLabel: 'Local',
  requestedByName: 'Sam Sales',
  reason: 'The tender closes on Thursday',
  status: 'PENDING',
  createdAt: AT,
  decidedByName: null,
  decidedAt: null,
  decisionBasis: null,
  rejectionReason: null,
  note: null,
  ...over,
});

let urgent: Record<string, unknown> = {};
let waiting: unknown[] = [];
let combined: unknown = null;
let preview: unknown = null;
let coverage: Record<string, unknown> = { gaps: [], warning: null };
let calls: FetchCall[] = [];
let failNext: { status: number; body: unknown } | null = null;

function route(call: FetchCall) {
  if (failNext && call.method !== 'GET') {
    const f = failNext;
    failNext = null;
    return f;
  }
  if (call.method === 'GET' && /\/quotations\/[^/]+\/urgent$/.test(call.url)) return { body: urgent };
  if (call.method === 'POST' && /\/quotations\/[^/]+\/urgent$/.test(call.url)) return { body: { request: row(), canRequest: false, cannotRequestReason: null, canDecide: false } };
  if (call.method === 'POST' && /\/urgent\/[^/]+\/decision$/.test(call.url)) {
    const approve = (call.body as { approve: boolean }).approve;
    return { body: { request: row({ status: approve ? 'APPROVED' : 'REJECTED', decidedByName: 'Mona Manager', decisionBasis: 'REGION_MANAGER' }), canRequest: false, cannotRequestReason: null, canDecide: false } };
  }
  if (call.method === 'GET' && /\/urgent-requests$/.test(call.url)) return { body: { requests: waiting, total: waiting.length } };
  if (call.method === 'GET' && /\/region-coverage$/.test(call.url)) return { body: coverage };
  if (call.method === 'GET' && /\/technical-offer\/combined$/.test(call.url)) return { body: { combined } };
  if (call.method === 'POST' && /\/technical-offer\/combined\/preview$/.test(call.url)) {
    if (preview) return { body: preview };
    return { body: { pageCount: 4, ranges: [{ lineId: 'l1', lineNumber: 1, from: 1, to: 2 }, { lineId: 'l2', lineNumber: 2, from: 3, to: 4 }] } };
  }
  if (call.method === 'POST' && /\/technical-offer\/combined$/.test(call.url)) return { body: { inquiryId: 'q1', lines: [] } };
  if (call.method === 'POST' && /\/quotations\/[^/]+\/files$/.test(call.url)) return { status: 201, body: { file: { id: 'f9', fileName: 'x' } } };
  if (call.method === 'DELETE' && /\/quotations\/[^/]+\/files\/[^/]+$/.test(call.url)) return { body: { deleted: true } };
  return undefined;
}

const sent = (pattern: RegExp, method = 'POST') => calls.filter((c) => c.method === method && pattern.test(c.url));
const state = (over: Record<string, unknown>) => ({ request: null, canRequest: false, cannotRequestReason: null, canDecide: false, ...over });

describe('R13-5 Urgent panel on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  it('Sales owner: Request Urgent needs a reason, then sends it and shows Waiting for approval', async () => {
    urgent = state({ canRequest: true });
    let changed = 0;
    const page = await mount(<UrgentPanel token="tok" inquiryId="q1" onChanged={() => (changed += 1)} />);
    assert.equal(page.byTestId('urgent-status').textContent, 'Not requested');
    await page.click(page.byTestId('urgent-request-open'));
    assert.equal((page.byTestId('urgent-send') as HTMLButtonElement).disabled, true, 'a reason is required');
    await page.type(page.byTestId('urgent-reason'), 'The tender closes on Thursday');
    assert.equal((page.byTestId('urgent-send') as HTMLButtonElement).disabled, false);
    calls.length = 0;
    await page.click(page.byTestId('urgent-send'));
    assert.deepEqual(sent(/\/urgent$/)[0].body, { reason: 'The tender closes on Thursday' });
    assert.equal(changed, 1, 'the page is told to reload');
    assert.equal(page.byTestId('urgent-status').textContent, 'Waiting for approval');
    assert.ok(page.byTestId('urgent-summary').textContent?.includes('The tender closes on Thursday'));
    assert.equal(page.all('[data-testid="urgent-approve"]').length, 0, 'the requester has no Approve');
    await page.unmount();
  });

  it('negative: a rep who cannot ask sees why and no button; a quotation with nothing to say shows no panel', async () => {
    urgent = state({ canRequest: false, cannotRequestReason: 'Urgent applies to the Sales quotation path only.' });
    const page = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    // With no request and no right to ask the panel stays out of the way.
    assert.equal(page.all('[data-testid="urgent-panel"]').length, 0);
    assert.equal(page.all('[data-testid="urgent-request-open"]').length, 0);
    await page.unmount();
  });

  it('the Sales Manager of the region: Approve sends the decision; Reject needs a reason', async () => {
    urgent = state({ request: row(), canDecide: true });
    const page = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    assert.equal(page.byTestId('urgent-status').textContent, 'Waiting for approval');
    assert.equal(page.all('[data-testid="urgent-request-open"]').length, 0, 'no second request');
    await page.click(page.byTestId('urgent-reject'));
    assert.equal((page.byTestId('urgent-send') as HTMLButtonElement).disabled, true, 'a reason is required to reject');
    await page.type(page.byTestId('urgent-reason'), 'Plant is full this week');
    calls.length = 0;
    await page.click(page.byTestId('urgent-send'));
    assert.deepEqual(sent(/\/urgent\/u1\/decision$/)[0].body, { approve: false, reason: 'Plant is full this week' });
    assert.equal(page.byTestId('urgent-status').textContent, 'Rejected');
    await page.unmount();

    urgent = state({ request: row(), canDecide: true });
    const again = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    calls.length = 0;
    await again.click(again.byTestId('urgent-approve'));
    assert.deepEqual(sent(/\/urgent\/u1\/decision$/)[0].body, { approve: true });
    assert.equal(again.byTestId('urgent-status').textContent, 'Approved');
    assert.ok(again.byTestId('urgent-note').textContent?.includes('Approved by Mona Manager.'));
    await again.unmount();
  });

  it('negative: anyone else sees the state and the words, and no Approve, Reject or Request button', async () => {
    urgent = state({ request: row({ status: 'PENDING', note: 'No Sales Manager for this region' }), canDecide: false });
    const page = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    assert.ok(page.byTestId('urgent-note').textContent?.includes('No Sales Manager for this region'));
    for (const id of ['urgent-approve', 'urgent-reject', 'urgent-request-open']) assert.equal(page.all(`[data-testid="${id}"]`).length, 0, id);
    await page.unmount();
    urgent = state({ request: row({ status: 'APPROVED', decidedByName: 'Ada Admin', decisionBasis: 'ADMIN_REGION_WITHOUT_MANAGER' }) });
    const approved = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    assert.ok(approved.byTestId('urgent-note').textContent?.includes('as administrator (the region has no Sales Manager)'));
    await approved.unmount();
  });

  it('a refusal from the server is shown and nothing changes on the screen', async () => {
    urgent = state({ canRequest: true });
    const page = await mount(<UrgentPanel token="tok" inquiryId="q1" />);
    await page.click(page.byTestId('urgent-request-open'));
    await page.type(page.byTestId('urgent-reason'), 'rush');
    failNext = { status: 403, body: { error: 'This quotation already has an Urgent request.' } };
    await page.click(page.byTestId('urgent-send'));
    assert.ok(page.byTestId('urgent-error').textContent?.includes('already has an Urgent request'));
    assert.equal(page.byTestId('urgent-status').textContent, 'Not requested');
    await page.unmount();
  });
});

describe('R13-5 the manager list of Urgent requests', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  it('shows what waits; Approve sends the decision and tells the page; Reject needs a reason; the number opens the quotation', async () => {
    waiting = [row(), row({ id: 'u2', inquiryId: 'q2', inquiryNumber: 'INQ-200', customerName: 'Beta', region: null, regionLabel: null, note: 'The quotation has no region yet' })];
    let opened = '';
    let changed = 0;
    const page = await mount(<UrgentRequestsPanel token="tok" onOpenQuotation={(id) => (opened = id)} onChanged={() => (changed += 1)} />);
    assert.equal(page.all('[data-testid="urgent-request-row"]').length, 2);
    assert.ok(page.text().includes('(2)'));
    assert.ok(page.text().includes('The quotation has no region yet'));
    await page.click(page.all('[data-testid="urgent-request-open-quotation"]')[1]);
    assert.equal(opened, 'q2');
    await page.click(page.all('[data-testid="urgent-request-reject"]')[0]);
    assert.equal((page.byTestId('urgent-request-reject-confirm') as HTMLButtonElement).disabled, true, 'a reason is required');
    await page.type(page.byTestId('urgent-request-reject-reason'), 'Plant is full');
    calls.length = 0;
    waiting = [row({ id: 'u2', inquiryId: 'q2', inquiryNumber: 'INQ-200' })];
    await page.click(page.byTestId('urgent-request-reject-confirm'));
    assert.deepEqual(sent(/\/quotations\/q1\/urgent\/u1\/decision$/)[0].body, { approve: false, reason: 'Plant is full' });
    assert.equal(changed, 1);
    assert.equal(page.all('[data-testid="urgent-request-row"]').length, 1, 'the decided request leaves the list');
    calls.length = 0;
    waiting = [];
    await page.click(page.byTestId('urgent-request-approve'));
    assert.deepEqual(sent(/\/quotations\/q2\/urgent\/u2\/decision$/)[0].body, { approve: true });
    assert.equal(changed, 2);
    assert.equal(page.all('[data-testid="urgent-requests-panel"]').length, 0, 'an empty list shows nothing');
    await page.unmount();
  });

  it('negative: nothing waiting shows no panel at all', async () => {
    waiting = [];
    const page = await mount(<UrgentRequestsPanel token="tok" onOpenQuotation={() => undefined} />);
    assert.equal(page.all('[data-testid="urgent-requests-panel"]').length, 0);
    await page.unmount();
  });
});

describe('R13-5 combined technical offer on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());
  const lines = [{ id: 'l1', lineNumber: 1 }, { id: 'l2', lineNumber: 2 }];

  it('choose a PDF: the proposed pages are shown, can be edited, and Save sends them', async () => {
    combined = null;
    let saved = 0;
    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite onSaved={() => (saved += 1)} />);
    assert.equal(page.all('[data-testid="combined-offer-plan"]').length, 0);
    await page.upload(page.byTestId('combined-offer-file'), [{ name: 'all.pdf', content: '%PDF-1.4 test' }]);
    assert.ok(page.byTestId('combined-offer-plan').textContent?.includes('The PDF has 4 pages'));
    const rows = page.all('[data-testid="combined-offer-range"]');
    assert.equal(rows.length, 2);
    const from2 = rows[1].querySelector('input[aria-label="Line 2 from page"]') as HTMLInputElement;
    assert.equal(from2.value, '3');
    await page.type(from2, '4');
    const to1 = rows[0].querySelector('input[aria-label="Line 1 to page"]') as HTMLInputElement;
    await page.type(to1, '3');
    calls.length = 0;
    await page.click(page.byTestId('combined-offer-save'));
    const body = sent(/\/technical-offer\/combined$/)[0].body as { fileName: string; lines: unknown; contentBase64: string };
    assert.equal(body.fileName, 'all.pdf');
    assert.deepEqual(body.lines, [{ lineId: 'l1', from: 1, to: 3 }, { lineId: 'l2', from: 4, to: 4 }]);
    assert.ok(body.contentBase64.length > 0);
    assert.equal(saved, 1);
    assert.equal(page.all('[data-testid="combined-offer-plan"]').length, 0, 'the form resets after saving');
    await page.unmount();
  });

  it('pages read by number: the cable is named, one without pages stays empty and is not sent, a page of another cable is said', async () => {
    combined = null;
    preview = { pageCount: 3, basis: 'TEXT', ranges: [{ lineId: 'l2', lineNumber: 2, materialNumber: '10000002', from: 1, to: 2 }], unplaced: [{ lineId: 'l1', lineNumber: 1, materialNumber: '10000001', why: 'No page names 10000001.' }], otherPages: [{ page: 3, number: '99999999' }], continued: [2] };
    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite />);
    await page.upload(page.byTestId('combined-offer-file'), [{ name: 'all.pdf', content: '%PDF-1.4 test' }]);
    const plan = page.byTestId('combined-offer-plan').textContent ?? '';
    for (const said of [/found by the number/, /10000002/, /No page names 10000001/, /page 3 \(99999999, not on this quotation\)/, /taken with the page before: page 2/]) assert.match(plan, said);
    assert.equal(page.all('[data-testid="combined-offer-unchecked"]').length, 0);
    calls.length = 0;
    await page.click(page.byTestId('combined-offer-save'));
    assert.deepEqual((sent(/\/technical-offer\/combined$/)[0].body as { lines: unknown }).lines, [{ lineId: 'l2', from: 1, to: 2 }]);
    await page.unmount();
  });

  it('no number in the PDF: the pages by order carry a warning', async () => {
    preview = { pageCount: 4, basis: 'ORDER', unplaced: [], otherPages: [], continued: [], ranges: [{ lineId: 'l1', lineNumber: 1, from: 1, to: 2 }, { lineId: 'l2', lineNumber: 2, from: 3, to: 4 }] };
    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite />);
    await page.upload(page.byTestId('combined-offer-file'), [{ name: 'scan.pdf', content: '%PDF-1.4 test' }]);
    assert.match(page.byTestId('combined-offer-unchecked').textContent ?? '', /these pages are a guess/);
    preview = null;
    await page.unmount();
  });

  it('an existing combined file is summarised with its pages per cable and can be downloaded; a reader without write rights sees no upload', async () => {
    combined = { fileName: 'all.pdf', byteSize: 10, uploadedBy: 'Eng', createdAt: AT, lines: [{ lineNumber: 1, pageFrom: 1, pageTo: 2 }, { lineNumber: 2, pageFrom: 3, pageTo: 4 }], attachmentId: 'a1', lineId: 'l1' };
    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite={false} />);
    assert.ok(page.byTestId('combined-offer-summary').textContent?.includes('line 1 (pages 1-2), line 2 (pages 3-4)'));
    assert.ok(page.byTestId('combined-offer-download'));
    assert.equal(page.all('[data-testid="combined-offer-file"]').length, 0, 'no upload without the right to write');
    await page.unmount();
  });

  it('negative: nothing to show and no right to write shows no panel; a PDF over 25 MB is refused before it is sent', async () => {
    combined = null;
    const none = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite={false} />);
    assert.equal(none.all('[data-testid="combined-offer-panel"]').length, 0);
    await none.unmount();

    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite />);
    const input = page.byTestId('combined-offer-file');
    const big = new File(['%PDF-1.4'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
    Object.defineProperty(input, 'files', { value: [big], configurable: true });
    calls.length = 0;
    const { act } = await import('react');
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.settle();
    assert.ok(page.byTestId('combined-offer-error').textContent?.includes('larger than 25 MB'));
    assert.equal(sent(/preview$/).length, 0, 'nothing was sent');
    await page.unmount();
  });

  it('negative: a file the server cannot read as a PDF shows the server message and no plan', async () => {
    combined = null;
    const page = await mount(<CombinedOfferPanel token="tok" inquiryId="q1" lines={lines} canWrite />);
    failNext = { status: 422, body: { error: 'Only a PDF can be used as the combined technical offer.' } };
    await page.upload(page.byTestId('combined-offer-file'), [{ name: 'fake.pdf', content: 'not a pdf' }]);
    assert.ok(page.byTestId('combined-offer-error').textContent?.includes('Only a PDF'));
    assert.equal(page.all('[data-testid="combined-offer-plan"]').length, 0);
    await page.unmount();
  });
});

describe('R13-5 files on the quotation on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());
  const file = (over: Record<string, unknown>) => ({ id: 'f1', fileName: 'drawing.pdf', mimeType: 'application/pdf', byteSize: 10, createdAt: AT, uploadedBy: 'Eng', visibility: 'SALES_AND_CUSTOMER', uploadedByDepartment: 'TECHNICAL_OFFICE', ...over });

  it('the owning department chooses who sees the file (default Internal), uploads, and removes', async () => {
    let changed = 0;
    const page = await mount(<QuotationFilesPanel token="tok" inquiryId="q1" canWrite files={[file({}), file({ id: 'f2', fileName: 'note.txt', visibility: 'INTERNAL' })]} onChanged={() => (changed += 1)} />);
    const select = page.byTestId('quotation-file-visibility') as HTMLSelectElement;
    assert.equal(select.value, 'INTERNAL', 'the safe default');
    assert.equal(page.all('[data-testid="quotation-file-row"]').length, 2);
    assert.ok(page.text().includes('Technical Office · Sales and customer'));
    assert.ok(page.text().includes('Technical Office · Internal (technical path only)'));
    select.value = 'SALES_AND_CUSTOMER';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    calls.length = 0;
    await page.upload(page.byTestId('quotation-file-input'), [{ name: 'spec.txt', content: 'hello' }]);
    const posted = sent(/\/quotations\/q1\/files$/)[0].body as { fileName: string; visibility: string };
    assert.equal(posted.fileName, 'spec.txt');
    assert.equal(posted.visibility, 'SALES_AND_CUSTOMER');
    assert.equal(changed, 1);
    calls.length = 0;
    await page.click(page.all('[data-testid="quotation-file-remove"]')[1]);
    assert.equal(sent(/\/quotations\/q1\/files\/f2$/, 'DELETE').length, 1);
    assert.equal(changed, 2);
    await page.unmount();
  });

  it('negative: a reader without write rights sees the files but no upload, visibility picker or Remove; Sales files are not listed here', async () => {
    const page = await mount(<QuotationFilesPanel token="tok" inquiryId="q1" canWrite={false} files={[file({}), file({ id: 'f3', fileName: 'po.pdf', uploadedByDepartment: 'SALES' })]} onChanged={() => undefined} />);
    assert.equal(page.all('[data-testid="quotation-file-row"]').length, 1);
    for (const id of ['quotation-file-input', 'quotation-file-visibility', 'quotation-file-remove']) assert.equal(page.all(`[data-testid="${id}"]`).length, 0, id);
    assert.ok(page.byTestId('quotation-file-download'));
    await page.unmount();
    const empty = await mount(<QuotationFilesPanel token="tok" inquiryId="q1" canWrite={false} files={[]} onChanged={() => undefined} />);
    assert.equal(empty.all('[data-testid="quotation-files-panel"]').length, 0, 'nothing to show, no right to add: no panel');
    await empty.unmount();
  });

  it('a refusal from the server is shown under the files', async () => {
    const page = await mount(<QuotationFilesPanel token="tok" inquiryId="q1" canWrite files={[]} onChanged={() => undefined} />);
    failNext = { status: 409, body: { error: 'This quotation is not with you.' } };
    await page.upload(page.byTestId('quotation-file-input'), [{ name: 'a.txt', content: 'a' }]);
    assert.ok(page.byTestId('quotation-file-error').textContent?.includes('not with you'));
    await page.unmount();
  });
});

describe('R13-5 region coverage warning on the screen', { skip }, () => {
  let restore: () => void = () => undefined;
  before(() => {
    const dom = installDom(route);
    calls = dom.calls;
    restore = dom.restore;
  });
  after(() => restore());

  it('Admin sees the warning when a region has no active Sales Manager; nothing when every region is covered', async () => {
    coverage = { gaps: [{ region: 'EXPORT_AFRICA', label: 'Export Africa' }], warning: 'No active Sales Manager for Export Africa. Urgent requests there wait for an administrator.' };
    const warned = await mount(<RegionCoverageBanner token="tok" />);
    assert.ok(warned.byTestId('region-coverage-warning').textContent?.includes('No active Sales Manager for Export Africa'));
    await warned.unmount();
    coverage = { gaps: [], warning: null };
    const quiet = await mount(<RegionCoverageBanner token="tok" />);
    assert.equal(quiet.all('[data-testid="region-coverage-warning"]').length, 0);
    await quiet.unmount();
  });

  it('negative: a reader the server refuses sees nothing, not an error', async () => {
    const page = await mount(<RegionCoverageBanner token="tok" />);
    await page.unmount();
    const dom = installDom((call) => (/region-coverage/.test(call.url) ? { status: 403, body: { error: 'Administrator only.' } } : undefined));
    try {
      const refused = await mount(<RegionCoverageBanner token="tok" />);
      assert.equal(refused.all('[data-testid="region-coverage-warning"]').length, 0);
      await refused.unmount();
    } finally {
      dom.restore();
    }
  });
});
