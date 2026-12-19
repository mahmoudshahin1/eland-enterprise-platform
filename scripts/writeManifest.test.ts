import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ROUND_12_BLOCKS, formatManifest, parseManifestArgs } from './writeManifest.mjs';

describe('writeManifest', () => {
  it('formats the branch, commit, date, build, file count and the blocks in merge order', () => {
    const text = formatManifest({ branch: 'technical-office', sha: 'abc1234', dateUtc: '2026-12-19T10:00:00.000Z', buildStatus: ' passed ', fileCount: 2247 });
    assert.match(text, /^# MANIFEST\n/);
    assert.match(text, /- Branch: technical-office\n- Commit: abc1234\n- Written \(UTC\): 2026-12-19T10:00:00.000Z\n- Build: passed\n- Tracked files: 2247\n/);
    const rows = text.split('\n').filter((l) => /^\| (r|C|R|d|B|T|F|X|D|S|P)/.test(l) && !l.startsWith('| Block'));
    assert.deepEqual(rows.map((r) => r.split('|')[1].trim()), ['r4', 'r3', 'r1', 'r2', 'C1', 'R5', 'R6', 'dist', 'B1', 'T1', 'B2', 'F1', 'X1', 'X3', 'X2', 'D1', 'S1', 'P4', 'P1/P2', 'P3', 'X1b']);
    assert.match(text, /\| B2 \| 52e15cf \|/);
    assert.match(text, /\| F1 \| 7e85c3a \|/);
    assert.equal(ROUND_12_BLOCKS.length, 21);
    assert.match(text, /\| X1b \| d8ecf25 \|/);
  });

  it('says "not stated" when no build status is given', () => {
    for (const buildStatus of [undefined, null, '', '  ']) {
      assert.match(formatManifest({ branch: 'b', sha: 's', dateUtc: 'd', buildStatus, fileCount: 0 }), /- Build: not stated\n/);
    }
  });

  it('reads the out file and --build from the command line', () => {
    assert.deepEqual(parseManifestArgs([]), { out: null, build: null });
    assert.deepEqual(parseManifestArgs(['out/M.md', '--build', 'passed at 7239939']), { out: 'out/M.md', build: 'passed at 7239939' });
    assert.deepEqual(parseManifestArgs(['--build=failed']), { out: null, build: 'failed' });
  });
});
