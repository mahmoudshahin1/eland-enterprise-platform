#!/usr/bin/env node
/**
 * English-only & LTR repository guardrail (Phase 1, `PLAN.md` Section 1A + Clarification C3).
 * Usage: node scripts/check-english-only.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');

const SCAN_ROOTS = ['src', 'scripts', 'server.ts', 'index.html', 'prisma', 'public', 'database', 'docker'];
const TEXT_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|html|css|json|sql|prisma|md|txt|svg)$/i;

// Detection regex ranges (line-level allow-listed below per Clarification C3).
const RAW_ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const ESCAPED_ARABIC_RE = /\\u(?:06[0-9a-fA-F]{2}|07[5-7][0-9a-fA-F]|08[a-fA-F][0-9a-fA-F]|fb[5-9a-fA-F][0-9a-fA-F]|f[cd][0-9a-fA-F]{2}|fe[7-9a-fA-F][0-9a-fA-F]|fef[0-9a-fA-F])/i;
const UNICODE_BLOCK_RANGE_RE = /\\u(?:0600-\\u06FF|0750-\\u077F|08A0-\\u08FF|FB50-\\uFDFF|FE70-\\uFEFF)/gi;
const RTL_OR_SWITCHER_RE = /\bdir\s*=\s*["']rtl["']|\bdir\s*=\s*\{[^}]*['"]rtl['"]|\b(?:lang|language)\s*[!=]==\s*['"]ar['"]|['"]en['"]\s*\|\s*['"]ar['"]|\b(?:FUTURE_LANGUAGES|showLanguageDropdown|adminLang|setAdminLang)\b/;

// Exact file:line allow-list permitted by KICKOFF Clarification C3 (zero directory-wide exclusions).
const ALLOWED_LINE_KEYS = new Set([
  'src/domain/crmModule.ts:192',
  'src/server/importCenter/discovery.ts:67',
  'src/server/importCenter/discovery.ts:69',
  'src/server/importCenter/discovery.ts:73',
  'scripts/check-english-only.mjs:16',
  'scripts/check-english-only.mjs:17',
  'scripts/check-english-only.mjs:18',
  'scripts/check-english-only.mjs:19',
  'prisma/migrations/20260828120000_costing_v3_workspace/migration.sql:40',
]);

function collectFiles(target, out = []) {
  if (!statSafe(target)) return out;
  const st = statSync(target);
  if (st.isFile()) {
    out.push(target);
    return out;
  }
  for (const name of readdirSync(target)) {
    const full = join(target, name);
    const child = statSync(full);
    if (child.isDirectory()) {
      collectFiles(full, out);
    } else if (TEXT_EXT_RE.test(name)) {
      out.push(full);
    }
  }
  return out;
}

function statSafe(p) {
  try {
    statSync(p);
    return true;
  } catch {
    return false;
  }
}

export function scanLines(relPath, content) {
  const findings = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, idx) => {
    const lineNo = idx + 1;
    const key = `${relPath}:${lineNo}`;
    if (ALLOWED_LINE_KEYS.has(key)) return;

    if (RAW_ARABIC_RE.test(line)) {
      findings.push(`${key} [raw-arabic] ${line.trim().slice(0, 120)}`);
      return;
    }
    const withoutRangeAssertions = line.replace(UNICODE_BLOCK_RANGE_RE, '');
    if (ESCAPED_ARABIC_RE.test(withoutRangeAssertions)) {
      findings.push(`${key} [escaped-arabic] ${line.trim().slice(0, 120)}`);
      return;
    }
    if (RTL_OR_SWITCHER_RE.test(line)) {
      findings.push(`${key} [rtl-or-lang-switcher] ${line.trim().slice(0, 120)}`);
    }
  });
  return findings;
}

function main() {
  const files = [];
  for (const rootEntry of SCAN_ROOTS) {
    collectFiles(join(root, rootEntry), files);
  }

  const allFindings = [];
  for (const full of files) {
    const rel = relative(root, full).replace(/\\/g, '/');
    const content = readFileSync(full, 'utf8');
    allFindings.push(...scanLines(rel, content));
  }

  if (allFindings.length > 0) {
    console.error(`English-only check failed: ${allFindings.length} violation(s) found across ${files.length} files.`);
    for (const f of allFindings.slice(0, 100)) {
      console.error(`  ${f}`);
    }
    process.exit(1);
  }

  console.log(
    `English-only check passed: ${files.length} files scanned across src/, scripts/, server.ts, index.html, prisma/, public/ (0 violations).`
  );
}

main();
