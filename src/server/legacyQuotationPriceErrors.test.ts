import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { legacyQuotationPriceErrorResponse } from './legacyQuotationPriceErrors';

describe('legacy POST /quotations/:id/price error answers', () => {
  it('a Sales quotation already commercially approved or issued (BUSINESS_RULE_REQUIRED) is refused with 409', () => {
    const answer = legacyQuotationPriceErrorResponse({ code: 'BUSINESS_RULE_REQUIRED', message: 'This quotation is approved. Copy it to a new revision to price it again.' });
    assert.equal(answer.status, 409);
    assert.deepEqual(answer.body, { error: 'This quotation is approved. Copy it to a new revision to price it again.', code: 'BUSINESS_RULE_REQUIRED' });
  });

  it('a write-phase conflict is 409 CONFLICT', () => {
    assert.deepEqual(legacyQuotationPriceErrorResponse({ code: 'CONFLICT', message: 'changed' }), { status: 409, body: { error: 'changed', code: 'CONFLICT' } });
  });

  it('keeps the other answers: 422 not ready (with its reasons), 404, and 500 for anything else', () => {
    const notReady = legacyQuotationPriceErrorResponse({ code: 'PRICE_NOT_READY', message: 'not ready', blockingReasons: ['a'] });
    assert.equal(notReady.status, 422);
    assert.deepEqual(notReady.body, { error: 'not ready', code: 'PRICE_NOT_READY', blockingReasons: ['a'] });
    assert.deepEqual(legacyQuotationPriceErrorResponse({ code: 'NOT_FOUND', message: 'gone' }), { status: 404, body: { error: 'gone' } });
    assert.deepEqual(legacyQuotationPriceErrorResponse(new Error('boom')), { status: 500, body: { error: 'boom' } });
  });

  it("B3: a price by someone who is not the quotation's Sales owner or a Sales manager (FORBIDDEN) is 403", () => {
    const message = "Only the quotation's Sales owner or a Sales manager can price the offer.";
    assert.deepEqual(legacyQuotationPriceErrorResponse({ code: 'FORBIDDEN', message }), { status: 403, body: { error: message, code: 'FORBIDDEN' } });
  });
});
