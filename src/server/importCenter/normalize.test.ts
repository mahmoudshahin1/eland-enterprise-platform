import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeBoolean, normalizeCode, normalizeDate, normalizeDecimal } from './normalize';

describe('Import Center Task 3: value normalization', () => {
  describe('normalizeCode', () => {
    it('renders an integer-valued number without a trailing .0', () => {
      assert.equal(normalizeCode(10000001), '10000001');
    });
    it('keeps a leading-zero text code unchanged', () => {
      assert.equal(normalizeCode('00123'), '00123');
    });
    it('trims surrounding whitespace on text codes', () => {
      assert.equal(normalizeCode('  AR01  '), 'AR01');
    });
    it('returns null for empty or missing values', () => {
      assert.equal(normalizeCode(null), null);
      assert.equal(normalizeCode(''), null);
      assert.equal(normalizeCode('   '), null);
    });
  });

  describe('normalizeDecimal', () => {
    it('rounds away floating-point noise', () => {
      assert.equal(normalizeDecimal(76.90000000000001), '76.9');
    });
    it('parses a numeric text value', () => {
      assert.equal(normalizeDecimal('151'), '151');
    });
    it('returns null for empty or non-numeric values', () => {
      assert.equal(normalizeDecimal(null), null);
      assert.equal(normalizeDecimal(''), null);
      assert.equal(normalizeDecimal('n/a'), null);
    });
    it('keeps zero as "0", not an empty string', () => {
      assert.equal(normalizeDecimal(0), '0');
    });
  });

  describe('normalizeDate', () => {
    it('passes through a well-formed ISO date', () => {
      assert.equal(normalizeDate('2025-08-12').value, '2025-08-12');
      assert.equal(normalizeDate('2025-08-12').issue, undefined);
    });
    it('converts an Excel 1900-system serial number', () => {
      assert.equal(normalizeDate(45000).value, '2023-03-15');
    });
    it('flags unparsable text as INVALID_DATE, never the string "Invalid Date"', () => {
      const result = normalizeDate('n/a');
      assert.equal(result.value, null);
      assert.equal(result.issue, 'INVALID_DATE');
    });
    it('returns no value and no issue for a blank cell', () => {
      const result = normalizeDate('');
      assert.equal(result.value, null);
      assert.equal(result.issue, undefined);
    });
    it('accepts a JS Date instance', () => {
      const result = normalizeDate(new Date(Date.UTC(2026, 9, 30)));
      assert.equal(result.value, '2026-10-30');
    });
  });

  describe('normalizeBoolean', () => {
    it('recognizes the default truthy tokens case-insensitively', () => {
      assert.equal(normalizeBoolean('Yes'), true);
      assert.equal(normalizeBoolean('YES'), true);
      assert.equal(normalizeBoolean('x'), true);
      assert.equal(normalizeBoolean('1'), true);
    });
    it('treats anything else as false, not null, when non-empty', () => {
      assert.equal(normalizeBoolean('No'), false);
      assert.equal(normalizeBoolean('blocked'), false);
    });
    it('returns null for empty or missing values', () => {
      assert.equal(normalizeBoolean(null), null);
      assert.equal(normalizeBoolean(''), null);
    });
    it('accepts a caller-supplied truthy token list', () => {
      assert.equal(normalizeBoolean('Blocked', ['blocked']), true);
    });
  });
});
