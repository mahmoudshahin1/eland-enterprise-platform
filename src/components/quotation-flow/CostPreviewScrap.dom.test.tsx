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

type DrumRows = NonNullable<CostPreview['lines'][number]['drumRows']>;
const DRUMS_NONE: DrumRows = [
  { drumCode: 'D-1400', numberOfDrums: 1, cuttingLengthM: 1000, standardLengthM: null },
  { drumCode: 'D-1800', numberOfDrums: 1, cuttingLengthM: 1000, standardLengthM: null },
];
const DRUMS_SET: DrumRows = [
  { drumCode: 'D-1400', numberOfDrums: 1, cuttingLengthM: 1000, standardLengthM: 1030 },
  { drumCode: 'D-1800', numberOfDrums: 1, cuttingLengthM: 1000, standardLengthM: null },
];

const preview = (sheathRule: string, chosen: boolean, scrapPercent: number, drumRows: DrumRows = DRUMS_SET): CostPreview => ({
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
      drumRows,
      drumScrapAvailable: drumRows.some((r) => r.standardLengthM != null),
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

function routes(previews: CostPreview[], refuse = false, refuseDrum = false) {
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
    if (p === '/api/quotation-flow/quotations/inq-9/lines/line-a/drum-standard-length') {
      return refuseDrum
        ? { status: 400, body: { error: 'The standard production length must be at least the drum length (1000 m).', code: 'VALIDATION_FAILED' } }
        : { body: {} };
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

async function openPreview(previews: CostPreview[], refuse = false, refuseDrum = false) {
  const dom = routes(previews, refuse, refuseDrum);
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

const drumCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.endsWith('/drum-standard-length'));

/** Types into a React-controlled input the way a user does (the native value setter, then an input event). */
async function typeInto(el: HTMLInputElement, value: string) {
  const { act } = await import('react');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const drumTick = (code: string) => q(`cost-preview-bom-row-${code}`)!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
const lengthInput = (i: number) => q(`cost-preview-drum-row-${i}`)!.querySelector<HTMLInputElement>('input[type="number"]')!;
const saveButton = (i: number) => q(`cost-preview-drum-row-${i}`)!.querySelector<HTMLButtonElement>('button')!;

describe('Cost preview: drum standard production length (drum scrap)', { skip }, () => {
  it('without a standard length on any drum the drum tick is off and says why', async () => {
    const { page } = await openPreview([preview('SHEATH', false, 1, DRUMS_NONE)]);
    assert.equal(drumTick('AR01').disabled, true);
    assert.match(q('cost-preview-bom-row-AR01')!.textContent || '', /Enter a standard production length on a drum below first\./);
    assert.ok(q('cost-preview-drums-1'), 'the drum rows are shown');
    assert.deepEqual(
      Array.from({ length: 2 }, (_, i) => lengthInput(i).value),
      ['', ''],
      'no standard length yet'
    );
    await page.unmount();
  });

  it('with a standard length on a drum the tick is on, and each drum shows its scrap per drum', async () => {
    const { page } = await openPreview([preview('SHEATH', false, 1)]);
    assert.equal(drumTick('AR01').disabled, false);
    assert.doesNotMatch(q('cost-preview-bom-row-AR01')!.textContent || '', /Enter a standard production length/);
    assert.equal(lengthInput(0).value, '1030');
    assert.match(q('cost-preview-drum-row-0')!.textContent || '', /D-1400.*1.*1,000 m.*30 m/);
    assert.match(q('cost-preview-drum-row-1')!.textContent || '', /—/);
    await page.unmount();
  });

  it('typing a standard length and Save sends it for that drum row, then runs the preview again', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1, DRUMS_NONE), preview('SHEATH', false, 1)]);
    assert.equal(saveButton(1).disabled, true, 'nothing to save yet');
    await typeInto(lengthInput(1), '1050');
    assert.equal(saveButton(1).disabled, false);
    await page.click(saveButton(1));
    await page.waitFor(() => previewCalls(dom.calls).length === 2, 'the preview run again');
    const sent = drumCalls(dom.calls);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].method, 'PUT');
    assert.deepEqual(sent[0].body, { drumCode: 'D-1800', cuttingLengthM: 1000, standardLengthM: 1050 });
    await page.waitFor(() => drumTick('AR01').disabled === false, 'the drum tick turned on by the new preview');
    await page.unmount();
  });

  it('emptying a standard length clears it', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1)]);
    await typeInto(lengthInput(0), '');
    await page.click(saveButton(0));
    await page.waitFor(() => drumCalls(dom.calls).length === 1, 'the clear sent');
    assert.deepEqual(drumCalls(dom.calls)[0].body, { drumCode: 'D-1400', cuttingLengthM: 1000, standardLengthM: null });
    await page.unmount();
  });

  it('a length below the drum length is refused on screen and not sent; a server refusal is shown', async () => {
    const { dom, page } = await openPreview([preview('SHEATH', false, 1, DRUMS_NONE)], false, true);
    await typeInto(lengthInput(0), '900');
    await page.click(saveButton(0));
    assert.match(q('cost-preview-drum-row-0')!.textContent || '', /It must be at least the drum length \(1,000 m\)\./);
    assert.equal(drumCalls(dom.calls).length, 0, 'nothing sent');
    await typeInto(lengthInput(0), '60000');
    await page.click(saveButton(0));
    assert.match(q('cost-preview-drum-row-0')!.textContent || '', /It can be at most 50,000 m per drum\./);
    assert.equal(drumCalls(dom.calls).length, 0, 'over 50,000 m: nothing sent');
    assert.equal(lengthInput(0).max, '50000');
    await typeInto(lengthInput(0), '1020');
    await page.click(saveButton(0));
    await page.waitFor(() => Boolean(q('cost-preview-scrap-error')), 'the server refusal');
    assert.match(q('cost-preview-scrap-error')!.textContent || '', /at least the drum length/);
    assert.equal(previewCalls(dom.calls).length, 1, 'not run again');
    await page.unmount();
  });
});
