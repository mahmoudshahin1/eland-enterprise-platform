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

  it('the whole name wins over a word inside it; a short number counts only as the whole name', () => {
    const list = [row('long', 'TDS 500'), row('short', '500'), row('c2', '3000789', '16')];
    assert.equal(of('TDS 500.pdf', list), 'long');
    assert.equal(of('500.pdf', list), 'short');
    assert.equal(of('16.pdf', list), 'c2');
    assert.equal(of('sheet 500.pdf', list), null);
    assert.equal(of('TDS 4 x 16 LSHF.pdf', list), null);
    assert.equal(of('TDS 9999999 rev 2.pdf', [row('a', '1000123', '2')]), null);
  });

  it('a longer number is not its base; words, a revision and brackets around the number are fine', () => {
    const one = [row('a', '1000123', '2')];
    for (const name of ['1000123-1', '1000123_2', '1000123.5', '1000123,1000124', '1000123 - 1', '1000123\u20131', '2024-1000123', '1000123\u0301', 'TDS 1000123 and 1000123-1']) {
      assert.equal(of(`${name}.pdf`, one), null, name);
    }
    for (const name of ['TDS 1000123 rev2', 'TDS 1000123 rev 2', '(1000123) final', '1000123(2)', 'TDS - 1000123 - final']) assert.equal(of(`${name}.pdf`, one), 'a', name);
    assert.equal(of('1000123-1.pdf', [row('a', '1000123'), row('b', '1000123-1')]), 'b');
    assert.equal(of('TDS 1000123-1 rev2.pdf', [row('a', '1000123'), row('b', '1000123-1')]), 'b');
  });

  it('every row of the batch counts: a decided row is not replaced by a waiting one with a shorter number', () => {
    const list = [row('a', 'AB9000'), { ...row('b', 'AB9000-1'), status: 'APPROVED_APPLIED' }];
    for (const name of ['AB9000-1 rev2.pdf', 'AB9000-1.pdf']) {
      const match = matchTdsFile(name, list);
      assert.deepEqual([match.rowId, /AB9000-1, which is already decided/.test(match.why ?? '')], [null, true], name);
    }
    const two = [row('x', '1000123'), { ...row('y', '2000456'), status: 'REJECTED' }];
    assert.match(matchTdsFile('1000123 and 2000456.pdf', two).why ?? '', /more than one cable/);
    assert.equal(of('2000456 replaces 1000123.pdf', two), null);
    assert.equal(of('1000123.pdf', two), 'x');
  });

  it('a number of another cable in the Cable Master leaves it unmatched; the matched cable\'s own numbers do not', () => {
    const one = [row('a', '1000123', 'C2-000055')];
    const master = [{ materialNumber: '7000001', itemCode: 'C2-700001' }, { materialNumber: '1000123', itemCode: 'IC-000123' }];
    assert.equal(matchTdsFile('7000001 replaced by 1000123.pdf', one, master).rowId, null);
    assert.match(matchTdsFile('1000123 C2-700001.pdf', one, master).why ?? '', /another cable \(7000001\)/);
    assert.equal(matchTdsFile('1000123 C2-000055 IC-000123.pdf', one, master).rowId, 'a');
    assert.equal(matchTdsFile('TDS 1000123 2025.pdf', one, master).rowId, 'a');
  });

  it('two possible cables, or none, is not matched and says why', () => {
    assert.match(matchTdsFile('1000123 and 2000456.pdf', rows).why ?? '', /more than one cable: 1000123, 2000456/);
    assert.match(matchTdsFile('same.pdf', [row('a', '1', 'SAME'), row('b', '2', 'SAME')]).why ?? '', /more than one cable: 1, 2/);
    assert.match(matchTdsFile('nothing.pdf', rows).why ?? '', /No Material No\. or C2 No\./);
    assert.equal(matchTdsFile('1000123.pdf', rows).why, null);
  });

  const one = [row('a', '1000123')];

  it('invisible characters are dropped before matching, so they hide no longer number', () => {
    for (const mark of ['\u200E', '\u200B', '\u00AD', '\u200F', '\uFEFF']) {
      assert.equal(of(`1000123${mark}-1.pdf`, one), null);
      assert.equal(of(`1000123${mark}1.pdf`, one), null);
      assert.equal(of(`1000${mark}123.pdf`, one), 'a');
    }
  });

  it('a long number after rev, v or issue is a cable number; a short one is a revision', () => {
    const two = [row('a', '1000123'), row('b', '2000456')];
    for (const name of ['1000123 rev 2000456', '1000123 v2000456', '1000123 issue 2000456', '1000123 version 2000456']) {
      assert.equal(of(`${name}.pdf`, two), null, name);
      assert.equal(matchTdsFile(`${name}.pdf`, one, [{ materialNumber: '2000456', itemCode: null }]).rowId, null, name);
    }
    assert.equal(of('1000123 rev 2.pdf', [row('a', '1000123'), row('b', '3000789', '2')]), 'a');
  });

  it('another long number, a joining mark or a single letter after a dash leaves it unmatched; a date and a copy mark do not', () => {
    for (const name of ['1000123 2000456', 'TDS 1000123 555555', '1000123+1', '1000123~2', '1000123 & 1000124', '1000123\u00B71', '1000123-A', 'A-1000123', '1000123 (100)']) {
      assert.equal(of(`${name}.pdf`, name === '1000123 (100)' ? [row('a', '1000123'), row('b', '3000789', '100')] : one), null, name);
    }
    const master = [{ materialNumber: '9', itemCode: '1' }, { materialNumber: '8', itemCode: '2' }];
    for (const name of ['1000123', 'TDS 1000123 rev2', 'TDS_1000123_final', '1000123 (1)', '1000123 4x16', '1000123_rev2', 'TDS-1000123-Rev.02', '1000123 copy (2)', '1000123 - Copy (99)', '1000123 2026-12-01', 'TDS 1000123 20261201']) {
      assert.equal(matchTdsFile(`${name}.pdf`, one, master).rowId, 'a', name);
    }
  });

  it('a file is matched against 2000 rows without building an expression for every number', () => {
    // Numbers no other test uses, so nothing is already compiled. Building them all takes many seconds; the limit is far above what is needed.
    const big = Array.from({ length: 2000 }, (_, i) => row(`r${i}`, String(8_100_000 + i), `C2-${610_000 + i}`));
    const master = big.map((r) => ({ materialNumber: r.materialNumber, itemCode: r.c2No }));
    const started = performance.now();
    assert.equal(matchTdsFile('TDS 8101999 rev2.pdf', big, master).rowId, 'r1999');
    assert.equal(matchTdsFile('datasheet.pdf', big, master).rowId, null);
    const took = performance.now() - started;
    assert.ok(took < 2000, `${Math.round(took)} ms`);
  });
});
