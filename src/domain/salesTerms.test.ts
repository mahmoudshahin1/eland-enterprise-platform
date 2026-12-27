import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NO_SALES_TERMS, allocate, applySalesTerms, readSalesTerms, vatRate, type SalesTerms, type TermsInput, missingCarriageWarnings } from './salesTerms';
import { staffPriceWarnings, vipQuotationPriceWarnings } from './vipPriceWarnings';

const run = (terms: Partial<SalesTerms>, over: Partial<TermsInput> = {}) =>
  applySalesTerms({ marketRegion: 'LOCAL', terms: { ...NO_SALES_TERMS, ...terms }, lineTotals: [60000, 40000], transport: 5000, insurance: null, vatRatePercent: null, ...over });

describe('delivery and VAT choices', () => {
  it('changes nothing when nothing is chosen', () => {
    for (const region of ['LOCAL', 'EXPORT_EUROPE', null]) {
      const r = run({}, { marketRegion: region });
      assert.deepEqual([r.lineTotals, r.transportLine, r.vat, r.grandTotal], [[60000, 40000], 5000, null, 105000]);
    }
    assert.deepEqual(readSalesTerms({}), NO_SALES_TERMS);
  });

  it('collection charges no transport and shows no line', () => {
    const r = run({ delivery: 'COLLECT' });
    assert.deepEqual([r.transportLine, r.grandTotal, r.reminders], [null, 100000, []]);
  });

  it('delivery on its own line, or inside the price, comes to the same total', () => {
    assert.deepEqual([run({ delivery: 'SITE_SEPARATE' }).transportLine, run({ delivery: 'SITE_SEPARATE' }).grandTotal], [5000, 105000]);
    const inside = run({ delivery: 'SITE_INSIDE' });
    assert.deepEqual([inside.lineTotals, inside.transportLine, inside.transportInside, inside.grandTotal], [[63000, 42000], null, true, 105000]);
  });

  it('spreads an amount that does not divide evenly to the exact total', () => {
    const r = run({ delivery: 'SITE_INSIDE' }, { lineTotals: [100, 100, 100], transport: 100 });
    assert.deepEqual(r.lineTotals, [133.34, 133.33, 133.33]);
    assert.equal(r.grandTotal, 400);
    assert.equal(allocate(0.05, [1, 1, 1]).reduce((a, n) => a + Math.round(n * 100), 0), 5);
  });

  it('never reads a missing transport amount as free delivery', () => {
    const r = run({ delivery: 'SITE_SEPARATE' }, { transport: null });
    assert.equal(r.transportLine, null);
    assert.match(r.reminders.join(), /Enter the transport amount/);
  });

  it('VAT added, included, at 0, without a rate and without a choice', () => {
    const added = run({ delivery: 'SITE_SEPARATE', vatMode: 'ADDED' }, { vatRatePercent: 10 });
    assert.deepEqual([added.transportLine, added.vat?.amount, added.grandTotal], [5000, 10500, 115500]);
    const incl = run({ delivery: 'SITE_SEPARATE', vatMode: 'INCLUDED' }, { vatRatePercent: 10 });
    assert.deepEqual([incl.lineTotals, incl.transportLine, incl.grandTotal], [[66000, 44000], 5500, 115500]);
    assert.equal(run({ vatMode: 'ADDED' }, { vatRatePercent: 0 }).vat?.amount, 0);
    assert.equal(run({ vatMode: 'ADDED' }).vat, null);
    const none = run({}, { vatRatePercent: 10 });
    assert.equal(none.vat, null);
    assert.match(none.reminders.join(), /VAT/);
    assert.deepEqual([vatRate(''), vatRate(null), vatRate(0), vatRate('14')], [null, null, 0, 14]);
  });

  it('export: EXW drops transport, CFR and FOB carry it, CIF adds insurance, no VAT', () => {
    const exp = (incoterm: string, over: Partial<TermsInput> = {}) => run({ incoterm, vatMode: 'ADDED' }, { marketRegion: 'EXPORT_EUROPE', vatRatePercent: 10, ...over });
    assert.equal(exp('EXW').grandTotal, 100000);
    assert.equal(exp('CFR').grandTotal, 105000);
    assert.equal(exp('FOB').grandTotal, 105000);
    assert.match(exp('FOB', { transport: null }).reminders.join(), /transport amount/);
    const cif = exp('CIF', { insurance: 500 });
    assert.deepEqual([cif.transportLine, cif.insuranceLine, cif.vat, cif.grandTotal], [5000, 500, null, 105500]);
    assert.match(exp('CIF').reminders.join(), /insurance/);
    assert.equal(exp('CIF').insuranceLine, null);
  });
});

it('a price still waiting for its transport or insurance says so, and collection does not', () => {
  const warn = (salesTerms: object, extra: object = {}) => missingCarriageWarnings({ salesTerms, ...extra }, 'USD');
  assert.deepEqual(warn({ delivery: 'COLLECT' }), []);
  assert.deepEqual(warn({ incoterm: 'EXW' }), []);
  assert.deepEqual(warn({ delivery: 'SITE_SEPARATE' }), ['The transport amount is not in this price yet.']);
  assert.equal(warn({ incoterm: 'CIF' }).length, 2);
  assert.deepEqual(warn({ delivery: 'SITE_SEPARATE' }, { quotationFreight: { mode: 'AMOUNT', total: 100, currency: 'USD' } }), []);
});

describe('what staff read about a price with a gap, and the VIP customer does not', () => {
  const inquiry = { commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', salesTerms: { delivery: 'SITE_SEPARATE' } } };
  const quotation = { currency: 'USD', inquiry, lines: [{ lineNumber: 1, sellingPrice: 100, alarmCodes: ['DRUM_PRICE_MISSING', 'FX_NOT_CONFIGURED'] }] };

  it('the drum, the rate and the transport are said to staff', () => {
    assert.deepEqual(staffPriceWarnings(quotation), [
      'An exchange rate is missing: part of the cost is not in this price.',
      'A drum has no price: the drums are not fully in this price.',
      'The transport amount is not in this price yet.',
    ]);
  });

  it('the VIP customer reads none of them (the owner, 24 December)', () => {
    assert.deepEqual(vipQuotationPriceWarnings(quotation), []);
  });
});
