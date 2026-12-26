#!/usr/bin/env node
/**
 * Moves class names in src/**\/*.ts and *.tsx (the server's aside) to the approved look (shape A, 26 December 2026): the shared colours by name in
 * place of hex values, the shared corner radii in place of square corners, and sentence case in place of capitals.
 *
 *   node scripts/design/applyShapeA.mjs            changes the files
 *   node scripts/design/applyShapeA.mjs --check    lists the files that still have old classes, and exits 1
 *   node scripts/design/applyShapeA.mjs <file>...  only these files
 *
 * It changes class names only: no text, no data, no handler, no data-testid. Run it again after merging a branch that
 * was written before the new look. Guide: docs/design/SHAPE_A.md.
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

/** hex → [name for text, name for a line or an outline, name for a fill]. */
const COLOURS = {
  ccdcec: ['line-strong', 'line', 'line'],
  '99b9da': ['line-strong', 'line-strong', 'line-strong'],
  '3373b5': ['muted', 'brand-400', 'brand-400'],
  '0050a2': ['brand-500', 'brand-500', 'brand-500'],
  '002f60': ['ink', 'brand-900', 'brand-900'],
  '003d7c': ['brand-700', 'brand-700', 'brand-700'],
  eef4fa: ['brand-50', 'brand-50', 'brand-50'],
  f4f7fb: ['brand-surface', 'brand-surface', 'brand-surface'],
  f05335: ['accent-700', 'accent-500', 'accent-500'],
  c93a20: ['accent-700', 'accent-700', 'accent-700'],
  '000000': ['ink', 'ink', 'ink'],
  'f4f8fc': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f2f6fb': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f8fbfe': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f5f8fc': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f3f7fb': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f8fbff': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f8fafc': ['brand-surface', 'brand-surface', 'brand-surface'],
  'fafcfe': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f7fafd': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f6f9fc': ['brand-surface', 'brand-surface', 'brand-surface'],
  'fbfdff': ['brand-surface', 'brand-surface', 'brand-surface'],
  'e2ebf5': ['line', 'line', 'line'],
  'e3ebf4': ['line', 'line', 'line'],
  'e6eef7': ['line', 'line', 'line'],
  'dbe6f1': ['line', 'line', 'line'],
  'd5e2ef': ['line', 'line', 'line'],
  'dce8f4': ['line', 'line', 'line'],
  'e5edf5': ['line', 'line', 'line'],
  'fcddd7': ['accent-50', 'accent-50', 'accent-50'],
  'fef1ee': ['accent-50', 'accent-50', 'accent-50'],
  'fff6f3': ['accent-50', 'accent-50', 'accent-50'],
  'fff4f1': ['accent-50', 'accent-50', 'accent-50'],
  'fdf0ed': ['accent-50', 'accent-50', 'accent-50'],
  'fdeeea': ['accent-50', 'accent-50', 'accent-50'],
  'faeeeb': ['accent-50', 'accent-50', 'accent-50'],
  '9a3412': ['accent-700', 'accent-700', 'accent-700'],
  'b93a22': ['accent-700', 'accent-700', 'accent-700'],
  '9e2e19': ['accent-700', 'accent-700', 'accent-700'],
  'b3361f': ['accent-700', 'accent-700', 'accent-700'],
  '7a1f0f': ['accent-700', 'accent-700', 'accent-700'],
  '9c3523': ['accent-700', 'accent-700', 'accent-700'],
  'b5341a': ['accent-700', 'accent-700', 'accent-700'],
  'f6b6a8': ['accent-200', 'accent-200', 'accent-200'],
  '0f5a24': ['success-700', 'success-700', 'success-700'],
  '14532d': ['success-700', 'success-700', 'success-700'],
  '14742f': ['success-700', 'success-700', 'success-700'],
  '1e8e3e': ['success-700', 'success-700', 'success-700'],
  'c6e6c6': ['success-100', 'success-100', 'success-100'],
  'e6f4ea': ['success-50', 'success-50', 'success-50'],
  '8a5a00': ['warning-700', 'warning-700', 'warning-700'],
  '92400e': ['warning-700', 'warning-700', 'warning-700'],
  'b45309': ['warning-700', 'warning-700', 'warning-700'],
  'fffbeb': ['warning-50', 'warning-50', 'warning-50'],
  'd4a017': ['warning-500', 'warning-500', 'warning-500'],
  'd97706': ['warning-500', 'warning-500', 'warning-500'],
  'f1f4f9': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f8fafd': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f7f9fc': ['brand-surface', 'brand-surface', 'brand-surface'],
  'fafcff': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f7f8fa': ['brand-surface', 'brand-surface', 'brand-surface'],
  'f1f5f9': ['brand-surface', 'brand-surface', 'brand-surface'],
  'e8f1fb': ['brand-50', 'brand-50', 'brand-50'],
  'eef5fb': ['brand-50', 'brand-50', 'brand-50'],
  'eef5fc': ['brand-50', 'brand-50', 'brand-50'],
  'dbeafe': ['brand-50', 'brand-50', 'brand-50'],
  'eef6ff': ['brand-50', 'brand-50', 'brand-50'],
  'e5eef7': ['line', 'line', 'line'],
  'e2e8f0': ['line', 'line', 'line'],
  'e6edf5': ['line', 'line', 'line'],
  '003f80': ['brand-700', 'brand-700', 'brand-700'],
  '1e3a8a': ['brand-700', 'brand-700', 'brand-700'],
  '0b1220': ['brand-900', 'brand-900', 'brand-900'],
  '132a4f': ['brand-900', 'brand-900', 'brand-900'],
  '072a4c': ['brand-900', 'brand-900', 'brand-900'],
  '7fb2e5': ['brand-200', 'brand-200', 'brand-200'],
  '122033': ['ink', 'brand-900', 'brand-900'],
  '334155': ['ink', 'brand-900', 'brand-900'],
  'fff7e6': ['warning-50', 'warning-50', 'warning-50'],
  'fff8e6': ['warning-50', 'warning-50', 'warning-50'],
  'fff4d6': ['warning-50', 'warning-50', 'warning-50'],
  'fef3c7': ['warning-50', 'warning-50', 'warning-50'],
  '7a4b00': ['warning-700', 'warning-700', 'warning-700'],
  '78350f': ['warning-700', 'warning-700', 'warning-700'],
  'a35200': ['warning-700', 'warning-700', 'warning-700'],
  'f2a600': ['warning-500', 'warning-500', 'warning-500'],
  'f2d48a': ['warning-500', 'warning-500', 'warning-500'],
  'fff3ec': ['accent-50', 'accent-50', 'accent-50'],
  'fff4eb': ['accent-50', 'accent-50', 'accent-50'],
  'fbe3dd': ['accent-50', 'accent-50', 'accent-50'],
  '7a2a17': ['accent-700', 'accent-700', 'accent-700'],
  'a3400c': ['accent-700', 'accent-700', 'accent-700'],
  'e10600': ['accent-700', 'accent-700', 'accent-700'],
  'f69380': ['accent-200', 'accent-200', 'accent-200'],
  'f47230': ['accent-500', 'accent-500', 'accent-500'],
  'f37058': ['accent-500', 'accent-500', 'accent-500'],
  'dc3c3d': ['late', 'late', 'late'],
  'b42324': ['late', 'late', 'late'],
  '7f1d1d': ['late', 'late', 'late'],
  'fdf1f1': ['late-tint', 'late-tint', 'late-tint'],
  'fee2e2': ['late-tint', 'late-tint', 'late-tint'],
  '00805f': ['success-700', 'success-700', 'success-700'],
  '00b894': ['success-500', 'success-500', 'success-500'],
  'eefaf6': ['success-50', 'success-50', 'success-50'],
  'dcfce7': ['success-50', 'success-50', 'success-50'],
};
const TEXT = new Set(['text', 'placeholder', 'caret', 'decoration']);
const FILL = new Set(['bg', 'fill', 'from', 'via', 'to']);

