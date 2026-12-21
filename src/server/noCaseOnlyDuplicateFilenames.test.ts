import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * R13-0 review fix (item 4): a case-insensitive filesystem (macOS default, Windows) collapses two files under
 * src/ that differ only by letter case into one, silently losing whichever is written second on checkout. This
 * walks src/ once and fails if any two paths are equal once lowercased.
 */
function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

test('no two files under src/ differ only by letter case', () => {
  const root = join(__dirname, '..');
  const files = listFiles(root).map((f) => relative(root, f));
  const seen = new Map<string, string>();
  const collisions: Array<[string, string]> = [];
  for (const file of files) {
    const key = file.toLowerCase();
    const existing = seen.get(key);
    if (existing && existing !== file) collisions.push([existing, file]);
    else seen.set(key, file);
  }
  assert.deepEqual(collisions, [], `case-only duplicate file names under src/: ${JSON.stringify(collisions)}`);
});
