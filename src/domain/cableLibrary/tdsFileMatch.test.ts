import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { matchTdsFile, type TdsMatchRow } from './tdsFileMatch';

const row = (id: string, materialNumber: string, c2No: string | null = null): TdsMatchRow => ({ id, materialNumber, c2No });
const rows = [row('a', '1000123', 'C2-55'), row('b', '2000456', 'C2 77'), row('c', 'AB_900', null)];
const of = (name: string, list = rows) => matchTdsFile(name, list).rowId;

describe('R13-14.2 matching a TDS file name to a cable', () => {
  it('the Material No. or the C2 No. as the whole name matches; another name does not', () => {
    assert.equal(of('1000123.pdf'), 'a');
    assert.equal(of('C2-55.PDF'), 'a');
    assert.equal(of('datasheet.pdf'), null);
  });

  it('letter case, outer spaces, and spaces, underscores and dashes are read alike; other marks are not', () => {
    assert.equal(of('  ab-900 .pdf'), 'c');
    assert.equal(of('c2_77.pdf'), 'b');
    assert.equal(of('AB.900.pdf'), null);
  });

  it('a whole word inside the name matches; a part of a number never does', () => {
    assert.equal(of('TDS 1000123 rev2.pdf'), 'a');
    assert.equal(of('TDS_1000123.pdf'), 'a');
    assert.equal(of('TDS 10001234.pdf'), null);
    assert.equal(of('X1000123.pdf'), null);
    assert.equal(of('100012.pdf'), null);
    assert.equal(of('TDS 1000123.pdf', [row('x', '100012')]), null);
  });

  it('the whole name wins over a word inside it', () => {
    const list = [row('long', 'TDS 500'), row('short', '500')];
    assert.equal(of('TDS 500.pdf', list), 'long');
    assert.equal(of('sheet 500.pdf', list), 'short');
  });

  it('two possible cables, or none, is not matched and says why', () => {
    assert.match(matchTdsFile('1000123 and 2000456.pdf', rows).why ?? '', /more than one cable: 1000123, 2000456/);
    assert.match(matchTdsFile('same.pdf', [row('a', '1', 'SAME'), row('b', '2', 'SAME')]).why ?? '', /more than one cable: 1, 2/);
    assert.match(matchTdsFile('nothing.pdf', rows).why ?? '', /No Material No\. or C2 No\./);
    assert.equal(matchTdsFile('1000123.pdf', rows).why, null);
  });
});
