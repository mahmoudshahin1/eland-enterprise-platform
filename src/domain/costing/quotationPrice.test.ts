import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { costPreviewWarnings } from './costPreview';
import { buildCostSheetGates } from './costSheetGates';
import {
  checkTypedDrumPrice,
  checkTypedPrices,
  notApprovedPricesOfCosting,
  notApprovedYetText,
  priceForQuotation,
  priceRejectedAfterCosting,
  quotationPriceKey,
  storedAmount,
  typedAmount,
  typedPricePeriod,
  type QuotationPriceRecord,
} from './quotationPrice';
import { ALARM_PRICE_NOT_APPROVED, isPricingAlarmApprovalRequired, pricingAlarmsFromCostGates } from '../pricingAlarms';

const DAY = new Date('2026-12-14');
const price = (over: Partial<QuotationPriceRecord>): QuotationPriceRecord => ({
  id: 'p1',
  rawMaterialCode: 'PVC-01',
  price: 2150,
  currency: 'USD',
  uom: 'MT',
  effectiveFrom: DAY,
  effectiveTo: null,
  supplier: null,
  source: null,
  priceBasis: 'PER_KG',
  workflowStatus: 'SUBMITTED',
  isCurrent: true,
  revision: 1,
  quotationKey: 'C-1|QUO-1',
  ...over,
});

describe('R13-14.5: which price counts in a quotation', () => {
  it('an approved price wins over a waiting one', () => {
    const r = priceForQuotation('pvc-01', DAY, [price({}), price({ id: 'ok', workflowStatus: 'APPROVED' as never, price: 2000, quotationKey: null })], 'C-1|QUO-1');
    assert.deepEqual([r.price, r.waiting], [2000, false]);
  });

  it('a waiting price counts in its own quotation only', () => {
    const own = priceForQuotation('PVC-01', DAY, [price({})], 'C-1|QUO-1');
    assert.deepEqual([own.code, own.price, own.currency, own.waiting], ['PRICE_VALID', 2150, 'USD', true]);
    for (const key of ['C-1|QUO-2', 'C-2|QUO-1', null, undefined]) assert.equal(priceForQuotation('PVC-01', DAY, [price({})], key).code, 'PRICE_NOT_CONFIGURED');
    assert.equal(priceForQuotation('PVC-01', DAY, [price({ quotationKey: null })], 'C-1|QUO-1').code, 'PRICE_NOT_CONFIGURED', 'typed on the prices screen');
  });

  it('a rejected, replaced, draft or later price never counts; the newest waiting one does', () => {
    for (const s of ['REJECTED', 'CANCELLED', 'DRAFT', 'EXPIRED']) assert.equal(priceForQuotation('PVC-01', DAY, [price({ workflowStatus: s as never })], 'C-1|QUO-1').waiting, false, s);
    assert.equal(priceForQuotation('PVC-01', DAY, [price({ effectiveFrom: new Date('2026-12-15') })], 'C-1|QUO-1').waiting, false);
    assert.equal(priceForQuotation('PVC-01', DAY, [price({}), price({ id: 'p2', revision: 2, price: 9, workflowStatus: 'UNDER_REVIEW' as never })], 'C-1|QUO-1').price, 9);
  });

  it('the key is the customer and the version group', () => {
    assert.equal(quotationPriceKey({ customerId: 'C-1', inquiryGroupKey: 'QUO-1', inquiryNumber: 'QUO-1-V2' }), 'C-1|QUO-1');
    assert.equal(quotationPriceKey({ customerId: 'C-1', inquiryGroupKey: null, inquiryNumber: 'INQ-9' }), 'C-1|INQ-9');
  });

  it('says the price in words', () => {
    assert.equal(notApprovedYetText('PVC', { price: 2150, currency: 'USD', uom: 'MT' }), 'PVC: 2,150 USD per tonne, not approved yet.');
    assert.equal(notApprovedYetText('PVC', { price: 1.25, currency: 'LE', uom: 'kg' }), 'PVC: 1.25 LE per kg, not approved yet.');
  });
});

