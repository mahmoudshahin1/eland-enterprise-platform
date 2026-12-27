import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildIssuedCommercialOfferDocument, type IssuedCommercialOfferLine } from './commercialOfferDocument';
import { commercialOfferTemplateFor } from './commercialOfferTemplate';
import { applyTermsToOfferDocument } from './offerSalesTerms';
import { quotationExtrasTotal } from './salesTerms';

const line = (lineNumber: number, lineTotal: number) =>
  ({ lineNumber, itemDescription: 'Cable', moqKm: 2, quantityUom: 'KM', cuWeightKgPerKm: null, alWeightKgPerKm: null, unitSellingPrice: lineTotal / 2, lineTotal, materialNumber: null }) as IssuedCommercialOfferLine;

const base = (region: 'LOCAL' | 'EXPORT_EUROPE', incoterms = 'FOB') =>
  buildIssuedCommercialOfferDocument({
    quotationNumber: 'Q-1', versionNo: 1, currency: 'USD', issuedAt: new Date('2026-12-01T00:00:00Z'), incoterms, destination: 'Cairo',
    productsTotal: 100000, shipmentTotal: 5000, grandTotal: 105000, customerName: 'Test customer',
    template: commercialOfferTemplateFor(region), lines: [line(1, 60000), line(2, 40000)],
  });

const freight = { quotationFreight: { mode: 'AMOUNT', currency: 'USD', containers: [], total: 5000 } };
const meta = (terms: object, extra: object = {}) => ({ ...freight, salesTerms: terms, ...extra });
const term = (doc: ReturnType<typeof base>, code: string) => doc.terms.find((t) => t.code === code)!.text;
const vat10 = { quotationVat: { ratePercent: 10, source: 'GENERAL' } };

describe('offer with Sales delivery and VAT choices', () => {
  it('is the same document when nothing is chosen', () => {
    const doc = base('LOCAL');
    assert.equal(applyTermsToOfferDocument(doc, { ...freight, ...vat10 }), doc);
    assert.equal(quotationExtrasTotal(100000, freight, 'USD'), 5000);
    assert.equal(quotationExtrasTotal(100000, {}, 'USD'), null);
  });

  it('collection: no transport line, no incoterm or customs wording', () => {
    const doc = applyTermsToOfferDocument(base('LOCAL'), meta({ delivery: 'COLLECT' }));
    assert.deepEqual([doc.hideShipping, doc.grandTotal, doc.incoterms, doc.grandTotalLabel], [true, 100000, null, 'Grand Total']);
    const words = doc.terms.map((t) => t.text).join(' ');
    assert.doesNotMatch(words, /incoterm|customs|FOB/i);
    assert.match(term(doc, 'DELIVERY'), /collected/);
  });

  it('transport inside the price, on its own line, and with VAT', () => {
    const inside = applyTermsToOfferDocument(base('LOCAL'), meta({ delivery: 'SITE_INSIDE' }));
    assert.deepEqual([inside.lines.map((l) => l.lineTotal), inside.hideShipping, inside.grandTotal], [[63000, 42000], true, 105000]);
    const added = applyTermsToOfferDocument(base('LOCAL'), meta({ delivery: 'SITE_SEPARATE', vatMode: 'ADDED' }, vat10));
    assert.deepEqual([added.shipmentTotal, added.extraRows, added.grandTotal], [5000, [{ label: 'VAT (10%)', value: 10500 }], 115500]);
    const included = applyTermsToOfferDocument(base('LOCAL'), meta({ delivery: 'SITE_SEPARATE', vatMode: 'INCLUDED' }, vat10));
    assert.deepEqual([included.productsTotal, included.shipmentTotal, included.grandTotal, included.grandTotalLabel], [110000, 5500, 115500, 'Grand Total (VAT included)']);
    assert.match(term(included, 'VAT'), /include value added tax at 10%/);
    assert.equal(quotationExtrasTotal(100000, meta({ delivery: 'SITE_SEPARATE', vatMode: 'ADDED' }, vat10), 'USD'), 15500);
  });

  it('delivery without a transport amount is never printed as free', () => {
    const doc = applyTermsToOfferDocument({ ...base('LOCAL'), shipmentTotal: 0 }, { salesTerms: { delivery: 'SITE_SEPARATE' } });
    assert.equal(doc.hideShipping, true);
    assert.match(term(doc, 'DELIVERY'), /not included/);
  });

  it('export CIF: insurance on its own row, and not priced as insured without an amount', () => {
    const insured = applyTermsToOfferDocument(base('EXPORT_EUROPE', 'CIF'), meta({ incoterm: 'CIF' }, { quotationInsurance: { amount: 500, currency: 'USD' } }));
    assert.deepEqual([insured.extraRows, insured.grandTotal, insured.incoterms], [[{ label: 'Insurance', value: 500 }], 105500, 'CIF']);
    const none = applyTermsToOfferDocument(base('EXPORT_EUROPE', 'CIF'), meta({ incoterm: 'CIF' }));
    assert.match(none.grandTotalLabel, /insurance not included/);
    assert.equal(none.grandTotal, 105000);
  });
});
