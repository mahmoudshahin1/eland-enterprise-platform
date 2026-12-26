/** Ask Procurement, the freight line and Procurement's list, every button pressed. The server is a mocked fetch. */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CostPreviewAndFinish } from './CostPreviewPanel';
import { PriceRequestsPanel } from './PriceRequestsPanel';
import type { CostPreview } from '../../services/quotationFlowApiService';
import type { CostPreviewPriceRequest } from '../../domain/costing/costPreviewPrices';
import type { CostPreviewFreight } from '../../domain/costing/quotationFreight';

const user: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };
const missing = (code: string) => ({
  materialCode: code, description: `${code} compound`, kgPerKm: 120, rule: '', autoRule: '', drum: false, chosen: false, scrapPercent: null, costPerKg: 0,
  price: { state: 'MISSING' as const, price: null, currency: null, per: null, source: null, date: null, note: null },
});
const freight = (over: Partial<CostPreviewFreight> = {}): CostPreviewFreight => ({
  currency: 'USD', containers: [{ type: '40HQ', count: 2 }, { type: '20STD', count: 1 }], knownRates: { '40HQ': 1500 }, entered: null, total: null, note: 'The freight is not known yet.', canEnter: true, ...over,
});
const preview = (requests: CostPreviewPriceRequest[], f: CostPreviewFreight): CostPreview => ({
  inquiryId: 'inq-5', inquiryNumber: 'QUO26-00005', versionNo: 1, computedAt: '2026-12-23T07:30:00.000Z', currency: 'USD', total: 5000, complete: true, costingDoneWouldPass: true, quotationBlocker: null, metals: [], exchangeRates: [], scrapRules: [], freight: f,
  lines: [{ lineId: 'l1', lineNumber: 1, materialNumber: 'C1', description: null, metres: 1000, drums: 1, costPerMetre: 5, costPerKm: 5000, lineTotal: 5000, parts: { metal: 0, otherMaterials: 5000, scrap: 0, drums: 0, overheads: 0, shipping: 0 }, blocker: null, warnings: [], bom: [missing('PVC'), missing('XLPE'), missing('TAPE'), { ...missing('CU'), price: { ...missing('CU').price, metal: true } }], drumRows: [], drumScrapAvailable: false }],
  priceEntry: { appliesFrom: '2026-12-14', canType: true, canApprove: false, canPriceDrums: false, currencies: ['USD', 'EUR'], drums: [], requests },
});
const asked = (materialCode: string, over: Partial<CostPreviewPriceRequest> = {}): CostPreviewPriceRequest => ({ materialCode, status: 'OPEN', askedBy: 'Cara Costing', askedAt: '2026-12-26T08:00:00Z', note: null, answeredBy: null, answeredAt: null, reason: null, ...over });

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const label = <T extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<T>(`[aria-label="${name}"]`)!;
const typeInto = (name: string, value: string) => act(async () => {
  const el = label(name);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});

async function costing(previews: CostPreview[]) {
  let n = 0;
  const dom = installDom(user, (call: FetchCall) => (call.url.includes('/cost-preview') ? { body: previews[Math.min(n++, previews.length - 1)] } : { body: { asked: [], alreadyAsked: [], total: 1 } }));
  restore = dom.restore;
  const page = await mount(<CostPreviewAndFinish token="t" inquiryId="inq-5" actions={['costing_complete']} onAction={() => undefined} />, '/internal/costing');
  await page.waitFor(() => Boolean(q('cost-preview-table')), 'the figures');
  return { page, sent: () => dom.calls.filter((c) => /price-requests|freight/.test(c.url)).map((c) => [c.method, c.url.split('/quotations/inq-5')[1], c.body]) };
}