const CLASS_HINT = /(?:^|\s)(?:[a-z-]+:)*(?:rounded-none|uppercase|tracking-[^\s]+|text-black|text-accent-[56]00|(?:text|bg|border|divide|ring|outline|fill|stroke|placeholder|accent|caret|decoration|shadow|from|via|to)(?:-[a-z]{1,2})?-\[[^\]]*#[0-9a-fA-F]{3,8}[^\]]*\](?:\/\d+)?)(?=\s|$)/;

/** The radius an element takes, from its tag and its other classes. */
export function radiusFor(tag, classes) {
  if (/^(input|select|textarea)$/.test(tag)) return 'rounded-field';
  if (/^(button|a|Link|NavLink|label|summary)$/.test(tag)) {
    const row = /(^|\s)w-full(\s|$)/.test(classes) && /text-(left|start)|justify-start|justify-between/.test(classes);
    return row || tag === 'label' || tag === 'summary' ? 'rounded-field' : 'rounded-btn';
  }
  if (/^(span|small|b|strong|em|i|code|kbd)$/.test(tag)) return 'rounded-chip';
  if (/(^|\s)(?:h-(?:0\.5|1|1\.5|2|2\.5)|min-h-1)(\s|$)/.test(classes)) return 'rounded-chip';
  if (/(^|\s)(?:h-(?:5|6|7|8|9|10|11|12))(\s|$)/.test(classes) && /(^|\s)w-(?:5|6|7|8|9|10|11|12)(\s|$)/.test(classes)) return 'rounded-field';
  if (/(^|\s)(?:sm:|md:|lg:)?p(?:x|y)?-(?:[3-9]|1\d)(\s|$)/.test(classes) || /shadow-|overflow-|max-w-|inset-/.test(classes)) return 'rounded-panel';
  return 'rounded-field';
}

/** One class name, moved to the new look. `all` is every class of the element. */
export function moveClass(name, tag, all) {
  const at = name.lastIndexOf(':', name.includes('[') ? name.indexOf('[') : undefined) + 1;
  const variant = name.slice(0, at);
  const base = name.slice(at);
  if (base === 'rounded-none') return variant + radiusFor(tag, all);
  if (base === 'uppercase' || /^tracking-(?:wide|wider|widest|\[[^\]]+\])$/.test(base)) return '';
  const onAccent = /(^|\s)bg-(?:accent-[456]00|\[#f05335\])(\s|$)/.test(all);
  if (base === 'text-black') return onAccent ? name : `${variant}text-ink`;
  if (/^text-accent-[56]00$/.test(base)) return `${variant}text-accent-700`;
  const hex = /^([a-z]+)((?:-[a-z]{1,2})?)-\[#([0-9a-fA-F]{6})\]((?:\/\d+)?)$/.exec(base);
  const names = hex && COLOURS[hex[3].toLowerCase()];
  if (!names) return name;
  const [, kind, side, , alpha] = hex;
  if (kind === 'text' && onAccent) return hex[3] === '000000' ? `${variant}text-black` : name;
  const colour = TEXT.has(kind) ? names[0] : FILL.has(kind) ? names[2] : names[1];
  return `${variant}${kind}${side}-${colour}${alpha}`;
}

/** A string of class names, moved; its own spacing and line breaks stay. */
export function moveClasses(text, tag, all = text) {
  if (!CLASS_HINT.test(text)) return text;
  return text
    .split(/(\s+)/)
    .map((part) => (/^\s*$/.test(part) ? part : moveClass(part, tag, all)))
    .join('')
    .replace(/(\S) {2,}/g, '$1 ')
    .replace(/^ +(?=\S)/, (space) => (/^ /.test(text) ? space.slice(0, 1) : ''))
    .replace(/(\S) $/, (end, last) => (/ $/.test(text) ? end : last));
}

/** Whether a string is the value of data-testid, title, placeholder and the like, and not of a class attribute. */
function inPlainAttribute(node) {
  for (let up = node.parent; up; up = up.parent) {
    if (ts.isJsxAttribute(up)) return !/class/i.test(up.name.getText()) && /^(data-|aria-|title$|label$|placeholder$|alt$|id$|name$|value$|key$)/.test(up.name.getText());
    if (ts.isJsxElement(up) || ts.isJsxSelfClosingElement(up) || ts.isBlock(up)) return false;
  }
  return false;
}

/** A whole .tsx source. Class strings are found with the TypeScript parser, so texts and code are never touched. */
export function moveSource(code, fileName = 'file.tsx') {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const edits = [];
  const literals = (node, out = []) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) out.push(node);
    ts.forEachChild(node, (child) => literals(child, out));
    return out;
  };
  const change = (node, tag, all) => {
    const start = node.getStart(sf);
    const raw = code.slice(start, node.end);
    const open = 1;
    const close = raw.endsWith('${') ? 2 : 1;
    const inner = raw.slice(open, raw.length - close);
    const next = moveClasses(inner, tag, all);
    if (next !== inner) edits.push([start + open, start + raw.length - close, next]);
  };
  const seen = new Set();
  const isClassText = (text) => {
    const words = text.trim().split(/\s+/);
    return CLASS_HINT.test(text) && words.every((w) => /^[!a-z0-9@[-]/.test(w) && !/[A-Z]{2,}|[.,;!?]$/.test(w.replace(/\[[^\]]*\]/g, '')));
  };
  const walk = (node) => {
    if (ts.isJsxAttribute(node) && node.initializer && /class(name)?$/i.test(node.name.getText(sf))) {
      const tag = node.parent.parent.tagName?.getText(sf) ?? '';
      const parts = literals(node.initializer);
      const all = parts.map((p) => p.text).join(' ');
      for (const part of parts) if (!seen.has(part)) { seen.add(part); change(part, tag, all); }
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && !seen.has(node)) {
      // Outside className only a string of several classes counts: never a plain word, and never another attribute's value.
      const words = node.text.trim().split(/\s+/);
      const several = words.filter((w) => /[-[]/.test(w)).length * 2 >= words.length;
      if (!ts.isImportDeclaration(node.parent) && !inPlainAttribute(node) && several && isClassText(node.text)) { seen.add(node); change(node, '', node.text); }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return edits.sort((a, b) => b[0] - a[0]).reduce((out, [from, to, text]) => out.slice(0, from) + text + out.slice(to), code);
}

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'server') sources(path, out);
    } else if (/\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

if (process.argv[1] && /applyShapeA\.mjs$/.test(process.argv[1])) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const files = args.filter((a) => !a.startsWith('--'));
  const changed = [];
  for (const file of files.length ? files : sources('src')) {
    const code = readFileSync(file, 'utf8');
    const next = moveSource(code, file);
    if (next === code) continue;
    changed.push(file);
    if (!check) writeFileSync(file, next);
  }
  console.log(changed.length ? `${check ? 'Old classes in' : 'Changed'} ${changed.length} files${check ? `:\n${changed.join('\n')}` : ''}` : 'Every class is on the shared look.');
  if (check && changed.length) process.exit(1);
}
