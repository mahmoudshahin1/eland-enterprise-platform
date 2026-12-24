import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commercialListWording } from './commercialListWording';

describe('commercial register wording (item 6)', () => {
  it('a customer keeps the inquiry wording unchanged', () => {
    const w = commercialListWording(true);
    assert.equal(w.title, 'My Inquiries');
    assert.equal(w.newLabel, 'New Inquiry');
    assert.equal(w.openKpi, 'Open Inquiries');
    assert.equal(w.numberColumn, null);
    assert.equal(w.empty, 'No inquiries found.');
  });

  it('inside the company the register leads with Quotations and its button makes a quotation', () => {
    const w = commercialListWording(false);
    assert.equal(w.title, 'Quotations & Inquiries');
    assert.equal(w.newLabel, 'New Quotation');
    assert.equal(w.numberColumn, 'Number');
    assert.match(w.searchPlaceholder, /old INQ numbers/);
    assert.doesNotMatch(w.title + w.newLabel + w.emptyHint, /Commercial Inquir/);
  });
});
