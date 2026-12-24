import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { asImportCell, cellFault, cellNumber, cellText, isBlankCell, type ImportCell } from './importCells';

const num = (value: number, text = String(value)): ImportCell => ({ value, text });

describe('R13-14.1 reading a workbook cell (pure rules)', () => {
  it('a number cell gives its real value, not the displayed text', () => {
    assert.deepEqual(cellNumber(num(1234.5, '1,235')), { ok: true, value: 1234.5 });
    assert.deepEqual(cellNumber(num(0.004, '0.00')), { ok: true, value: 0.004 });
    assert.equal(cellText(num(24.36, '24.4')), '24.36');
    assert.equal(cellText(num(0.1 + 0.2, '0.3')), '0.3');
    assert.equal(cellText(num(100000000, '1E+08')), '100000000');
  });

  it('a number shown with leading zeros keeps them as text; another format does not', () => {
    assert.equal(cellText(num(1234, '001234')), '001234');
    assert.equal(cellText(num(1234, '1,234')), '1234');
    assert.equal(cellText(num(0.5, '01')), '0.5', 'shown text that is another value is not used');
  });

  it('text cells are trimmed and their inner spaces collapsed; plain strings are accepted', () => {
    assert.equal(cellText('  Cu /   XLPE '), 'Cu / XLPE');
    assert.equal(cellText(undefined), '');
    assert.deepEqual(asImportCell(5), { value: 5, text: '5' });
  });

  it('a number typed as text is read when it can be read one way only', () => {
    for (const [s, v] of [['1.5', 1.5], ['1,5', 1.5], ['1200,0', 1200], ['1,234.5', 1234.5], ['1.234,5', 1234.5], ['1,234,567', 1234567], ['0,123', 0.123], ['1.234', 1.234], ['1234,567', 1234.567]] as const) {
      assert.deepEqual(cellNumber(s), { ok: true, value: v }, s);
    }
    assert.deepEqual(cellNumber(''), { ok: true, value: null });
  });

  it('an ambiguous or unreadable number is refused, never guessed', () => {
    for (const s of ['1,234', '12,000', '100,500']) {
      const r = cellNumber(s);
      assert.ok(r.ok === false && r.ambiguous && /two ways.*number in Excel/.test(r.reason), s);
    }
    for (const s of ['abc', '24 mm', '1.234.567', '1,23,4', '12,34.5', '1.', '1 234']) {
      const r = cellNumber(s);
      assert.ok(r.ok === false && !r.ambiguous && /is not a number/.test(r.reason), s);
    }
    assert.equal(cellNumber({ value: true, text: 'TRUE' }).ok, false);
  });

  it('an Excel error and a formula with no saved result are faults, never empty cells', () => {
    const error: ImportCell = { value: null, text: '#N/A', error: true };
    const formula: ImportCell = { value: null, text: '', formulaWithoutValue: true };
    assert.match(cellFault(error) ?? '', /Excel error #N\/A/);
    assert.match(cellFault(formula) ?? '', /no saved result/);
    assert.equal(isBlankCell(error) || isBlankCell(formula), false);
    assert.equal(cellNumber(error).ok, false);
    assert.equal(cellFault(''), null);
    assert.equal(isBlankCell(' '), true);
  });
});
