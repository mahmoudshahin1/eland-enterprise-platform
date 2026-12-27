/**
 * Owner decision 24 Dec: the words a VIP (Eland) quotation warns with when its price was worked out with missing data.
 * Each warning is there when the data is missing and not there when it is not; no other quotation gets any.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { missingDataPriceWarnings, vipQuotationPriceWarnings } from './vipPriceWarnings';

const NO_RULE = 'No approved pricing rule: this price is the cost, with no margin.';
const NO_RATE = 'No exchange rate for EUR: amounts were converted at 1. Check before using this price.';

const line = (lineNumber: number, alarmCodes: unknown, sellingPrice: unknown = 100) => ({ lineNumber, alarmCodes, sellingPrice });
const vip = { commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK' } };
const standard = { commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW' } };

describe('price worked out with missing data: the warning words', () => {
  it('no approved pricing rule (the 0% margin fallback): the price is the cost', () => {
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', lines: [line(1, ['FALLBACK_0PCT_MARGIN'])] }), [NO_RULE]);
  });

  it('no exchange rate for the quotation currency: it names the currency', () => {
    assert.deepEqual(missingDataPriceWarnings({ currency: 'EUR', lines: [line(1, ['QUOTE_FX_NOT_CONFIGURED'])] }), [NO_RATE]);
  });

  it('both, one sentence each, whatever the number of lines that carry them', () => {
    const both = ['QUOTE_FX_NOT_CONFIGURED', 'FALLBACK_0PCT_MARGIN'];
    assert.deepEqual(missingDataPriceWarnings({ currency: 'EUR', lines: [line(1, both), line(2, both)] }), [NO_RULE, NO_RATE]);
  });

  it('when only some priced lines have no pricing rule, it names them', () => {
    const rule = ['FALLBACK_0PCT_MARGIN'];
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', lines: [line(1, []), line(2, rule)] }), [
      'No approved pricing rule (line 2): this price is the cost, with no margin.',
    ]);
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', lines: [line(3, rule), line(1, rule), line(2, [])] }), [
      'No approved pricing rule (lines 1, 3): this price is the cost, with no margin.',
    ]);
    // A line that has no price yet (it is with the Technical Office) is not counted against the others.
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', lines: [line(1, rule), line(2, null, null)] }), [NO_RULE]);
  });

  it('nothing when nothing is missing, and no other alarm is shown to the VIP', () => {
    const others = ['UNPRICED_RAW_MATERIAL', 'LME_NOT_PUBLISHED', 'ZERO_MATERIAL_COST', 'ZERO_SELLING_PRICE', 'PACKING_NOT_PRICED'];
    assert.deepEqual(missingDataPriceWarnings({ currency: 'EUR', lines: [line(1, others)] }), []);
    assert.deepEqual(missingDataPriceWarnings({ currency: 'EUR', lines: [line(1, []), line(2, undefined), line(3, 'x')] }), []);
    assert.deepEqual(missingDataPriceWarnings({ currency: 'EUR', lines: [] }), []);
    assert.deepEqual(missingDataPriceWarnings(null), []);
  });

  it('a drum without a price, a missing exchange rate or a transport not entered: the total does not look complete (27 Dec)', () => {
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', lines: [line(1, ['DRUM_PRICE_MISSING', 'FX_NOT_CONFIGURED'])] }), [
      'An exchange rate is missing: part of the cost is not in this price.',
      'A drum has no price: the drums are not fully in this price.',
    ]);
    const inquiry = { commercialMetadata: { salesTerms: { delivery: 'SITE_SEPARATE' } } };
    assert.deepEqual(missingDataPriceWarnings({ currency: 'USD', inquiry, lines: [line(1, [])] }), ['The transport amount is not in this price yet.']);
  });

  it('only a VIP (Eland) quotation gets them', () => {
    const lines = [line(1, ['FALLBACK_0PCT_MARGIN', 'QUOTE_FX_NOT_CONFIGURED'])];
    assert.deepEqual(vipQuotationPriceWarnings({ currency: 'EUR', lines, inquiry: vip }), [NO_RULE, NO_RATE]);
    assert.deepEqual(vipQuotationPriceWarnings({ currency: 'EUR', lines, inquiry: standard }), [], 'an ordinary customer gets nothing new');
    assert.deepEqual(vipQuotationPriceWarnings({ currency: 'EUR', lines, inquiry: { commercialMetadata: { inquiryProcessSource: 'CREATED_BY_SALES' } } }), []);
    assert.deepEqual(vipQuotationPriceWarnings({ currency: 'EUR', lines }), [], 'no inquiry record, no warning');
    assert.deepEqual(vipQuotationPriceWarnings(null), []);
  });
});
