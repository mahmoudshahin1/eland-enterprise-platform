// Command for the rules in boundaries.mjs (read its header first).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findCrossings } from './boundaries.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const listPath = join(here, 'boundaries.known.json');
const crossings = findCrossings(join(here, '..', '..'));

if (process.argv.includes('--write')) {
  writeFileSync(listPath, `${JSON.stringify(crossings, null, 1)}\n`);
  console.log(`[check:boundaries] ${crossings.length} known crossings written.`);
} else {
  const known = JSON.parse(readFileSync(listPath, 'utf8'));
  const added = crossings.filter((item) => !known.includes(item));
  const gone = known.filter((item) => !crossings.includes(item));
  for (const item of added) console.error(`New crossing, move the shared part instead: ${item}`);
  for (const item of gone) console.error(`No longer there, delete its line from boundaries.known.json: ${item}`);
  if (!added.length && !gone.length) console.log(`[check:boundaries] No new crossing. ${known.length} known ones left to remove.`);
  process.exitCode = added.length || gone.length ? 1 : 0;
}
