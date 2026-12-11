import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const listPath = join(root, 'scripts', 'registered-tests.txt');
const files = readFileSync(listPath, 'utf8')
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));

if (files.length === 0) {
  console.error('No test files in scripts/registered-tests.txt');
  process.exit(1);
}

const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli');
const testTimeoutMs = Number(process.env.TEST_TIMEOUT_MS || 60000);
const fileTimeoutMs = Number(process.env.TEST_FILE_TIMEOUT_MS || 180000);
let failedFiles = 0;

for (const file of files) {
  console.log(`\n[test] ${file}`);
  const result = spawnSync(
    process.execPath,
    [tsxCli, '--test', '--test-concurrency=1', `--test-timeout=${testTimeoutMs}`, file],
    {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
      timeout: fileTimeoutMs,
      windowsHide: true,
    },
  );

  if (result.error || result.status !== 0) {
    failedFiles += 1;
    if (result.error) console.error(`[test] ${file} failed to start or timed out: ${result.error.message}`);
    else console.error(`[test] ${file} exited with status ${result.status}`);
  }
}

console.log(`\n[test] completed ${files.length} files; failed ${failedFiles}`);
process.exit(failedFiles === 0 ? 0 : 1);
