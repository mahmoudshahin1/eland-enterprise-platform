import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');

const version = String(pkg.version || '').trim();
if (!/^\d+\.\d+\.\d+$/.test(version) || version === '0.0.0') {
  console.error(`Invalid release version in package.json: "${version}"`);
  process.exit(1);
}
if (lock.version !== version || lock.packages?.['']?.version !== version) {
  console.error(`package-lock.json version (${lock.version}) does not match package.json (${version}).`);
  process.exit(1);
}
if (!changelog.includes(`## [${version}]`)) {
  console.error(`CHANGELOG.md is missing section "## [${version}]".`);
  process.exit(1);
}

console.log(`Release version check passed: v${version} matches package-lock.json and CHANGELOG.md.`);
