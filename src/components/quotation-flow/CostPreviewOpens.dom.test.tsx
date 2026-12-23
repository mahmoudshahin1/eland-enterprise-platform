/**
 * R13-14.4: Costing opens the quotation and it is already calculated. Both metals and the exchange rates are on top,
 * also when no cable can be costed; each cable shows its BOM with the price and state of each material; a change that
 * arrives by itself asks for Calculate; the words beside Costing done agree with the server. The server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { liveStream } from '../../services/live/liveStreamClient';
import { DepartmentQuotationBox } from './DepartmentQuotationBox';
import type { CostPreview, CostPreviewLine } from '../../services/quotationFlowApiService';
import type { BomPriceState, CostPreviewBomPrice, CostPreviewRateStrip } from '../../domain/costing/costPreviewPrices';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };

const detail = (drums: number) => ({
  inquiryId: 'inq-5',
  inquiryNumber: 'QUO26-00005',
  versionNo: 1,
  isCurrent: true,
  customerName: 'Delta Grid',
  projectName: null,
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
  technicalSummary: { cables: 1, cablesWithDrums: 1, drums, containers: null, containerTypeCode: null, containerTypeSelected: false },
  versions: [],
  events: [],
});

const price = (state: BomPriceState, over: Partial<CostPreviewBomPrice> = {}): CostPreviewBomPrice => ({
  state,
  price: 2150,
  currency: 'USD',
  per: 'tonne',
  source: 'Supplier A',
  date: '2026-12-01',
  note: null,
  ...over,
});
const NONE = { price: null, currency: null, per: null, source: null, date: null };

const bom = (code: string, p: CostPreviewBomPrice) => ({
  materialCode: code,
  description: `${code} compound`,
  kgPerKm: 120,
  rule: 'SHEATH',
  autoRule: 'SHEATH',
  drum: false,
  chosen: false,
  scrapPercent: 1,
  price: p,
  costPerKg: 107.5,
});

const parts = { metal: 5000, otherMaterials: 600, scrap: 40, drums: 300, overheads: 0, shipping: 0 };
const line = (n: number, over: Partial<CostPreviewLine> = {}): CostPreviewLine => ({
  lineId: `line-${n}`,
  lineNumber: n,
  materialNumber: `CABLE-${n}`,
  description: null,
  metres: 1000,
  drums: 1,
  costPerMetre: 5.94,
  costPerKm: 5940,
  lineTotal: 5940,
  parts,
  blocker: null,
  warnings: [],
  bom: [bom(`PVC-${n}`, price('APPROVED'))],
  drumRows: [],
  drumScrapAvailable: false,
  ...over,
});

const RATES: CostPreviewRateStrip = {
  metals: [
    { metal: 'Copper', usdPerTonne: 9000, source: 'Published market price', quoteDate: '2026-12-22', used: true, note: null },
    { metal: 'Aluminium', usdPerTonne: 2600, source: 'Published market price', quoteDate: '2026-12-22', used: false, note: null },
  ],
  exchangeRates: [{ currency: 'USD', rate: 50.5, toCurrency: 'LE', source: 'Exchange rate table', date: '2026-12-20' }],
};

const preview = (lines: CostPreviewLine[], over: Partial<CostPreview> = {}): CostPreview => ({
  inquiryId: 'inq-5',
  inquiryNumber: 'QUO26-00005',
  versionNo: 1,
  computedAt: '2026-12-23T07:30:00.000Z',
  currency: 'USD',
  lines,
  total: 5940,
  complete: true,
  costingDoneWouldPass: true,
  quotationBlocker: null,
  metals: [],
  exchangeRates: [],
  rates: RATES,
  scrapRules: ['SHEATH'],
  ...over,
});

const world = { drums: 1 };
let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
  world.drums = 1;
});

const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const textOf = (id: string) => q(id)?.textContent || '';
const previewCalls = (calls: FetchCall[]) => calls.filter((c) => c.url.split('?')[0].endsWith('/cost-preview'));
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function open(...previews: CostPreview[]) {
  let served = 0;
  const dom = installDom(costing, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p === '/api/quotation-flow/departments/costing/quotations') return { body: { page: 1, pageSize: 20, total: 0, rows: [] } };
    if (p === '/api/quotation-flow/quotations/inq-5') return { body: detail(world.drums) };
    if (p === '/api/quotation-flow/quotations/inq-5/technical') return { body: { inquiryId: 'inq-5', lines: [] } };
    if (p === '/api/quotation-flow/quotations/inq-5/files') return { body: { files: [] } };
    if (p === '/api/quotation-flow/quotations/inq-5/cost-preview') return { body: previews[Math.min(served++, previews.length - 1)] };
    if (p.startsWith('/api/quotation-flow/')) return { body: {} };
    return undefined;
  });
  restore = dom.restore;
  const page = await mount(<DepartmentQuotationBox department="costing" selectedId="inq-5" onSelect={() => undefined} />, '/internal/costing?tab=quotation_box');
  await page.waitFor(() => Boolean(q('cost-preview-table')), 'the figures, with no press');
  return { dom, page };
}

const blocked = (n: number, reason: string) =>
  line(n, { blocker: reason, costPerMetre: null, costPerKm: null, lineTotal: null, parts: null, bomCosted: false, bom: [{ ...bom(`PVC-${n}`, price('APPROVED')), scrapPercent: null, costPerKg: null, rule: '', autoRule: '' }] });

describe('R13-14.4: Costing opens calculated', { skip }, () => {
  it('every cable blocked: both metals, the rate and each BOM still show, and the note names what the server refuses', async () => {
    const { page } = await open(
      preview([blocked(1, 'the Technical Office saved no drums (Cutting & Drums) for this cable'), blocked(2, 'cable CABLE-2 has no diameter and weight, so its drums cannot be checked')], {
        currency: null,
        total: null,
        complete: false,
        costingDoneWouldPass: false,
      })
    );
    assert.match(textOf('cost-preview-metal-Copper'), /9,000\.00 USD per tonne.*Published market price, quoted 22 Dec 2026/);
    assert.match(textOf('cost-preview-metal-Aluminium'), /2,600\.00 USD per tonne.*No cable in this quotation uses it\./);
    assert.match(textOf('cost-preview-rate-USD'), /1 USD = 50\.5 LE.*Exchange rate table, from 20 Dec 2026/);
    assert.match(textOf('cost-preview-bom-row-PVC-1'), /2,150\.00 USD per tonne.*Supplier A.*1 Dec 2026.*Approved/);
    assert.match(textOf('cost-preview-bom-1'), /The scrap can be chosen once the cable can be costed/);
    assert.equal(q('cost-preview-bom-1')!.querySelector('select, input'), null, 'nothing to choose on a cable that is not costed');
    const note = textOf('costing-done-note');
    assert.match(note, /^Costing done will be refused until this is fixed\. Line 1 \(CABLE-1\): .* saved no drums/);
    assert.match(note, /Line 2 \(CABLE-2\): .* has no diameter and weight/);
    await page.unmount();
  });

  it('a metal and a rate with no published figure say so with where to enter them, never 0', async () => {
    const { page } = await open(
      preview([line(1)], {
        rates: {
          metals: [RATES.metals[0], { metal: 'Aluminium', usdPerTonne: null, source: null, quoteDate: null, used: true, note: null }],
          exchangeRates: [{ currency: 'EUR', rate: null, toCurrency: 'LE', source: null, date: null }],
        },
      })
    );
    const metal = q('cost-preview-metal-Aluminium')!;
    assert.match(metal.textContent || '', /No published price/);
    assert.doesNotMatch(metal.textContent || '', /0\.00/);
    assert.equal(metal.querySelector('a')!.getAttribute('href'), '/internal/costing?tab=market_metal_pricing');
    assert.match(textOf('cost-preview-rate-EUR'), /No exchange rate/);
    assert.equal(q('cost-preview-rate-EUR')!.querySelector('a')!.getAttribute('href'), '/internal/costing?tab=exchange_rates');
    assert.match(textOf('costing-done-note'), /counts as 0, with an alarm\. It does not stop Costing done\./);
    await page.unmount();
  });

  it('each material says its price, source, day, state and the cost used per kg', async () => {
    const { page } = await open(
      preview([
        line(1, {
          bom: [
            bom('CU01', price('LME', { price: 9000, source: 'Published market price', date: '2026-12-22' })),
            bom('OK01', price('APPROVED')),
            { ...bom('MISS', price('MISSING', { ...NONE, note: 'A price is waiting for approval in Raw Material Prices.' })), costPerKg: 0 },
            bom('OLD1', price('EXPIRED', { date: '2026-11-30' })),
            bom('UNIT', price('UNIT_NOT_USABLE', { per: 'm' })),
            bom('TWO1', price('OVERLAP', NONE)),
          ],
        }),
      ])
    );
    assert.match(textOf('cost-preview-bom-row-CU01'), /9,000\.00 USD per tonne.*22 Dec 2026LME/);
    assert.match(textOf('cost-preview-bom-row-OK01'), /120.*2,150\.00 USD per tonneSupplier A1 Dec 2026Approved.*107\.5$/);
    assert.match(textOf('cost-preview-bom-row-MISS'), /No price.*MissingA price is waiting for approval in Raw Material Prices\..*Counted as 0$/);
    assert.match(textOf('cost-preview-bom-row-OLD1'), /ended 30 Nov 2026Expired/);
    assert.match(textOf('cost-preview-bom-row-UNIT'), /per m.*Approved, but its unit cannot be used/);
    assert.match(textOf('cost-preview-bom-row-TWO1'), /No price.*Two approved prices overlap/);
    assert.match(textOf('costing-done-note'), /counts as 0, with an alarm/);
    await page.unmount();
  });

  it('above five cables the BOMs start closed; one opens by its own button, all with Open all BOMs; a new calculation keeps them', async () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => line(n));
    const { dom, page } = await open(preview(six), preview(six, { total: 7000 }));
    assert.equal(document.querySelectorAll('[data-testid^="cost-preview-bom-row-"]').length, 0);
    await page.click(q('cost-preview-bom-toggle-3')!);
    assert.ok(q('cost-preview-bom-3'));
    assert.equal(document.querySelectorAll('[data-testid^="cost-preview-bom-row-"]').length, 1);
    assert.equal(textOf('cost-preview-bom-all'), 'Open all BOMs');
    await page.click(q('cost-preview-bom-all')!);
    assert.equal(document.querySelectorAll('[data-testid^="cost-preview-bom-row-"]').length, 6);
    await page.click(q('cost-preview-run')!);
    await page.waitFor(() => /7,000\.00/.test(textOf('cost-preview-total')), 'the new total');
    assert.equal(document.querySelectorAll('[data-testid^="cost-preview-bom-row-"]').length, 6, 'still open');
    assert.equal(previewCalls(dom.calls).length, 2);
    assert.equal(textOf('cost-preview-bom-all'), 'Close all BOMs');
    await page.click(q('cost-preview-bom-all')!);
    assert.equal(document.querySelectorAll('[data-testid^="cost-preview-bom-row-"]').length, 0);
    await page.unmount();
  });

  it('a change that arrives by itself is not calculated: it says "Something changed. Press Calculate.", and Calculate clears it', async () => {
    const { dom, page } = await open(preview([line(1)]), preview([line(1)], { total: 6500 }));
    const change = async () =>
      act(async () => {
        liveStream.emit({ type: 'change', change: { kind: 'quotation', topics: ['quotations'] } });
        await wait(700);
      });
    await change();
    assert.equal(q('cost-preview-stale'), null, 'a change that is not in the cables or drums says nothing');
    world.drums = 4;
    await act(async () => wait(4000));
    await change();
    await page.waitFor(() => Boolean(q('cost-preview-stale')), 'the line saying something changed');
    assert.equal(textOf('cost-preview-stale'), 'Something changed. Press Calculate.');
    assert.equal(previewCalls(dom.calls).length, 1, 'not calculated by itself');
    await page.click(q('cost-preview-run')!);
    await page.waitFor(() => /6,500\.00/.test(textOf('cost-preview-total')), 'the new figures');
    assert.equal(q('cost-preview-stale'), null);
    await page.unmount();
  });
});
