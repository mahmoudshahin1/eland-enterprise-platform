/**
 * R13-14.5: entering a missing price from inside the quotation, every button pressed: Enter price, Save, Save and
 * approve, Cancel, the Missing prices list with one Save, Change, Approve, Reject with a reason, a drum's price; each
 * save works the cost out again by itself, and a refusal keeps what was typed. The server is a mocked fetch.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { installDom, mount, skip, type FetchCall, type TestUser } from '../dashboard/domTestHarness';
import { CostPreviewAndFinish } from './CostPreviewPanel';
import { CostingTechnicalView } from './CostingTechnicalView';
import type { CostPreview, CostPreviewLine, QuotationFlowDetail } from '../../services/quotationFlowApiService';
import type { CostPreviewBomPrice, CostPreviewPriceEntry } from '../../domain/costing/costPreviewPrices';

const costing: TestUser = { id: 'c1', fullName: 'Cara Costing', roles: ['COSTING_USER'], permissions: { costingPricing: true } };

const NONE = { price: null, currency: null, per: null, source: null, date: null, note: null };
const MISSING: CostPreviewBomPrice = { state: 'MISSING', ...NONE };
const APPROVED: CostPreviewBomPrice = { state: 'APPROVED', price: 1.6, currency: 'USD', per: 'kg', source: 'Supplier A', date: '2026-01-01', note: null };
const waiting = (over: Partial<CostPreviewBomPrice> = {}): CostPreviewBomPrice => ({
  state: 'NOT_APPROVED',
  price: 2150,
  currency: 'USD',
  per: 'tonne',
  source: 'Typed in quotation QUO26-00005 V1',
  date: '2026-12-14',
  note: null,
  waiting: { priceId: 'price-1', typedBy: 'Cara Costing', typedAt: '2026-12-23T08:00:00.000Z' },
  ...over,
});

const bom = (code: string, price: CostPreviewBomPrice) => ({
  materialCode: code, description: `${code} compound`, kgPerKm: 120, rule: '', autoRule: '', drum: false, chosen: false, scrapPercent: null, price, costPerKg: price.price ? 100 : 0,
});
const line = (n: number, prices: Record<string, CostPreviewBomPrice>, warnings: string[] = []): CostPreviewLine => ({
  lineId: `line-${n}`, lineNumber: n, materialNumber: `CABLE-${n}`, description: null, metres: 1000, drums: 1, costPerMetre: 5, costPerKm: 5000, lineTotal: 5000,
  parts: { metal: 0, otherMaterials: 5000, scrap: 0, drums: 0, overheads: 0, shipping: 0 }, blocker: null, warnings, bom: Object.entries(prices).map(([c, p]) => bom(c, p)), drumRows: [], drumScrapAvailable: false,
});
const USER: CostPreviewPriceEntry = { appliesFrom: '2026-12-14', canType: true, canApprove: false, canPriceDrums: false, currencies: ['USD', 'EUR', 'LE'], drums: [] };
const MANAGER: CostPreviewPriceEntry = { ...USER, canApprove: true, canPriceDrums: true };

const preview = (lines: CostPreviewLine[], priceEntry: CostPreviewPriceEntry, total: number): CostPreview => ({
  inquiryId: 'inq-5', inquiryNumber: 'QUO26-00005', versionNo: 1, computedAt: '2026-12-23T07:30:00.000Z', currency: 'USD', lines, total, complete: true, costingDoneWouldPass: true, quotationBlocker: null, metals: [], exchangeRates: [], scrapRules: [], priceEntry,
});

let restore: (() => void) | null = null;
afterEach(() => {
  restore?.();
  restore = null;
});
const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
const label = <T extends HTMLElement = HTMLInputElement>(name: string) => document.querySelector<T>(`[aria-label="${name}"]`)!;
/** Types into a controlled input the way a person's key presses reach React. */
const typeInto = (name: string, value: string) =>
  act(async () => {
    const el = label(name);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const textOf = (id: string) => q(id)?.textContent || '';

type Answer = { status?: number; body: unknown };
/** The box with these answers of the cost preview, one after the other, and one answer for every save. */
async function open(previews: CostPreview[], answer: (call: FetchCall) => Answer = () => ({ body: { saved: [], notApproved: [] } })) {
  let served = 0;
  const dom = installDom(costing, (call: FetchCall) => {
    const p = call.url.split('?')[0];
    if (p.endsWith('/cost-preview')) return { body: previews[Math.min(served++, previews.length - 1)] };
    if (/\/(material|drum)-prices/.test(p)) return answer(call);
    return { body: {} };
  });
  restore = dom.restore;
  const page = await mount(<CostPreviewAndFinish token="t" inquiryId="inq-5" actions={['costing_complete']} onAction={() => undefined} />, '/internal/costing');
  await page.waitFor(() => Boolean(q('cost-preview-table')), 'the figures');
  const saves = () => dom.calls.filter((c) => /\/(material|drum)-prices/.test(c.url)).map((c) => ({ path: c.url.split('/quotations/inq-5')[1], body: c.body as any }));
  const runs = () => dom.calls.filter((c) => c.url.includes('/cost-preview')).length;
  return { page, saves, runs };
}

describe('R13-14.5: a missing price entered from the quotation', { skip }, () => {
  it('Enter price: Save sends what was typed, the cost is worked out again, and the line says Not approved yet', async () => {
    const { page, saves, runs } = await open([
      preview([line(1, { PVC: MISSING, XLPE: APPROVED }, ['Missing price: PVC.'])], USER, 5000),
      preview([line(1, { PVC: waiting(), XLPE: APPROVED }, ['PVC: 2,150 USD per tonne, not approved yet.'])], USER, 5400),
    ]);
    assert.match(textOf('cost-preview-price-state-PVC'), /^Missing/);
    assert.equal(q('price-enter-XLPE'), null, 'a material with an approved price is changed in Raw Material Prices');
    assert.equal(q('cost-preview-price-state-XLPE')!.querySelector('a')!.getAttribute('href'), '/internal/costing?tab=raw_material_prices');

    await page.click(q('price-enter-PVC')!);
    assert.match(textOf('price-form-PVC'), /Applies from 14 Dec 2026\./);
    assert.equal(q('price-save-approve-PVC'), null, 'only a manager approves');
    await page.click(q('price-cancel-PVC')!);
    assert.equal(q('price-form-PVC'), null);
    assert.equal(saves().length, 0);

    await page.click(q('price-enter-PVC')!);
    for (const bad of ['', '0', '-5', 'abc', '2,150']) {
      await typeInto('Price of PVC', bad);
      await page.click(q('price-save-PVC')!);
      assert.match(q('price-form-PVC')!.querySelector('[role=alert]')!.textContent!, /above zero/, bad);
    }
    assert.equal(saves().length, 0, 'nothing sent');
    await typeInto('Price of PVC', '2150');
    await page.click(q('price-save-PVC')!);
    await page.waitFor(() => /5,400\.00/.test(textOf('cost-preview-total')), 'the new total, with no press on Calculate');
    assert.deepEqual(saves(), [{ path: '/material-prices', body: { prices: [{ materialCode: 'PVC', price: '2150', currency: 'USD', per: 'tonne', replaces: null }], approve: false } }]);
    assert.equal(runs(), 2);
    assert.equal(q('price-form-PVC'), null, 'the form closed');
    assert.match(textOf('cost-preview-price-state-PVC'), /Not approved yet.*Typed by Cara Costing/);
    assert.match(textOf('cost-preview-warnings'), /PVC: 2,150 USD per tonne, not approved yet\./);
    assert.equal(q('missing-prices'), null);
    assert.match(textOf('costing-done-note'), /not approved yet\. It counts, with an alarm\. It does not stop Costing done\./);
    assert.equal(q('price-approve-PVC'), null, 'a user does not approve');
    await page.unmount();
  });

  it('Missing prices: every material once, one Save for those filled in', async () => {
    const first = [line(1, { PVC: MISSING, MICA: { ...MISSING, state: 'EXPIRED', price: 3, currency: 'USD', per: 'kg', date: '2026-06-30' } }), line(2, { PVC: MISSING, TAPE: MISSING, CU: { ...APPROVED, state: 'LME' } })];
    const { page, saves } = await open([preview(first, USER, 5000), preview([line(1, { PVC: waiting(), MICA: waiting() }), line(2, { PVC: waiting(), TAPE: MISSING })], USER, 6000)]);
    assert.match(textOf('missing-prices'), /^Missing prices \(3\)/);
    assert.match(textOf('missing-prices'), /counts in this quotation at once, until a Costing manager approves or rejects it/);
    assert.equal(q('missing-prices-save-approve'), null);
    await page.click(q('missing-prices-save')!);
    assert.match(textOf('missing-prices'), /Enter at least one price\./);
    await typeInto('Price of MICA (list)', 'x');
    await page.click(q('missing-prices-save')!);
    assert.match(textOf('missing-prices'), /MICA: Enter a price above zero/);
    await typeInto('Price of MICA (list)', '3.5');
    await page.change(label<HTMLSelectElement>('Currency of MICA (list)') as never, 'EUR');
    await page.change(label<HTMLSelectElement>('Unit of the price of MICA (list)') as never, 'kg');
    await typeInto('Price of PVC (list)', '2150');
    await page.click(q('missing-prices-save')!);
    await page.waitFor(() => /6,000\.00/.test(textOf('cost-preview-total')), 'the new total');
    assert.deepEqual(saves()[0].body, {
      prices: [
        { materialCode: 'PVC', price: '2150', currency: 'USD', per: 'tonne', replaces: null },
        { materialCode: 'MICA', price: '3.5', currency: 'EUR', per: 'kg', replaces: null },
      ],
      approve: false,
    });
    assert.match(textOf('missing-prices'), /^Missing prices \(1\).*TAPE/);
    await page.unmount();
  });

  it('a manager: Save and approve in the line and in the list; what stayed waiting is said', async () => {
    const { page, saves } = await open(
      [preview([line(1, { PVC: MISSING, TAPE: MISSING })], MANAGER, 5000), preview([line(1, { PVC: waiting(), TAPE: MISSING })], MANAGER, 5400), preview([line(1, { PVC: waiting(), TAPE: APPROVED })], MANAGER, 5500)],
      (call) => ({ body: { saved: [], notApproved: (call.body as any).prices[0].materialCode === 'PVC' ? ['PVC already has an approved price for these days.'] : [] } })
    );
    await page.click(q('price-enter-PVC')!);
    await typeInto('Price of PVC', '2150');
    await page.click(q('price-save-approve-PVC')!);
    await page.waitFor(() => /5,400\.00/.test(textOf('cost-preview-total')), 'the new total');
    assert.match(textOf('cost-preview-price-message'), /^Saved, but not approved: PVC already has an approved price/);
    await typeInto('Price of TAPE (list)', '9');
    await page.click(q('missing-prices-save-approve')!);
    await page.waitFor(() => /5,500\.00/.test(textOf('cost-preview-total')), 'the last total');
    assert.equal(q('cost-preview-price-message'), null);
    assert.deepEqual(saves().map((s) => [s.body.prices[0].materialCode, s.body.approve]), [['PVC', true], ['TAPE', true]]);
    await page.unmount();
  });

  it('a waiting price: Approve, Reject only with a reason, and Change replaces the one on screen', async () => {
    const at = (p: CostPreviewBomPrice, total: number) => preview([line(1, { PVC: p })], MANAGER, total);
    const { page, saves } = await open([
      at(waiting(), 5400),
      at(waiting({ price: 2000, waiting: { priceId: 'price-2', typedBy: 'Cara Costing', typedAt: '' } }), 5300),
      at({ ...MISSING, note: '2,000 USD per tonne was rejected by Mona Manager: Old offer' }, 5000),
      at(waiting({ waiting: { priceId: 'price-3', typedBy: null, typedAt: '' } }), 5400),
      at({ ...waiting(), state: 'APPROVED', waiting: null }, 5401),
    ]);
    await page.click(q('price-enter-PVC')!);
    assert.equal(textOf('price-enter-PVC'), 'Change');
    assert.equal(label('Price of PVC').value, '2150', 'starts from the price on screen');
    await typeInto('Price of PVC', '2000');
    await page.click(q('price-save-PVC')!);
    await page.waitFor(() => /5,300\.00/.test(textOf('cost-preview-total')), 'the changed total');

    await page.click(q('price-reject-PVC')!);
    await page.click(q('price-reject-cancel-PVC')!);
    assert.equal(q('price-reject-form-PVC'), null);
    await page.click(q('price-reject-PVC')!);
    await page.click(q('price-reject-confirm-PVC')!);
    assert.match(textOf('price-reject-form-PVC'), /Say why the price is rejected\./);
    await typeInto('Why the price of PVC is rejected', 'Old offer');
    await page.click(q('price-reject-confirm-PVC')!);
    await page.waitFor(() => /5,000\.00/.test(textOf('cost-preview-total')), 'the total without it');
    assert.match(textOf('cost-preview-price-state-PVC'), /Missing.*was rejected by Mona Manager: Old offer/);

    await typeInto('Price of PVC (list)', '2150');
    await page.click(q('missing-prices-save')!);
    await page.waitFor(() => /5,400\.00/.test(textOf('cost-preview-total')), 'typed again');
    await page.click(q('price-approve-PVC')!);
    await page.waitFor(() => /5,401\.00/.test(textOf('cost-preview-total')), 'approved');
    assert.match(textOf('cost-preview-price-state-PVC'), /^Approved/);
    const sent = saves();
    assert.equal(sent[0].body.prices[0].replaces, 'price-1');
    assert.deepEqual(sent[1], { path: '/material-prices/price-2/decision', body: { decision: 'reject', reason: 'Old offer' } });
    assert.deepEqual(sent[3], { path: '/material-prices/price-3/decision', body: { decision: 'approve' } });
    await page.unmount();
  });

  it('a refusal is said in the server\'s words, what was typed stays, and a clash shows what is there now', async () => {
    let status = 422;
    const { page, runs } = await open(
      [preview([line(1, { PVC: MISSING })], USER, 5000), preview([line(1, { PVC: waiting({ price: 1900 }) })], USER, 5350)],
      () => ({ status, body: { error: status === 422 ? 'PVC is not in the BOM of a cable of this quotation.' : 'The price of PVC was changed by someone else a moment ago.', code: 'X' } })
    );
    await page.click(q('price-enter-PVC')!);
    await typeInto('Price of PVC', '2150');
    await page.click(q('price-save-PVC')!);
    await page.waitFor(() => /not in the BOM/.test(textOf('cost-preview-price-message')), 'the refusal');
    assert.equal(label('Price of PVC').value, '2150');
    assert.equal(runs(), 1);
    status = 409;
    await page.click(q('price-save-PVC')!);
    await page.waitFor(() => /5,350\.00/.test(textOf('cost-preview-total')), 'the other person\'s price');
    assert.match(textOf('cost-preview-price-message'), /changed by someone else/);
    await page.unmount();
  });

  it('a drum with no price: the manager enters it; a user reads that it has none', async () => {
    const drums = [{ drumCode: 'D-14', lineNumbers: [1, 2] }];
    const manager = await open([preview([line(1, { PVC: APPROVED })], { ...MANAGER, drums }, 5000), preview([line(1, { PVC: APPROVED })], MANAGER, 5275)]);
    assert.match(textOf('missing-drum-D-14'), /Drum D-14 has no price\..*Lines 1, 2/);
    await manager.page.click(q('missing-drum-save-D-14')!);
    assert.match(textOf('missing-drum-D-14'), /above zero/);
    await typeInto('Price of drum D-14', '275');
    await manager.page.click(q('missing-drum-save-D-14')!);
    await manager.page.waitFor(() => /5,275\.00/.test(textOf('cost-preview-total')), 'the total with the drum');
    assert.deepEqual(manager.saves(), [{ path: '/drum-prices', body: { drumCode: 'D-14', price: '275', currency: 'USD' } }]);
    assert.equal(q('missing-drums'), null);
    await manager.page.unmount();
    restore?.();
    const user = await open([preview([line(1, { PVC: APPROVED })], { ...USER, drums }, 5000)]);
    assert.match(textOf('missing-drum-D-14'), /has no price/);
    assert.equal(q('missing-drum-save-D-14'), null);
    await user.page.unmount();
  });

  it('after Costing done, Costing reads which typed price was rejected; before it, nothing is asked', async () => {
    const flow = (actions: string[]) => ({ inquiryId: 'inq-5', inquiryNumber: 'QUO26-00005', versionNo: 1, stage: 'SALES', events: [{ action: 'costing_complete' }], availableActions: actions }) as unknown as QuotationFlowDetail;
    const show = async (actions: string[]) => {
      const dom = installDom(costing, (call: FetchCall) => ({ body: call.url.includes('/rejected-prices') ? { notices: ['PVC price was rejected after Costing done. Calculate again.'] } : { lines: [], files: [] } }));
      restore = dom.restore;
      const page = await mount(<CostingTechnicalView token="t" flow={flow(actions)} />, '/internal/costing');
      return { page, asked: () => dom.calls.filter((c) => c.url.includes('/rejected-prices')).length };
    };
    const done = await show([]);
    await done.page.waitFor(() => Boolean(q('costing-rejected-prices')), 'the notice');
    assert.equal(textOf('costing-rejected-prices'), 'PVC price was rejected after Costing done. Calculate again.');
    await done.page.unmount();
    restore?.();
    const again = await show(['costing_complete']);
    assert.equal(again.asked(), 0);
    assert.equal(q('costing-rejected-prices'), null);
    await again.page.unmount();
  });
});
