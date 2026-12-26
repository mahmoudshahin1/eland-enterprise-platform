#!/usr/bin/env node
/**
 * Energya SaaS redesign guard (rc6): fails when legacy styling comes back into the React UI.
 *   node scripts/check-design-system.mjs
 * Forbidden in src/**\/*.tsx (string literals and JSX alike): rounded-2xl/3xl/xl/lg/md tokens, dark: variants,
 * bg-slate-900/950/800 surfaces, purple/violet/fuchsia/pink/indigo palettes, bg-gradient-* fills, hex colours in
 * class names, uppercase and wide letter spacing. `node scripts/design/applyShapeA.mjs` rewrites the last three.
 *
 * R13-2 (D9): two more checks, scoped to the UI_PILOT_R13 pilot component library
 * (src/components/ui/pilot/**): no hard-coded hex color (pilot code reads its own CSS tokens, never an ad hoc
 * color), and only an allowed set of files may import from it — the preview route and, once R13-11/R13-12
 * restyle them, the three pilot screens. Every other screen stays untouched by this round.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const RULES = [
  { id: 'rounded', re: /(?<![\w-])rounded-(?:sm|md|lg|xl|2xl|3xl|4xl)(?![\w-])/ },
  { id: 'dark-variant', re: /(?<![\w-])dark:[a-z]/ },
  { id: 'dark-surface', re: /(?<![\w-])bg-(?:slate|gray|zinc|neutral)-(?:800|900|950)(?![\w-])/ },
  { id: 'legacy-palette', re: /(?<![\w-])(?:[a-z]+-)(?:purple|violet|fuchsia|pink|indigo)-\d{2,3}/ },
  { id: 'gradient', re: /(?<![\w-])bg-gradient-to-[a-z]+/ },
  // The approved look (docs/design/SHAPE_A.md): colours by name, sentence case, no wide spacing.
  { id: 'hex-colour', re: /(?<![\w-])(?:bg|text|border|ring|divide|outline|fill|stroke|accent|from|to|via|border-[lrtbse])-\[#[0-9a-fA-F]{3,8}\]/ },
  { id: 'uppercase', re: /(?<=["'`\s])uppercase(?=["'`\s])(?!\s+[a-z]+\s+[a-z]+\s+[a-z]+\.)/ },
  { id: 'letter-spacing', re: /(?<![\w-])tracking-(?:wide|wider|widest|\[)/ },
];

const PILOT_DIR = join(root, 'src', 'components', 'ui', 'pilot') + sep;
const PILOT_IMPORT_ALLOWLIST = new Set([
  'src/App.tsx',
  'src/components/quotation-flow/TechnicalOfficeManagerDashboard.tsx',
  'src/components/dashboard/SalesDashboard.tsx',
  'src/components/quotation-flow/TechnicalOfficeIncomingPage.tsx',
  // R13-12: the two manager pilot screens and the profile's New design switch (reads the switch hook only).
  'src/components/quotation-flow/TechnicalOfficeManagerPilot.tsx',
  'src/components/dashboard/SalesManagerPilot.tsx',
  'src/components/profile/NewDesignSwitch.tsx',
  // R13-15: the engineer's home reads the switch, and the frame of the four new dashboards sets the tokens.
  'src/components/home/EngineerHomePanel.tsx',
  'src/components/dashboard/look/LookParts.tsx',
  // R13-11: the pilot Technical Office quotation screen, its header and action bar, and the entry that picks it.
  'src/components/quotation-flow/TechnicalOfficeQuotationEntry.tsx',
  'src/components/quotation-flow/TechnicalOfficeQuotationPilot.tsx',
  'src/components/quotation-flow/TechQuotePilotHeader.tsx',
]);
const PILOT_IMPORT_RE = /from\s+['"][^'"]*\bui\/pilot\b[^'"]*['"]/;
const HEX_COLOR_RE = /#[0-9a-fA-F]{3,8}\b/;

function walk(dir, exts, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, exts, out);
    else if (exts.some((ext) => p.endsWith(ext)) && !p.includes('.test.')) out.push(p);
  }
  return out;
}

const hits = [];

for (const file of walk(join(root, 'src'), ['.ts', '.tsx'])) {
  if (file.startsWith(join(root, 'src', 'server') + sep)) continue; // class names live in the screens
  const lines = readFileSync(file, 'utf8').split('\n');
  const inPilotDir = file.startsWith(PILOT_DIR);
  lines.forEach((line, i) => {
    if (/^\s*(\*|\/\/)/.test(line)) return; // comments
    if (!inPilotDir) for (const rule of RULES) if (rule.re.test(line)) hits.push(`${relative(root, file)}:${i + 1} [${rule.id}] ${line.trim().slice(0, 120)}`);
    if (inPilotDir && HEX_COLOR_RE.test(line) && !/^\s*(\*|\/\/)/.test(line)) {
      hits.push(`${relative(root, file)}:${i + 1} [pilot-hex] ${line.trim().slice(0, 120)}`);
    }
  });
}

for (const file of walk(join(root, 'src'), ['.ts', '.tsx'])) {
  if (file.startsWith(PILOT_DIR)) continue; // the library's own sibling imports never match this pattern anyway
  const rel = relative(root, file).split(sep).join('/');
  if (PILOT_IMPORT_ALLOWLIST.has(rel)) continue;
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    if (/^\s*(\*|\/\/)/.test(line)) return;
    if (PILOT_IMPORT_RE.test(line)) hits.push(`${relative(root, file)}:${i + 1} [pilot-import-scope] ${line.trim().slice(0, 120)}`);
  });
}

if (hits.length) {
  console.error(`Design system check failed: ${hits.length} legacy style token(s) / pilot rule violation(s).`);
  for (const h of hits.slice(0, 100)) console.error('  ' + h);
  process.exit(1);
}
console.log('Design system check passed: no legacy rounded / dark / slate-900 / purple / gradient tokens; the UI_PILOT_R13 pilot library stays hex-free and within its allowed screens.');
