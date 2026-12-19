// Compares a typecheck run with the known old errors (docs/handoff/tsc-known-errors.txt): one line per file and
// error code with its count. A new file/code, or a higher count, is a new error; fewer is fine. Works the same in
// bash and Windows PowerShell (no grep / diff needed).
//
//   npx tsc --noEmit -p . > tsc-now.txt          (PowerShell: npx tsc --noEmit -p . | Out-File -Encoding utf8 tsc-now.txt)
//   node scripts/compareTscErrors.mjs tsc-now.txt
//   node scripts/compareTscErrors.mjs tsc-now.txt --write    (replaces the known list; only after a reviewed change)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ERROR_LINE = /^(.+?)\(\d+,\d+\): error (TS\d+)/;

/** "file: error TScode" -> count, from tsc output (pure). Backslashes become slashes so Windows output compares too. */
export function countTscErrors(text) {
  const counts = new Map();
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const m = ERROR_LINE.exec(raw.trim());
    if (!m) continue;
    const key = `${m[1].replace(/\\/g, '/')}: error ${m[2]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** The known list's text: "<count> <file>: error <code>" per line, sorted (pure). */
export function formatKnownErrors(counts) {
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([key, n]) => `${n} ${key}`).join('\n') + '\n';
}

/** Reads the known list's text back (pure). Lines starting with # are comments. */
export function parseKnownErrors(text) {
  const counts = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(\d+) (.+)$/.exec(line);
    if (m) counts.set(m[2], Number(m[1]));
  }
  return counts;
}

/** New or higher counts (to fix), and lower or gone ones (fine) (pure). */
export function compareTscCounts(known, now) {
  const added = [];
  const fewer = [];
  for (const [key, n] of now) if (n > (known.get(key) ?? 0)) added.push({ key, known: known.get(key) ?? 0, now: n });
  for (const [key, n] of known) if ((now.get(key) ?? 0) < n) fewer.push({ key, known: n, now: now.get(key) ?? 0 });
  const total = (m) => [...m.values()].reduce((a, b) => a + b, 0);
  return { added, fewer, knownTotal: total(known), nowTotal: total(now) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const knownFile = join(root, 'docs/handoff/tsc-known-errors.txt');
  const [file, flag] = process.argv.slice(2);
  if (!file || !existsSync(file)) {
    console.error('Usage: node scripts/compareTscErrors.mjs <tsc output file> [--write]');
    process.exit(2);
  }
  const now = countTscErrors(readFileSync(file, 'utf8'));
  if (flag === '--write') {
    writeFileSync(knownFile, `# Known old typecheck errors: <count> <file>: error <code>. Written by scripts/compareTscErrors.mjs --write.\n${formatKnownErrors(now)}`);
    console.log(`[tsc] wrote ${knownFile}`);
    process.exit(0);
  }
  const result = compareTscCounts(parseKnownErrors(readFileSync(knownFile, 'utf8')), now);
  console.log(`[tsc] ${result.nowTotal} errors now; ${result.knownTotal} known old errors.`);
  for (const f of result.fewer) console.log(`[tsc] fewer (fine): ${f.key} ${f.known} -> ${f.now}`);
  for (const a of result.added) console.log(`[tsc] NEW: ${a.key} ${a.known} -> ${a.now}`);
  console.log(result.added.length ? `[tsc] ${result.added.length} new error group(s): fix them.` : '[tsc] No new errors.');
  process.exit(result.added.length ? 1 : 0);
}