describe('Costing asks Procurement and enters the freight', { skip }, () => {
  it('asks for the ticked materials with a note; what was asked or refused is said', async () => {
    const declined = asked('XLPE', { status: 'DECLINED', reason: 'No supplier', answeredBy: 'Laila' });
    const { page, sent } = await costing([preview([declined], freight()), preview([declined, asked('PVC')], freight())]);
    assert.match(q('missing-price-XLPE')!.textContent!, /No price from Procurement.*No supplier/);
    assert.equal(q('missing-prices-ask')!.textContent, 'Ask Procurement (3)', 'copper is priced from the LME, so it is not asked for');
    assert.deepEqual([q('missing-price-CU'), q('price-enter-CU')], [null, null]);
    assert.ok(q('cost-preview-price-state-CU')!.querySelector('a[href*=metal]'));
    await page.click(label('Ask Procurement for XLPE'));
    await page.click(label('Ask Procurement for TAPE'));
    await typeInto('Note to Procurement', 'Today please');
    await page.click(q('missing-prices-ask')!);
    await page.waitFor(() => /Asked Procurement/.test(q('missing-price-PVC')!.textContent!), 'the state');
    assert.deepEqual(sent(), [['POST', '/price-requests', { materialCodes: ['PVC'], note: 'Today please' }]]);
    assert.equal(label('Ask Procurement for PVC').disabled, true);
  });

  it('freight by container, as one amount, or none; not known is never 0; the total carries it', async () => {
    const entered = freight({ entered: { mode: 'CONTAINERS', containers: [{ type: '40HQ', count: 2, rate: 1500 }, { type: '20STD', count: 1, rate: 900 }], total: 3900, enteredBy: 'Cara', enteredAt: '2026-12-26T08:00:00Z' }, total: 3900, note: null });
    const { page, sent } = await costing([preview([], freight()), preview([], entered)]);
    assert.match(q('cost-preview-freight')!.textContent!, /2 × 40HQ \+ 1 × 20STD/);
    assert.deepEqual([q('freight-total')!.textContent, /—/.test(q('quotation-total')!.textContent!)], ['Not known', true]);
    assert.match(q('costing-done-note')!.textContent!, /price|freight/);
    assert.equal(label('Rate of one 40HQ').value, '1500', 'from Shipping Rates');
    await page.click(q('freight-save')!);
    assert.match(q('cost-preview-freight')!.textContent!, /every container above zero/);
    assert.equal(sent().length, 0);
    await typeInto('Rate of one 20STD', '900');
    await page.click(q('freight-save')!);
    await page.waitFor(() => /3,900\.00/.test(q('freight-total')!.textContent!), 'the freight');
    assert.match(q('quotation-total')!.textContent!, /8,900\.00 USD/);
    assert.match(q('cost-preview-total')!.textContent!, /Total of the cables.*5,000\.00/);
    await page.click(q('freight-way')!);
    await typeInto('Freight amount', '1000');
    await page.click(q('freight-save')!);
    await page.click(q('freight-none')!);
    assert.deepEqual(sent(), [['PUT', '/freight', { mode: 'CONTAINERS', rates: { '40HQ': '1500', '20STD': '900' } }], ['PUT', '/freight', { mode: 'AMOUNT', amount: '1000' }], ['PUT', '/freight', { mode: 'NONE' }]]);
  });

  it('freight already inside the cables is not entered again', async () => {
    await costing([preview([], freight({ canEnter: false, note: 'The freight is already inside the cost of the cables.' }))]);
    assert.equal(q('freight-save'), null);
    assert.match(q('quotation-total')!.textContent!, /5,000\.00/);
  });
});

describe('Procurement answers', { skip }, () => {
  it('two prices in one save, a reason where there is none, and an empty list', async () => {
    const request = (id: string, materialCode: string) => ({ id, materialCode, description: null, quotation: 'QUO26-00005 V1', askedBy: 'Cara', askedAt: '2026-12-26T08:00:00Z', note: 'Today', appliesFrom: '2026-12-14' });
    let open = [request('r1', 'PVC'), request('r2', 'XLPE'), request('r3', 'TAPE')];
    const dom = installDom({ ...user, roles: ['PROCUREMENT_USER'] }, (call: FetchCall) => {
      if (call.url.includes('/answers')) { open = open.slice(2); return { body: { answered: ['PVC', 'XLPE'] } }; }
      if (call.url.includes('/decline')) { open = []; return { body: {} }; }
      return { body: { currencies: ['USD', 'EUR'], requests: open } };
    });
    restore = dom.restore;
    const page = await mount(<PriceRequestsPanel token="t" />, '/internal/procurement');
    await page.waitFor(() => Boolean(q('price-request-TAPE')), 'the list');
    await page.click(q('price-requests-save')!);
    assert.match(q('price-requests-error')!.textContent!, /at least one/);
    await typeInto('Price of PVC for QUO26-00005 V1', '1,800');
    await page.click(q('price-requests-save')!);
    assert.match(q('price-requests-error')!.textContent!, /PVC: enter a price above zero/);
    await typeInto('Price of PVC for QUO26-00005 V1', '1800');
    await typeInto('Supplier of PVC for QUO26-00005 V1', 'Z');
    await typeInto('Price of XLPE for QUO26-00005 V1', '2.5');
    await act(async () => { const s = label<HTMLSelectElement>('Unit of XLPE for QUO26-00005 V1'); s.value = 'kg'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.click(q('price-requests-save')!);
    await page.waitFor(() => !q('price-request-PVC'), 'the answered ones left');
    assert.match(q('price-requests-notice')!.textContent!, /PVC, XLPE/);
    assert.deepEqual(dom.calls.find((c) => c.url.includes('/answers'))!.body, { answers: [{ requestId: 'r1', price: '1800', currency: 'USD', per: 'tonne', supplier: 'Z' }, { requestId: 'r2', price: '2.5', currency: 'USD', per: 'kg', supplier: '' }] });
    await page.click(q('price-request-decline-TAPE')!);
    await page.click(q('price-request-decline-send-TAPE')!);
    assert.match(q('price-requests-error')!.textContent!, /why/);
    await typeInto('Why there is no price for TAPE', 'Not sold here');
    await page.click(q('price-request-decline-send-TAPE')!);
    await page.waitFor(() => /No price is asked/.test(q('price-requests')!.textContent!), 'the empty list');
    assert.deepEqual(dom.calls.find((c) => c.url.includes('/decline'))!.body, { reason: 'Not sold here' });
  });
});
