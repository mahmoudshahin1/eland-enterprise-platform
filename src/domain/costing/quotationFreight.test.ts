import assert from 'node:assert/strict';
import { offerFreight, offerTotalWithFreight } from '../../components/cable-configurator/v2/components/quotationSectionSteps';
import { describe, it } from 'node:test';
import { checkFreightInput, costPreviewFreight, countContainers, quotationFreightTotal, QUOTATION_FREIGHT_META_KEY } from './quotationFreight';
import { offerDocumentShipmentTotal } from '../commercialOfferDocument';
import { resolveInquiryCommercialTotals, salesQuotationTotals } from '../inquiryGrandTotal';

const plan = [{ type: '40HQ', count: 2 }, { type: '20STD', count: 1 }];
const meta = (over: Record<string, unknown> = {}) => ({
  [QUOTATION_FREIGHT_META_KEY]: { mode: 'CONTAINERS', currency: 'USD', containers: plan.map((c) => ({ ...c, rate: c.type === '40HQ' ? 1500.25 : 900 })), total: 3900.5, inquiryId: 'q1', enteredBy: 'C', enteredAt: '2026-12-26T00:00:00Z', ...over },
});
const view = (metadata: unknown, over = {}) => costPreviewFreight({ metadata, inquiryId: 'q1', currency: 'USD', containers: plan, planStale: false, knownRates: {}, insideCables: false, ...over });

describe('the freight of a quotation', () => {
  it('entered in LE, it is still the freight when the quotation is written EGP; in USD it is not', () => {
    assert.deepEqual([quotationFreightTotal(meta({ currency: 'LE' }), 'EGP'), quotationFreightTotal(meta({ currency: 'LE' }), 'USD')], [3900.5, null]);
  });

  it('is containers x rate, one amount, or none', () => {
    assert.deepEqual(countContainers([{ typeCode: '40HQ' }, { typeCode: '20STD' }, { typeCode: '40HQ' }]), plan);
    const byRate = checkFreightInput({ mode: 'CONTAINERS', rates: { '40HQ': '1500.25', '20STD': '900' } }, plan);
    assert.ok(byRate.ok && byRate.freight?.total === 3900.5);
    const one = checkFreightInput({ mode: 'AMOUNT', amount: '750' }, []);
    assert.ok(one.ok && one.freight?.total === 750);
    const none = checkFreightInput({ mode: 'NONE' }, plan);
    assert.ok(none.ok && none.freight?.total === 0);
  });
  it('refuses a missing rate, a wrong number and rates without a plan', () => {
    for (const [body, containers, words] of [
      [{ mode: 'CONTAINERS', rates: { '40HQ': '1500' } }, plan, /one 20STD/],
      [{ mode: 'AMOUNT', amount: '1,500' }, plan, /above zero/],
      [{ mode: 'AMOUNT', amount: 0 }, plan, /above zero/],
      [{ mode: 'CONTAINERS', rates: {} }, [], /no container plan/],
      [{}, plan, /how the freight/],
    ] as const) {
      const r = checkFreightInput(body, containers);
      assert.ok(r.ok === false);
      assert.match(r.error, words);
    }
  });
  it('not entered is not known, never 0', () => {
    assert.deepEqual([view({}).total, view(null).entered], [null, null]);
    assert.match(view({}).note!, /not known yet/);
    assert.deepEqual([view(meta()).total, view(meta()).note], [3900.5, null]);
    assert.equal(view(meta({ mode: 'NONE', total: 0, containers: [] })).total, 0);
  });
  it('says when the containers, the version or the currency changed, and takes no second freight', () => {
    assert.match(view(meta(), { containers: [{ type: '40HQ', count: 3 }] }).note!, /containers changed/);
    assert.match(view(meta(), { inquiryId: 'q2' }).note!, /earlier version/);
    assert.deepEqual([view(meta(), { currency: 'EUR' }).total, view(meta(), { currency: 'EUR' }).entered], [null, null]);
    assert.match(view(meta(), { planStale: true }).note!, /out of date/);
    assert.deepEqual([view(meta(), { insideCables: true }).canEnter, view(meta(), { insideCables: true }).total], [false, null]);
  });
  it('reaches the offer and the Sales totals once', () => {
    assert.equal(offerDocumentShipmentTotal(null, meta(), 'USD'), 3900.5);
    assert.equal(offerDocumentShipmentTotal('0', meta(), 'USD'), 3900.5, 'an offer with no shipment of its own');
    assert.equal(offerDocumentShipmentTotal('0', meta(), 'USD', true), 0, 'the freight is inside the cable prices');
    assert.equal(offerDocumentShipmentTotal('2800', meta(), 'USD'), 2800, 'the shipment of the offer is not added to');
    assert.equal(offerDocumentShipmentTotal(null, meta(), 'EUR'), 0);
    const estimated = resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '40HQ', destination: 'Cairo' });
    const totals = salesQuotationTotals(estimated, meta(), 'USD');
    assert.deepEqual([totals.freightTotal, totals.grandTotal], [3900.5, 4900.5]);
    assert.equal(salesQuotationTotals(estimated, {}, 'USD').grandTotal, 1000);
    const priced = { sellingPrice: '1000.10', currency: 'USD', inquiry: { commercialMetadata: meta() } };
    assert.deepEqual([offerFreight(priced), offerTotalWithFreight(priced), offerTotalWithFreight({ ...priced, sellingPrice: null }), offerTotalWithFreight({ sellingPrice: 5 })], [3900.5, 4900.6, null, 5]);
    assert.equal(quotationFreightTotal({ [QUOTATION_FREIGHT_META_KEY]: { mode: 'AMOUNT', total: 'x' } }), null);
  });
});
