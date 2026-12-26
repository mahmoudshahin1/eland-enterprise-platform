import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { csvSafeText } from './csvCell';

describe('A text in a CSV file is never a formula', () => {
  it('puts a quote mark in front of what a spreadsheet would run', () => {
    for (const text of ['=HYPERLINK("http://x")', '+cmd|calc', '-2+3+cmd', '@SUM(A1)', '\t=1+1']) assert.equal(csvSafeText(text), `'${text}`);
  });
  it('leaves numbers, dashes and ordinary text as they are', () => {
    for (const text of ['-5', '+20 100', '-12.5%', '-', 'NYY 4x70', '', 'a=b']) assert.equal(csvSafeText(text), text);
    assert.equal(csvSafeText(-5), '-5');
    assert.equal(csvSafeText(null), '');
  });
});
