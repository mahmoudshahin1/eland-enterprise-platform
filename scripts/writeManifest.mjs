// Writes MANIFEST.md: what this checkout is (branch, commit, date), the round-12 blocks in merge order, the build
// status and the number of tracked files. Reads only git (branch, HEAD, the tracked file list); no environment
// value but MANIFEST_BUILD_STATUS, and nothing secret.
//
//   npm run manifest -- [out-file] [--build <status>]      (default out-file: ./MANIFEST.md)
//   MANIFEST_BUILD_STATUS="passed at 7239939" npm run manifest
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Round 12 on technical-office, in merge order (git log --first-parent). F1, X1, X3, X2 and D1 came in one merge (7e85c3a); S1, P4, P1/P2, P3 and X1b are on the local branch round12-local. */
export const ROUND_12_BLOCKS = [
  { block: 'r4', merge: '5bbdaa9', title: 'Costing preview before Costing done' },
  { block: 'r3', merge: '6f66004', title: 'TO manager Dashboard and Incoming pages' },
  { block: 'r1', merge: '25fdf82', title: 'Sales pricing approval rule (D2) and Eland request stage (D3)' },
  { block: 'r2', merge: '26795e1', title: 'One Sales quotation page and pricing-approval follow-ups' },
  { block: 'C1', merge: 'c14b0cf', title: 'Costing aligned with OneFlow and D4 market prices' },
  { block: 'R5', merge: 'cce5833', title: 'One home page per user' },
  { block: 'R6', merge: '377e736', title: 'Release finishing (e2e steps, docs, freight text, on-prem worker)' },
  { block: 'dist', merge: '7239939', title: 'Rebuild dist for round 12' },
  { block: 'B1', merge: 'c0477a1', title: 'Sales list filters and Take ownership' },
  { block: 'T1', merge: 'bc78f80', title: 'Old failing tests fixed and one seed for all test accounts' },
  { block: 'B2', merge: '52e15cf', title: 'Customer reply on behalf, close as lost, add from catalog' },
  { block: 'F1', merge: '7e85c3a', title: 'Test preparation: portable e2e harness, .env.example, testing guide, handover report' },
  { block: 'X1', merge: '7e85c3a', title: 'import:masters links each BOM line once (fresh-database BOM and Drums import)' },
  { block: 'X3', merge: '7e85c3a', title: 'Eland request-list check runs after the step that makes an Eland request' },
  { block: 'X2', merge: '7e85c3a', title: 'Sales button checks on the one Sales quotation page, Sales to Issue with D2' },
  { block: 'D1', merge: '7e85c3a', title: 'Final docs: test-run findings, accounts and test-count reconciliation' },
  { block: 'S1', merge: '2a37596', title: 'Password cleanup (local branch round12-local)' },
  { block: 'P4', merge: 'f1baafd', title: 'Second customer-scope guard, 403 (local)' },
  { block: 'P1/P2', merge: '25a7746', title: 'Copy notice with the real version number; Workflow facts on the Sales page (local)' },
  { block: 'P3', merge: '9881531', title: 'e2e BOM rows in kg per km, e2e database only (local)' },
  { block: 'X1b', merge: 'd8ecf25', title: 'Re-run import links are per-batch provenance (local)' },
];

/**
 * The manifest as Markdown (pure).
 * @param {{ branch: string, sha: string, dateUtc: string, buildStatus?: string | null, fileCount: number, blocks?: typeof ROUND_12_BLOCKS }} input
 */
export function formatManifest({ branch, sha, dateUtc, buildStatus, fileCount, blocks = ROUND_12_BLOCKS }) {
  const rows = blocks.map((b) => `| ${b.block} | ${b.merge ?? 'in the commit above'} | ${b.title} |`);
  return [
    '# MANIFEST',
    '',
    `- Branch: ${branch}`,
    `- Commit: ${sha}`,
    `- Written (UTC): ${dateUtc}`,
    `- Build: ${buildStatus && String(buildStatus).trim() ? String(buildStatus).trim() : 'not stated'}`,
    `- Tracked files: ${fileCount}`,
    '',
    '## Round 12 blocks (merge order)',
    '',
    '| Block | Merge commit | What |',
    '|---|---|---|',
    ...rows,
    '',
    'Tests: see docs/handoff/TESTING_GUIDE.md and docs/handoff/HANDOVER_REPORT.md.',
    '',
  ].join('\n');
}

/** [out-file] and --build <status> from the command line (pure). */
export function parseManifestArgs(argv) {
  let out = null;
  let build = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--build') build = argv[++i] ?? null;
    else if (argv[i].startsWith('--build=')) build = argv[i].slice('--build='.length);
    else if (!out) out = argv[i];
  }
  return { out, build };
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const { out, build } = parseManifestArgs(process.argv.slice(2));
  const target = resolve(out || join(process.cwd(), 'MANIFEST.md'));
  const text = formatManifest({
    branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    sha: git(root, ['rev-parse', 'HEAD']),
    dateUtc: new Date().toISOString(),
    buildStatus: build ?? process.env.MANIFEST_BUILD_STATUS ?? null,
    fileCount: git(root, ['ls-files', '-z']).split('\0').filter(Boolean).length,
  });
  writeFileSync(target, text);
  console.log(`[manifest] wrote ${target}`);
}
