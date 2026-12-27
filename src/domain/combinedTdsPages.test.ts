import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { numberWordsOf, planCombinedTds } from './combinedTdsPages';

const line = (n: number, materialNumber: string | null, otherNumbers: string[] = []) => ({ lineId: `l${n}`, lineNumber: n, materialNumber, otherNumbers });
const lines = [line(1, '98100001'), line(2, '98100002'), line(3, '98100003')];
const sheet = (no: string) => `TECHNICAL DATA SHEET\nMaterial No. ${no}\nCu / XLPE / PVC 0.6/1 kV`;
const spans = (p: ReturnType<typeof planCombinedTds>) => p.ranges.map((r) => [r.lineNumber, r.from, r.to]);

describe('pages of a combined TDS by the numbers on them', () => {
  it('another order than the lines, one to three pages each: every cable gets its own pages', () => {
    const plan = planCombinedTds([sheet('98100003'), sheet('98100001'), 'Page 2 of 2', sheet('98100002'), sheet('98100002'), sheet('98100002')], lines);
    assert.equal(plan.basis, 'TEXT');
    assert.deepEqual(spans(plan), [[1, 2, 3], [2, 4, 6], [3, 1, 1]]);
    assert.deepEqual(plan.continued, [3]);
    assert.deepEqual(plan.unplaced, []);
  });

  it('a cable that is not on the quotation keeps its pages, the one after it included; a cover belongs to nobody', () => {
    const plan = planCombinedTds(['Offer cover', sheet('98100001'), sheet('98199999'), 'Page 2 of 2', sheet('98100002'), sheet('98100003')], lines);
    assert.deepEqual(spans(plan), [[1, 2, 2], [2, 5, 5], [3, 6, 6]]);
    assert.deepEqual(plan.otherPages, [{ page: 1, number: null }, { page: 3, number: '98199999' }, { page: 4, number: null }]);
  });

  it('a number of the Cable Master without a label is another cable too', () => {
    const plan = planCombinedTds([sheet('98100001'), 'DATA SHEET 77000001'], lines, ['77000001']);
    assert.deepEqual(plan.otherPages, [{ page: 2, number: '77000001' }]);
  });

  it('a missing cable, pages apart, two cables on a page and a line without a number are left with the reason, never guessed', () => {
    const apart = planCombinedTds([sheet('98100001'), sheet('98100002'), sheet('98100001')], lines);
    assert.deepEqual(spans(apart), [[2, 2, 2]]);
    assert.deepEqual(apart.unplaced.map((u) => u.why), ['Its pages are not together: 1, 3.', 'No page names 98100003.']);
    const both = planCombinedTds([`${sheet('98100001')}\n98100002`, sheet('98100003')], [...lines, line(4, null)]);
    assert.deepEqual(spans(both), [[3, 2, 2]]);
    assert.deepEqual(both.unplaced.map((u) => u.why), ['Page 1 names more than one cable.', 'Page 1 names more than one cable.', 'The line has no material number.']);
  });

  it('a longer number is not its base; the item code counts; two lines of one cable share its pages', () => {
    assert.deepEqual(spans(planCombinedTds([sheet('98100001-1')], [lines[0]])), []);
    assert.deepEqual(spans(planCombinedTds(['Item IC-000123'], [line(1, '98100001', ['IC-000123'])])), [[1, 1, 1]]);
    assert.deepEqual(spans(planCombinedTds([sheet('98100001')], [lines[0], line(2, '98100001')])), [[1, 1, 1], [2, 1, 1]]);
  });

  it('a short number counts only after its label', () => {
    assert.deepEqual(spans(planCombinedTds(['Material No: 500', 'size 501'], [line(1, '500'), line(2, '501')])), [[1, 1, 2]]);
  });

  it('no number on any page: two pages per cable in line order, marked as not checked', () => {
    const plan = planCombinedTds(['', '', '', '', '', ''], lines);
    assert.equal(plan.basis, 'ORDER');
    assert.deepEqual(spans(plan), [[1, 1, 2], [2, 3, 4], [3, 5, 6]]);
  });

  it('the words to look up are the long ones with a digit', () => {
    assert.deepEqual(numberWordsOf('Cable 98100001, IEC 60502-1. sheath'), ['98100001', '60502-1']);
  });
});
