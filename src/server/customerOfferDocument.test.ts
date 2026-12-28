import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { projectV2QuotationForCustomer } from './commercialProjection';
import { resolveCommercialOfferDisplayDocument } from '../domain/commercialOfferDocument';

const snapshot = {
  quotationNumber: 'QUO26-00001', versionNo: 1, currency: 'USD', draft: false,
  keptSalesPriceTerms: { salesMarginPercent: 12 },
  customer: { customerName: 'Customer Co', contactPerson: 'Buyer One', customerReference: null, quotationOwner: null },
  lines: [{ lineNumber: 1, itemDescription: 'Cable', lineTotal: 10, materialCost: 7 }],
};
const quotation = { id: 'q1', quotationNumber: 'QUO26-00001', versionNo: 1, issuedAt: '2026-12-01T00:00:00Z', commercialOfferSnapshot: snapshot, lines: [] };
const inquiry = { id: 'i1', inquiryNumber: 'INQ26-00001', contactPerson: 'Buyer One', quotationOwner: 'Buyer One', lines: [] };

describe('the offer a customer reads on screen', () => {
  it('is the stored offer once issued: not a draft, and without the internal figures', () => {
    const read = projectV2QuotationForCustomer(quotation, true)!;
    const shown = resolveCommercialOfferDisplayDocument({ inquiry: inquiry as never, quotation: read as never });
    assert.equal(shown.source, 'ISSUED_SNAPSHOT');
    assert.equal(shown.document.draft, false);
    assert.equal(shown.document.quotationNumber, 'QUO26-00001');
    assert.doesNotMatch(JSON.stringify(read), /salesMarginPercent|materialCost|keptSalesPriceTerms/);
  });

  it('is not sent before issue', () => {
    assert.equal(projectV2QuotationForCustomer({ ...quotation, issuedAt: null }, true)!.commercialOfferSnapshot, null);
  });

  it('does not print the customer contact as our sender on a draft', () => {
    const shown = resolveCommercialOfferDisplayDocument({ inquiry: inquiry as never, quotation: null });
    assert.equal(shown.document.customer.quotationOwner, null);
    assert.notEqual(shown.document.from?.name, 'Buyer One');
  });
});
