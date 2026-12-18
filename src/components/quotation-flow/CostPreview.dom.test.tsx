/**
 * Costing box: the cost preview sits between the Technical Office's work (technical view) and Costing done. It shows
 * each cable and the quotation total, Refresh preview asks the server again, a line that would stop Costing done
 * says why, and nobody without Costing done (Sales) gets a preview. The server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import type { CostPreview, FlowAction } from '../../services/quotationFlowApiService';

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
    { lineNumber: 1, materialNumber: 'CU-4X70', description: 'NYY 4x70', metres: 1000, drums: 1, costPerMetre: 8.6697, lineTotal: 8669.65, parts, blocker: null },
    { lineNumber: 2, materialNumber: 'PVC-3X2.5', description: 'H07RN-F', metres: 1700, drums: 3, costPerMetre: 1.2, lineTotal: 2040, parts: { ...parts, metal: 0 }, blocker: null },
  ],
  total: 10709.65,
  complete: true,
  quotationBlocker: null,
  metals: [{ metal: 'Copper', usdPerTonne: 9000, source: 'Set on the quotation', quoteDate: '2026-12-10' }],
  exchangeRates: [{ currency: 'USD', rate: 50, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-01-01' }],
};

const MISSING: CostPreview = {
  ...PREVIEW,
  lines: [
    PREVIEW.lines[0],
    { lineNumber: 2, materialNumber: 'CD-NOBOM', description: null, metres: 1000, drums: 1, costPerMetre: null, lineTotal: null, parts: null, blocker: 'cable CD-NOBOM has no BOM' },
  ],
  total: 8669.65,
  complete: false,
};

function routes(user: TestUser, available: FlowAction[], previews: CostPreview[]) {
  let served = 0;
  return installDom(user, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7') return { body: detail(available) };
    if (p === '/api/quotation-flow/quotations/inq-7/technical') return { body: { inquiryId: 'inq-7', lines: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7/files') return { body: { files: [] } };
    if (p === '/api/quotation-flow/quotations/inq-7/cost-preview') {
      const body = previews[Math.min(served, previews.length - 1)];
      served += 1;
      return { body };
    }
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

describe('Costing box: cost preview before Costing done', { skip }, () => {
  it('shows each cable and the total, labelled as a preview, between the technical view and Costing done', async () => {
    const dom = routes(costing, ['costing_complete'], [PREVIEW]);
    restore = dom.restore;
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => Boolean(document.querySelector('[data-testid="cost-preview-table"]')), 'the preview table');

    const view = document.querySelector('[data-testid="costing-technical-view"]')!;
    const preview = document.querySelector<HTMLElement>('[data-testid="cost-preview"]')!;
    const bar = document.querySelector<HTMLElement>('[data-testid="costing-done-bar"]')!;
    assert.ok(view && preview && bar);
    assert.ok(view.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING, 'the preview comes after the technical view');
    assert.ok(preview.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING, 'Costing done comes after the preview');
    assert.ok(page.button('Costing done', bar), 'Costing done is under the preview');
    const aside = document.querySelector<HTMLElement>('aside[aria-label="Selected quotation"]')!;
    assert.ok(!Array.from(aside.querySelectorAll('button')).some((b) => b.textContent?.trim() === 'Costing done'), 'and only there');
    assert.match(aside.textContent || '', /cost preview below, then press Costing done/);

    assert.equal(preview.querySelector('[data-testid="cost-preview-label"]')?.textContent, 'Preview: not saved. Costing done saves and locks it.');
    const one = preview.querySelector<HTMLElement>('[data-testid="cost-preview-line-1"]')!.textContent || '';
    assert.match(one, /CU-4X70/);
    assert.match(one, /1,000 m/);
    assert.match(one, /6,100\.00/, 'copper');
    assert.match(one, /8\.6697/, 'cost per metre');
    assert.match(one, /8,669\.65/, 'line total');
    assert.match(preview.querySelector('[data-testid="cost-preview-line-2"]')!.textContent || '', /1,700 m.*3 drums/);
    const total = preview.querySelector('[data-testid="cost-preview-total"]')!.textContent || '';
    assert.match(total, /Total for the quotation \(USD\)/);
    assert.match(total, /10,709\.65/);
    const rates = preview.querySelector('[data-testid="cost-preview-rates"]')!.textContent || '';
    assert.match(rates, /Copper: 9,000\.00 USD per tonne \(Set on the quotation, quoted 10 Dec 2026\)/);
    assert.match(rates, /1 USD = 50 LE \(Exchange rate table, from 1 Jan 2026\)/);
    assert.equal(preview.querySelector('[data-testid="cost-preview-missing"]'), null, 'nothing missing');
    await page.unmount();
  });

  it('Refresh preview asks the server again and shows the new numbers; nothing is sent but the read', async () => {
    const dom = routes(costing, ['costing_complete'], [PREVIEW, { ...PREVIEW, total: 11000, computedAt: '2026-12-18T09:45:00.000Z' }]);
    restore = dom.restore;
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => Boolean(document.querySelector('[data-testid="cost-preview-table"]')), 'the preview table');
    assert.equal(previewCalls(dom.calls).length, 1);
    await page.click(page.button(/Refresh preview/));
    await page.waitFor(() => /11,000\.00/.test(document.querySelector('[data-testid="cost-preview-total"]')?.textContent || ''), 'the refreshed total');
    assert.equal(previewCalls(dom.calls).length, 2);
    assert.ok(previewCalls(dom.calls).every((c) => c.method === 'GET'), 'the preview only reads');
    assert.equal(dom.calls.filter((c) => c.method !== 'GET').length, 0, 'no step was sent');
    await page.unmount();
  });

  it('says which line would stop Costing done and why, and totals only the lines that can be costed', async () => {
    const dom = routes(costing, ['costing_complete'], [MISSING]);
    restore = dom.restore;
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => Boolean(document.querySelector('[data-testid="cost-preview-missing"]')), 'the missing-data message');
    const missing = document.querySelector('[data-testid="cost-preview-missing"]')!.textContent || '';
    assert.match(missing, /Costing done will refuse this quotation until this is fixed/);
    assert.match(missing, /Line 2 \(CD-NOBOM\): cable CD-NOBOM has no BOM/);
    assert.match(document.querySelector('[data-testid="cost-preview-line-2"]')!.textContent || '', /Cannot be costed: cable CD-NOBOM has no BOM/);
    const total = document.querySelector('[data-testid="cost-preview-total"]')!.textContent || '';
    assert.match(total, /Total of the lines that can be costed \(1 of 2\)/);
    assert.match(total, /8,669\.65/);
    await page.unmount();
  });

  it('is not shown to Sales (no Costing done): no preview and no preview request', async () => {
    const dom = routes(sales, [], [PREVIEW]);
    restore = dom.restore;
    const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-7" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
    await page.waitFor(() => page.text().includes('Nothing for Costing to do'), 'the read-only selection');
    assert.equal(document.querySelector('[data-testid="cost-preview"]'), null);
    assert.equal(document.querySelector('[data-testid="costing-done-bar"]'), null);
    assert.equal(previewCalls(dom.calls).length, 0);
    await page.unmount();
  });
});
