/**
 * Costing box: the cost preview sits between the Technical Office's work (technical view) and Costing done. It
 * is worked out when the quotation opens and on Calculate (a GET, nothing else), the panel shows each cable, its cost per km and the
 * quotation total, a line that would stop Costing done says why and what to fix, warnings are apart, Costing done is
 * never off, and nobody without Costing done (Sales) gets a preview. The
 * server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import type { CostPreview, FlowAction } from '../../services/quotationFlowApiService';
import { ALARM_LAGGING_NOT_PRICED, ALARM_PACKING_NOT_PRICED, pricingAlarmLabel } from '../../domain/pricingAlarms';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };
const sales: TestUser = { id: 's1', fullName: 'Sara Sales', roles: ['SALES_REPRESENTATIVE'], permissions: {} };

const counters = {
  totalWorkingDays: 1,
  technicalOfficeWorkingDays: 1,
  technicalOfficeDueDays: 3,
  technicalOfficeTone: 'DONE',
  departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
  holdWorkingDays: 0,
};

const detail = (availableActions: FlowAction[]) => ({
  inquiryId: 'inq-7',
  inquiryNumber: 'QUO26-00007',
  versionNo: 1,
  isCurrent: true,
  customerName: 'Nile Contracting',
  projectName: 'Substation 4',
  marketRegion: 'LOCAL',
  marketRegionLabel: 'Local',
  priority: 'NORMAL',
  stage: 'COSTING',
  stageLabel: 'Costing',
  toStatus: 'RELEASED',
  toStatusLabel: 'Released',
  whereNow: 'Costing',
  holderUserId: null,
  holderName: null,
  salesUserName: 'Sara Sales',
  lastComment: null,
  stageEnteredAt: '2026-12-15T08:00:00.000Z',
  counters,
  availableActions,
  containerStudyShownByDefault: false,
  sentToTechnicalOfficeAt: '2026-12-14T08:00:00.000Z',
  onTechnicalOfficePath: true,
  created: { at: '2026-12-14T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@test.local' },
  technicalSummary: { cables: 2, cablesWithDrums: 2, drums: 3, containers: null, containerTypeCode: null, containerTypeSelected: false },
  versions: [],
  events: [],
});

const parts = { metal: 6100, otherMaterials: 1200.5, scrap: 61, drums: 520, overheads: 788.15, shipping: 0 };

const PREVIEW: CostPreview = {
  inquiryId: 'inq-7',
  inquiryNumber: 'QUO26-00007',
  versionNo: 1,
  computedAt: '2026-12-18T09:30:00.000Z',
  currency: 'USD',
  lines: [
    { lineNumber: 1, materialNumber: 'CU-4X70', description: 'NYY 4x70', metres: 1000, drums: 1, costPerMetre: 8.6697, costPerKm: 8669.65, lineTotal: 8669.65, parts, blocker: null, warnings: [] },
    { lineNumber: 2, materialNumber: 'PVC-3X2.5', description: 'H07RN-F', metres: 1700, drums: 3, costPerMetre: 1.2, costPerKm: 1200, lineTotal: 2040, parts: { ...parts, metal: 0 }, blocker: null, warnings: ['Raw material PVC price is in kg; BOM uses m.'] },
  ],
  total: 10709.65,
  complete: true,
  costingDoneWouldPass: true,
  quotationBlocker: null,
  metals: [{ metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10' }],
  exchangeRates: [{ currency: 'USD', rate: 50, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-01-01' }],
  rates: {
    metals: [
      { metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10', used: true, note: null },
      { metal: 'Aluminium', usdPerTonne: null, source: null, quoteDate: null, used: false, note: null },
    ],
    exchangeRates: [{ currency: 'USD', rate: 50, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-01-01' }],
  },
};

const MISSING: CostPreview = {
  ...PREVIEW,
  lines: [
    PREVIEW.lines[0],
    { lineNumber: 2, materialNumber: 'CD-NOBOM', description: null, metres: 1000, drums: 1, costPerMetre: null, costPerKm: null, lineTotal: null, parts: null, blocker: 'cable CD-NOBOM has no BOM', warnings: [] },
  ],
  total: 8669.65,
  complete: false,
  costingDoneWouldPass: false,
};

type Served = CostPreview | { status: number; error: string };

function routes(user: TestUser, available: FlowAction[], previews: Served[]) {
  let served = 0;
  return installDom(user, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7') return { body: detail(available) };
    if (p === '/api/quotation-flow/quotations/inq-7/technical') return { body: { inquiryId: 'inq-7', lines: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7/files') return { body: { files: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7/cost-preview') {
      const next = previews[Math.min(served, previews.length - 1)];
      served += 1;
      return 'status' in next ? { status: next.status, body: { error: next.error, code: 'FORBIDDEN' } } : { body: next };
    }
    if (p === '/api/quotation-flow/quotations/inq-7/actions') return { body: detail([]) };
    if (p.startsWith('/api/quotation-flow/')) return { body: {} };
    return undefined;
  });
}

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});

const previewCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.split('?')[0].endsWith('/cost-preview'));
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const costingDone = () => Array.from(q('costing-done-bar')!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Costing done')!;

async function openBox(user: TestUser, available: FlowAction[], previews: Served[]) {
  const dom = routes(user, available, previews);
  restore = dom.restore;
  const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
  return { dom, page };
}

describe('Costing box: cost preview before Costing done', { skip }, () => {
  it('opens already calculated, with each cable, cost per km and the total, between the technical view and Costing done', async () => {
    const { dom, page } = await openBox(costing, ['costing_complete'], [PREVIEW]);
    await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table, with no press');
    assert.equal(previewCalls(dom.calls).length, 1, 'worked out once');

    const view = q('costing-technical-view')!;
    const preview = q('cost-preview')!;
    const bar = q('costing-done-bar')!;
    assert.ok(view.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING, 'the preview comes after the technical view');
    assert.ok(preview.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING, 'Costing done comes after the preview');
    const aside = document.querySelector<HTMLElement>('aside[aria-label="Selected quotation"]')!;
    assert.ok(!Array.from(aside.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Costing done'), 'Costing done is only under the preview');
    assert.match(aside.textContent || '', /cost preview below, then press Costing done/);

    assert.ok(page.button(/Calculate/, preview));
    assert.equal(q('cost-preview-label')?.textContent, 'Preview: not saved. Costing done saves and locks it.');
    const one = q('cost-preview-line-1')!.textContent || '';
    assert.match(one, /CU-4X70/);
    assert.match(one, /1,000 m/);
    assert.match(one, /6,100\.00/, 'copper');
    assert.match(one, /8,669\.65.*8,669\.65/, 'cost per km and line total');
    assert.match(q('cost-preview-table')!.querySelector('thead')!.textContent || '', /Cost per km \(USD\).*Line total \(USD\)/);
    assert.match(q('cost-preview-line-2')!.textContent || '', /1,700 m.*3 drums/);
    const total = q('cost-preview-total')!.textContent || '';
    assert.match(total, /Total for the quotation \(USD\)/);
    assert.match(total, /10,709\.65/);
    const rates = q('cost-preview-rates')!.textContent || '';
    assert.match(rates, /Copper9,000\.00 USD per tonneSet on the quotation, quoted 10 Dec 2026/);
    assert.match(rates, /AluminiumNo published priceNo cable in this quotation uses it\./);
    assert.match(rates, /1 USD = 50 LEExchange rate table, from 1 Jan 2026/);
    assert.ok(q('cost-preview-rates')!.compareDocumentPosition(q('cost-preview-table')!) & Node.DOCUMENT_POSITION_FOLLOWING, 'the strip is on top');
    assert.equal(q('cost-preview-missing'), null, 'nothing stops Costing done');
    assert.match(q('cost-preview-warnings')!.textContent || '', /Warnings \(they do not stop Costing done\).*Line 2 \(PVC-3X2\.5\): Raw material PVC price is in kg/);
    assert.equal(costingDone().disabled, false, 'a passing preview leaves Costing done on');
    await page.unmount();
  });

  it('R13-7A: a cable packed in spools or coils shows "the chosen packing has no price" on Costing\'s own screen, as a warning that leaves Costing done on', async () => {
    const packed: CostPreview = { ...PREVIEW, lines: [{ ...PREVIEW.lines[0], warnings: [pricingAlarmLabel(ALARM_PACKING_NOT_PRICED)] }, { ...PREVIEW.lines[1], warnings: [] }] };
    const { page } = await openBox(costing, ['costing_complete'], [packed]);
    await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table');
    const warnings = q('cost-preview-warnings')!.textContent || '';
    assert.match(warnings, /Warnings \(they do not stop Costing done\)/);
    assert.match(warnings, /Line 1 \(CU-4X70\): The chosen packing \(spool or coil\) has no price\./);
    assert.doesNotMatch(warnings, /Line 2/, 'the cable on drums has no such warning');
    assert.equal(q('cost-preview-missing'), null, 'it is not a blocker');
    assert.equal(costingDone().disabled, false, 'Costing done stays on: the packing price is only recorded as an alarm');
    await page.unmount();
  });

  it('R13-7B: a lagged cable shows "Lagging is not priced." and the missing lagged weight and size (each naming its drum) on Costing\'s own screen; Costing done stays on', async () => {
    const lagged: CostPreview = {
      ...PREVIEW,
      lines: [
        { ...PREVIEW.lines[0], warnings: ['Lagging weight missing for drum EWD800', 'Lagging size missing for drum EWD800', pricingAlarmLabel(ALARM_LAGGING_NOT_PRICED)] },
        { ...PREVIEW.lines[1], warnings: [] },
      ],
    };
    const { page } = await openBox(costing, ['costing_complete'], [lagged]);
    await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table');
    const warnings = q('cost-preview-warnings')!.textContent || '';
    assert.match(warnings, /Line 1 \(CU-4X70\): Lagging weight missing for drum EWD800/);
    assert.match(warnings, /Line 1 \(CU-4X70\): Lagging size missing for drum EWD800/);
    assert.match(warnings, /Line 1 \(CU-4X70\): Lagging is not priced\./);
    assert.doesNotMatch(warnings, /Line 2 \([^)]*\): Lagging/, 'the cable that is not lagged has none');
    assert.equal(q('cost-preview-missing'), null, 'a lagging alarm is not a blocker');
    assert.equal(costingDone().disabled, false, 'Costing done stays on: lagging is only recorded as an alarm');
    await page.unmount();
  });

  it('Calculate asks the server again and shows the new numbers; nothing is sent but the read', async () => {
    const { dom, page } = await openBox(costing, ['costing_complete'], [PREVIEW, { ...PREVIEW, total: 11000, computedAt: '2026-12-18T09:45:00.000Z' }]);
    await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table');
    await page.click(q<HTMLButtonElement>('cost-preview-run')!);
    await page.waitFor(() => /11,000\.00/.test(q('cost-preview-total')?.textContent || ''), 'the new total');
    assert.equal(previewCalls(dom.calls).length, 2);
    assert.ok(previewCalls(dom.calls).every((c) => c.method === 'GET'), 'the preview only reads');
    assert.equal(dom.calls.filter((c) => c.method !== 'GET').length, 0, 'no step was sent');
    await page.unmount();
  });

  it('says which line would stop Costing done, why and what to fix, totals the rest; Costing done stays on and its note names what the server will refuse', async () => {
    const { dom, page } = await openBox(costing, ['costing_complete'], [MISSING]);
    await page.waitFor(() => Boolean(q('cost-preview-missing')), 'the problems');
    const missing = q('cost-preview-missing')!.textContent || '';
    assert.match(missing, /Costing done will refuse this quotation until this is fixed/);
    assert.match(missing, /Line 2 \(CD-NOBOM\): cable CD-NOBOM has no BOM/);
    assert.match(missing, /What to fix: Import the BOM of this cable\./);
    assert.equal(q('cost-preview-warnings'), null, 'no warnings mixed in');
    assert.match(q('cost-preview-line-2')!.textContent || '', /Cannot be costed: cable CD-NOBOM has no BOM/);
    const total = q('cost-preview-total')!.textContent || '';
    assert.match(total, /Total of the lines that can be costed \(1 of 2\)/);
    assert.match(total, /8,669\.65/);

    // The button is never turned off (O34); the words beside it agree with the server, which refuses a cable with no BOM.
    assert.equal(costingDone().disabled, false, 'Costing done stays on: the server decides when it is pressed');
    assert.match(q('costing-done-note')!.textContent || '', /^Costing done will be refused until this is fixed\. Line 2 \(CD-NOBOM\): cable CD-NOBOM has no BOM\.$/);
    await page.click(costingDone());
    assert.ok(q('flow-action-confirm'), 'pressing it opens the Costing done dialog');
    assert.equal(dom.calls.filter((c) => c.method !== 'GET').length, 0, 'and nothing is sent until the dialog is confirmed');
    await page.unmount();
  });

  it('a cable with no BOM: not costed and said so, a warning, and Costing done is not refused', async () => {
    const note = 'cable CD-NOBOM has no BOM. The offer cannot be issued with it.';
    const line = { ...MISSING.lines[1], blocker: null, notCosted: note, warnings: ['The cable has no BOM.'] };
    const { page } = await openBox(costing, ['costing_complete'], [{ ...MISSING, lines: [MISSING.lines[0], line], costingDoneWouldPass: true }]);
    await page.waitFor(() => Boolean(q('cost-preview-line-2')), 'the line');
    assert.match(q('cost-preview-line-2')!.textContent || '', /Not costed: cable CD-NOBOM has no BOM/);
    assert.equal(q('cost-preview-missing'), null);
    assert.match(q('cost-preview-warnings')!.textContent || '', /Line 2 \(CD-NOBOM\): The cable has no BOM\./);
    assert.match(q('costing-done-note')!.textContent || '', /^Line 2 \(CD-NOBOM\) has no BOM and no cost\. It does not stop Costing done/);
    await page.unmount();
  });

  it('Costing done after a passing preview opens its dialog and sends the step', async () => {
    const { dom, page } = await openBox(costing, ['costing_complete'], [PREVIEW]);
    await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table');
    await page.click(costingDone());
    await page.waitFor(() => Boolean(q('flow-action-confirm')), 'the Costing done dialog');
    await page.click(q<HTMLButtonElement>('flow-action-confirm')!);
    await page.waitFor(() => dom.calls.some((c) => c.method === 'POST' && c.url.endsWith('/quotations/inq-7/actions')), 'the step');
    const sent = dom.calls.find((c) => c.method === 'POST' && c.url.endsWith('/quotations/inq-7/actions'))!;
    assert.equal((sent.body as { action?: string }).action, 'costing_complete');
    await page.unmount();
  });

  it('shows the server refusal as an error and leaves Costing done on (the server decides when it is pressed)', async () => {
    const { page } = await openBox(costing, ['costing_complete'], [{ status: 403, error: 'Only Costing sees the cost preview.' }]);
    await page.waitFor(() => Boolean(q('cost-preview-error')), 'the error');
    assert.match(q('cost-preview-error')!.textContent || '', /Only Costing sees the cost preview\./);
    assert.equal(q('cost-preview-table'), null);
    assert.equal(costingDone().disabled, false);
    await page.unmount();
  });

  it('Refresh on the box works it out again, and the Costing done note follows the new figures', async () => {
    const { dom, page } = await openBox(costing, ['costing_complete'], [MISSING, PREVIEW]);
    await page.waitFor(() => Boolean(q('cost-preview-missing')), 'the problems');
    assert.match(q('costing-done-note')!.textContent || '', /^Costing done will be refused/);
    await page.click(page.button('Refresh'));
    await page.waitFor(() => /10,709\.65/.test(q('cost-preview-total')?.textContent || ''), 'the new figures');
    assert.equal(q('cost-preview-missing'), null);
    assert.equal(previewCalls(dom.calls).length, 2);
    assert.match(q('costing-done-note')!.textContent || '', /^Costing done builds the cutting and drum plans/);
    await page.unmount();
  });

  it('is not shown to Sales (no Costing done): no preview and no preview request', async () => {
    const { dom, page } = await openBox(sales, [], [PREVIEW]);
    await page.waitFor(() => page.text().includes('Nothing for Costing to do'), 'the read-only selection');
    assert.equal(q('cost-preview'), null);
    assert.equal(q('costing-done-bar'), null);
    assert.equal(previewCalls(dom.calls).length, 0);
    await page.unmount();
  });
});