describe('R13-14.5: what a person types', () => {
  it('takes a number above zero with a point, never a guess', () => {
    assert.equal(typedAmount('2150.5'), 2150.5);
    for (const bad of ['0', '-3', 'abc', '', ' ', '2,150', '1e3', null, undefined, NaN, Infinity, true]) assert.equal(typedAmount(bad), null, String(bad));
  });

  it('refuses in words', () => {
    const ok = { materialCode: 'PVC', price: '2150', currency: 'usd', per: 'tonne' };
    const error = (body: unknown) => (checkTypedPrices(body) as { error?: string }).error ?? null;
    assert.deepEqual(checkTypedPrices({ prices: [ok] }), { ok: true, prices: [{ materialCode: 'PVC', price: 2150, currency: 'USD', per: 'tonne', replaces: null }] });
    assert.match(error({ prices: [] })!, /at least one price/);
    assert.match(error(null)!, /at least one price/);
    assert.match(error({ prices: [ok, { ...ok, materialCode: 'pvc' }] })!, /twice/);
    assert.match(error({ prices: [{ ...ok, price: '-1' }] })!, /above zero for PVC/);
    assert.match(error({ prices: [{ ...ok, currency: 'XXX' }] })!, /Choose a currency/);
    assert.match(error({ prices: [{ ...ok, per: 'drum' }] })!, /per kg or per tonne/);
    assert.match((checkTypedDrumPrice({ drumCode: 'D-14', price: '0', currency: 'USD' }) as { error: string }).error, /above zero for drum D-14/);
  });

  it('per tonne is kept per kg only when the material has an approved per-kg price', () => {
    assert.deepEqual(storedAmount({ price: 2150, per: 'tonne' }, []), { price: 2150, uom: 'MT' });
    assert.deepEqual(storedAmount({ price: 2150, per: 'tonne' }, [{ uom: 'MT' }]), { price: 2150, uom: 'MT' });
    assert.deepEqual(storedAmount({ price: 2150, per: 'tonne' }, [{ uom: 'kg' }]), { price: 2.15, uom: 'kg' });
    assert.deepEqual(storedAmount({ price: 1.8, per: 'kg' }, [{ uom: 'MT' }]), { price: 1.8, uom: 'kg' });
  });

  it('applies from the costing date up to the day before the next approved price', () => {
    assert.deepEqual(typedPricePeriod(DAY, [{ effectiveFrom: new Date('2026-01-01') }]), { effectiveFrom: DAY, effectiveTo: null });
    assert.deepEqual(typedPricePeriod(DAY, [{ effectiveFrom: new Date('2027-02-01') }, { effectiveFrom: new Date('2026-12-20T10:00:00Z') }]).effectiveTo, new Date('2026-12-19'));
    assert.deepEqual(typedPricePeriod(DAY, [{ effectiveFrom: new Date('2026-12-15') }]).effectiveTo, DAY);
  });
});

describe('R13-14.5: the alarm', () => {
  it('a price not approved yet warns, needs approval at Issue and never refuses', () => {
    const message = 'PVC: 2,150 USD per tonne, not approved yet.';
    const { gates } = buildCostSheetGates({ legacyBlockingReasons: [], engineErrors: [], loadErrors: [{ code: 'PRICE_NOT_APPROVED', message, materialCode: 'PVC' }], assumedDrumPlan: false, drumPriceMissing: false });
    assert.ok(gates.some((g) => g.codes?.includes('PRICE_NOT_APPROVED')));
    assert.ok(gates.filter((g) => g.codes?.includes('PRICE_NOT_APPROVED')).every((g) => g.status === 'WARN'));
    assert.deepEqual(pricingAlarmsFromCostGates(gates), [ALARM_PRICE_NOT_APPROVED]);
    assert.equal(isPricingAlarmApprovalRequired(ALARM_PRICE_NOT_APPROVED), true);
    assert.deepEqual(costPreviewWarnings([message], gates), [message], 'said once on Costing\'s screen');
  });

  it('reads from a locked costing which prices were not approved', () => {
    const snapshot = { costSheet: { input: { materials: [{ code: 'A', priceId: 'p1', priceApproved: false }, { code: 'B', priceId: 'p2', priceApproved: true }, { code: 'CU' }] } } };
    assert.deepEqual(notApprovedPricesOfCosting(snapshot), [{ materialCode: 'A', priceId: 'p1' }]);
    for (const none of [null, undefined, {}, { costSheet: {} }]) assert.deepEqual(notApprovedPricesOfCosting(none), []);
    assert.equal(priceRejectedAfterCosting('PVC'), 'PVC price was rejected after Costing done. Calculate again.');
    assert.doesNotMatch(priceRejectedAfterCosting(null), /PVC/);
  });
});
