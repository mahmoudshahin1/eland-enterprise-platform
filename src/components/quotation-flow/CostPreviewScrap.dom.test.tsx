/**
 * Costing box, cost preview: Costing opens "BOM and scrap" on a costed cable, picks a scrap rule or ticks "Scrap from
 * drums" for a BOM line; the choice is sent to the server, and the preview runs again. A refusal is shown and the
 * preview stays. The server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import type { CostPreview } from '../../services/quotationFlowApiService';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };

const detail = {
  inquiryId: 'inq-9',
  inquiryNumber: 'QUO26-00009',
  versionNo: 1,
  isCurrent: true,
  customerName: 'Delta Grid',
  projectName: 'Feeder 2',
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
  counters: {
    totalWorkingDays: 1,
    technicalOfficeWorkingDays: 1,
    technicalOfficeDueDays: 3,
    technicalOfficeTone: 'DONE',
    departmentWorkingDays: { SALES: 0, TECHNICAL_OFFICE: 1, PROCUREMENT: 0, COSTING: 0 },
    holdWorkingDays: 0,
  },
  availableActions: ['costing_complete'],
  containerStudyShownByDefault: false,
  sentToTechnicalOfficeAt: '2026-12-14T08:00:00.000Z',
  onTechnicalOfficePath: true,
  created: { at: '2026-12-14T08:00:00.000Z', byName: 'Sara Sales', byEmail: 'sara@test.local' },
  technicalSummary: { cables: 1, cablesWithDrums: 1, drums: 2, containers: null, containerTypeCode: null, containerTypeSelected: false },
  versions: [],
  events: [],
};

const parts = { metal: 5000, otherMaterials: 600, scrap: 40, drums: 300, overheads: 0, shipping: 0 };

const preview = (sheathRule: string, chosen: boolean, scrapPercent: number): CostPreview => ({
  inquiryId: 'inq-9',
  inquiryNumber: 'QUO26-00009',
  versionNo: 1,
  computedAt: '2026-12-19T09:30:00.000Z',
  currency: 'USD',
  lines: [
    {
      lineId: 'line-a',
      lineNumber: 1,
      materialNumber: 'AL-1X50',
      description: 'NA2XH 1x50',
      metres: 2000,
      drums: 2,
      costPerMetre: 2.97,
      costPerKm: 2970,
      lineTotal: 5940,
      parts,
      blocker: null,
      warnings: [],
      bom: [
        { materialCode: 'AR01', description: 'Aluminium rod', kgPerKm: 131.25, rule: 'CONDUCTOR', autoRule: 'CONDUCTOR', drum: false, chosen: false, scrapPercent: 0.2 },
        { materialCode: 'HF02', description: 'LSHF compound', kgPerKm: 128.1, rule: sheathRule, autoRule: 'SHEATH', drum: false, chosen, scrapPercent },
      ],
    },
  ],
  total: 5940,
  complete: true,
  costingDoneWouldPass: true,
  quotationBlocker: null,
  metals: [],
  exchangeRates: [],
  scrapRules: ['CONDUCTOR', 'OTHER', 'SHEATH'],
});

function routes(previews: CostPreview[], refuse = false) {
  let served = 0;
  return installDom(costing, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
    if (p === '/api/quotation-flow/quotations/inq-9') return { body: detail };
    if (p === '/api/quotation-flow/quotations/inq-9/technical') return { body: { inquiryId: 'inq-9', lines: [] } };
    if (p === '/api/quotation-flow/quotations/inq-9/files') return { body: { files: [] } };
    if (p === '/api/quotation-flow/quotations/inq-9/cost-preview') {
      const next = previews[Math.min(served, previews.length - 1)];
      served += 1;
      return { body: next };
    }
    if (p === '/api/quotation-flow/quotations/inq-9/lines/line-a/bom-scrap') {
      return refuse ? { status: 400, body: { error: 'Scrap rule OLD is not an active scrap rule.', code: 'VALIDATION_FAILED' } } : { body: {} };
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

const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const scrapCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.endsWith('/bom-scrap'));
const previewCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.split('?')[0].endsWith('/cost-preview'));

async function openPreview(previews: CostPreview[], refuse = false) {
  const dom = routes(previews, refuse);
  restore = dom.restore;
  const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-9" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
  await page.waitFor(() => Boolean(q('cost-preview-run')), 'the Run preview button');
  await page.click(q<HTMLButtonElement>('cost-preview-run')!);
  await page.waitFor(() => Boolean(q('cost-preview-table')), 'the preview table');
  await page.click(q<HTMLButtonElement>('cost-preview-bom-toggle-1')!);
  await page.waitFor(() => Boolean(q('cost-preview-bom-1')), 'the BOM lines');
  return { dom, page };
}

describe('Cost preview: scrap rule and scrap from drums per BOM line', { skip }, () => {
  it('shows each BOM line with its rule (automatic named), the drum tick and the scrap', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1)]);
    const row = q('cost-preview-bom-row-HF02')!;
    assert.match(row.textContent || '', /HF02.*LSHF compound.*128\.1.*1 %/);
    const select = row.querySelector<HTMLSelectElement>('select')!;
    assert.equal(select.value, '__auto__');
    assert.deepEqual(Array.from(select.options).map((o) => o.textContent), ['Automatic (SHEATH)', 'No scrap rule', 'CONDUCTOR', 'OTHER', 'SHEATH']);
    assert.equal(row.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked, false);
    assert.equal(scrapCalls(dom.calls).length, 0, 'opening the BOM sends nothing');
    await page.click(q<HTMLButtonElement>('cost-preview-bom-toggle-1')!);
    assert.equal(q('cost-preview-bom-1'), null, 'Hide closes it');
    await page.unmount();
  });

  it('picking a rule sends it for that line and material, then runs the preview again', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1), preview('OTHER', true, 0.6)]);
    const select = q('cost-preview-bom-row-HF02')!.querySelector<HTMLSelectElement>('select')!;
    await page.change(select, 'OTHER');
    await page.waitFor(() => previewCalls(dom.calls).length === 2, 'the preview run again');
    const sent = scrapCalls(dom.calls);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, 'PUT');
    assert.deepEqual(sent[0].body, { materialCode: 'HF02', rule: 'OTHER', drum: false });
    // The new preview keeps the BOM open and shows the choice.
    await page.waitFor(() => /set by Costing/.test(q('cost-preview-bom-row-HF02')?.textContent || ''), 'the chosen rule');
    assert.equal(q('cost-preview-bom-row-HF02')!.querySelector<HTMLSelectElement>('select')!.value, 'OTHER');
    assert.match(q('cost-preview-bom-row-HF02')!.textContent || '', /0\.6 %/);
    await page.unmount();
  });

  it('ticking Scrap from drums keeps the automatic rule and sends the tick', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1)]);
    await page.click(q('cost-preview-bom-row-AR01')!.querySelector<HTMLInputElement>('input[type="checkbox"]')!);
    await page.waitFor(() => scrapCalls(dom.calls).length === 1, 'the tick sent');
    assert.deepEqual(scrapCalls(dom.calls)[0].body, { materialCode: 'AR01', rule: null, drum: true });
    await page.unmount();
  });

  it('a refusal from the server is shown and the preview stays as it was', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1)], true);
    await page.change(q('cost-preview-bom-row-HF02')!.querySelector<HTMLSelectElement>('select')!, 'CONDUCTOR');
    await page.waitFor(() => Boolean(q('cost-preview-scrap-error')), 'the refusal');
    assert.match(q('cost-preview-scrap-error')!.textContent || '', /not an active scrap rule/);
    assert.equal(previewCalls(dom.calls).length, 1, 'not run again');
    assert.ok(q('cost-preview-table'), 'the preview is still shown');
    await page.unmount();
  });
});
