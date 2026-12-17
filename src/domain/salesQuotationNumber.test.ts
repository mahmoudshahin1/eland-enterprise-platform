import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  inquiryNumberSequenceFor,
  isQuotationNumberSpace,
  isSalesQuotationRecord,
  legacyInquiryNumbers,
  looksLikeRecordNumber,
  parseStandardNumber,
  quotationNumberForLegacy,
  recordNoun,
  recordNumberLabel,
  SALES_REGISTER_TITLE,
  sequenceCounterCode,
  splitVersionedNumber,
  versionStoredNumber,
} from './salesQuotationNumber';

describe('Sales quotation numbers (item 6)', () => {
  const sales = { inquiryProcessSource: 'CREATED_BY_SALES' };
  const vip = { inquiryProcessSource: 'CUSTOMER_OVERRIDE', inquiryProcessCode: 'VIP_FAST_TRACK' };

  it('a Sales quotation is numbered from QUO_SALES, a customer inquiry from INQ_COMMERCIAL', () => {
    assert.equal(isSalesQuotationRecord(sales), true);
    assert.equal(isSalesQuotationRecord(vip), false);
    assert.equal(isSalesQuotationRecord(null), false);
    assert.equal(inquiryNumberSequenceFor(sales), 'QUO_SALES');
    assert.equal(inquiryNumberSequenceFor(vip), 'INQ_COMMERCIAL');
    assert.equal(inquiryNumberSequenceFor(undefined), 'INQ_COMMERCIAL');
  });

  it('QUO_SALES draws from the commercial offer counter, so the two never hand out the same serial', () => {
    assert.equal(sequenceCounterCode('QUO_SALES'), 'QUO_COMMERCIAL');
    assert.equal(sequenceCounterCode('quo_sales'), 'QUO_COMMERCIAL');
    assert.equal(sequenceCounterCode('QUO_COMMERCIAL'), 'QUO_COMMERCIAL');
    assert.equal(sequenceCounterCode('INQ_COMMERCIAL'), 'INQ_COMMERCIAL');
    assert.equal(isQuotationNumberSpace('QUO_SALES'), true);
    assert.equal(isQuotationNumberSpace('QUO_COMMERCIAL'), true);
    assert.equal(isQuotationNumberSpace('INQ_COMMERCIAL'), false);
  });

  it('the record word follows the record type', () => {
    assert.equal(recordNoun(sales), 'Quotation');
    assert.equal(recordNoun(vip), 'Inquiry');
  });

  it('versions keep the first number with -Vn', () => {
    assert.equal(versionStoredNumber('QUO26-00019', 1), 'QUO26-00019');
    assert.equal(versionStoredNumber('QUO26-00019', null), 'QUO26-00019');
    assert.equal(versionStoredNumber('QUO26-00019', 3), 'QUO26-00019-V3');
    assert.deepEqual(splitVersionedNumber('INQ26-00019-V3'), { first: 'INQ26-00019', versionNo: 3 });
    assert.deepEqual(splitVersionedNumber('INQ26-00019'), { first: 'INQ26-00019', versionNo: null });
  });

  it('an old INQ number maps to the same serial under QUO; VIP numbers do not parse', () => {
    assert.deepEqual(parseStandardNumber('INQ26-00019'), { prefix: 'INQ', yy: '26', digits: '00019', serial: 19 });
    assert.equal(quotationNumberForLegacy('INQ26-00019'), 'QUO26-00019');
    assert.equal(quotationNumberForLegacy('INQ-26-12-000001'), null);
    assert.equal(parseStandardNumber('INQ26-00019-V2'), null);
  });

  it('old numbers are read from the metadata; only number-like text is looked up', () => {
    assert.deepEqual(legacyInquiryNumbers({ legacyInquiryNumbers: ['INQ26-00019-V2', 'INQ26-00019', 7] }), ['INQ26-00019-V2', 'INQ26-00019']);
    assert.deepEqual(legacyInquiryNumbers({}), []);
    assert.equal(looksLikeRecordNumber('INQ26-00019'), true);
    assert.equal(looksLikeRecordNumber('INQ26-00019-V2'), true);
    assert.equal(looksLikeRecordNumber('cmxqnn5gt004k7dxrz49gdnfw'), false);
    assert.equal(looksLikeRecordNumber('Cairo Metro'), false);
  });

  it('names the record by its type: Quotation for Sales, Inquiry for a customer (VIP) inquiry', () => {
    assert.equal(recordNoun(sales), 'Quotation');
    assert.equal(recordNoun(vip), 'Inquiry');
    assert.equal(recordNumberLabel(sales), 'Quotation No.');
    assert.equal(recordNumberLabel(vip), 'Inquiry No.');
    assert.match(SALES_REGISTER_TITLE, /^Quotations/);
  });
});
