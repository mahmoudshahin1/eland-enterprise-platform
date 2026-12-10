#!/usr/bin/env node
/**
 * Energya SaaS redesign guard (rc6): fails when legacy styling comes back into the React UI.
 *   node scripts/check-design-system.mjs
 * Forbidden in src/**\/*.tsx (string literals and JSX alike): rounded-2xl/3xl/xl/lg/md tokens, dark: variants,
 * bg-slate-900/950/800 surfaces, purple/violet/fuchsia/pink/indigo palettes, bg-gradient-* fills.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const RULES = [
  { id: 'rounded', re: /(?<![\w-])rounded-(?:sm|md|lg|xl|2xl|3xl|4xl)(?![\w-])/ },
  { id: 'dark-variant', re: /(?<![\w-])dark:[a-z]/ },
  { id: 'dark-surface', re: /(?<![\w-])bg-(?:slate|gray|zinc|neutral)-(?:800|900|950)(?![\w-])/ },
  { id: 'legacy-palette', re: /(?<![\w-])(?:[a-z]+-)(?:purple|violet|fuchsia|pink|indigo)-\d{2,3}/ },
  { id: 'gradient', re: /(?<![\w-])bg-gradient-to-[a-z]+/ },
];

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.tsx') && !p.includes('.test.')) out.push(p);
  }
  return out;
}

const hits = [];
for (const file of walk(join(root, 'src'))) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(\*|\/\/)/.test(line)) return; // comments
    for (const rule of RULES) if (rule.re.test(line)) hits.push(`${relative(root, file)}:${i + 1} [${rule.id}] ${line.trim().slice(0, 120)}`);
  });
}

if (hits.length) {
  console.error(`Design system check failed: ${hits.length} legacy style token(s).`);
  for (const h of hits.slice(0, 100)) console.error('  ' + h);
  process.exit(1);
}
console.log('Design system check passed: no legacy rounded / dark / slate-900 / purple / gradient tokens in src/**/*.tsx.');
