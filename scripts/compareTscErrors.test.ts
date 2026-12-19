import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compareTscCounts, countTscErrors, formatKnownErrors, parseKnownErrors } from './compareTscErrors.mjs';

const out = [
  "src/a.ts(1,2): error TS2339: Property 'x' does not exist.",
  'src/a.ts(9,9): error TS2339: again',
  'src\\win\\b.tsx(3,4): error TS2322: Windows path\r',
  '  continuation line of a message',
  'Found 3 errors.',
].join('\n');

describe('compareTscErrors', () => {
  it('counts errors per file and code, Windows paths with slashes', () => {
    assert.deepEqual([...countTscErrors(out)], [
      ['src/a.ts: error TS2339', 2],
      ['src/win/b.tsx: error TS2322', 1],
    ]);
  });

  it('writes and reads the known list', () => {
    const text = formatKnownErrors(countTscErrors(out));
    assert.equal(text, '2 src/a.ts: error TS2339\n1 src/win/b.tsx: error TS2322\n');
    assert.deepEqual(parseKnownErrors(`# comment\n${text}`), countTscErrors(out));
  });

  it('a new file or code, or a higher count, is new; fewer is fine', () => {
    const known = parseKnownErrors('2 src/a.ts: error TS2339\n1 src/gone.ts: error TS1000\n');
    const now = countTscErrors(`${out}\nsrc/new.ts(1,1): error TS2304: x`);
    const r = compareTscCounts(known, now);
    assert.deepEqual(r.added.map((a) => a.key), ['src/win/b.tsx: error TS2322', 'src/new.ts: error TS2304']);
    assert.deepEqual(r.fewer, [{ key: 'src/gone.ts: error TS1000', known: 1, now: 0 }]);
    assert.equal(r.knownTotal, 3);
    assert.equal(r.nowTotal, 4);
    assert.deepEqual(compareTscCounts(known, countTscErrors('src/a.ts(1,1): error TS2339: x')).added, []);
  });
});
