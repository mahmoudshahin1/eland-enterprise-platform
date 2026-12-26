// Which part of the app may import which, so that one part can change without touching another.
//
//   node scripts/cleanup/check-boundaries.mjs            fails on a crossing that is not in boundaries.known.json,
//                                                        and on a listed one that is gone (delete its line)
//   node scripts/cleanup/check-boundaries.mjs --shorten  deletes the lines that are gone; it never adds one
//
// Rules (tests are not checked):
// 1. rules    src/domain and src/platform hold the business rules. They import no server, no API client, no screen.
// 2. server   src/server uses the rules, never an API client or a screen.
// 3. client   src/services, src/api and the session code in src/auth call the server's addresses. They import no server file and no screen.
// 4. screens  src/components, src/app, src/context, src/hooks and the pages in src/auth never import a server file.
//    Everything else under src (types, utils, data, config) is used by all layers, so it imports no server file, no API
//    client and no screen: otherwise it would carry one layer into another unseen.
// 5. departments  Sales, Technical Office, Costing and the customer portal do not import each other's screens. What two
//             of them need belongs in a shared folder, and a shared folder imports no department.
//             inquiry-quotation, quotation-flow, cable-configurator, dashboard, home, internal and v2 still mix
//             departments: they join this rule when they are split.
// 6. vip      nothing outside the VIP files imports a VIP file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, posix, relative, sep } from 'node:path';
import ts from 'typescript';

const DEPARTMENT_OF = {
  sales: 'sales',
  'sales-quotation': 'sales',
  crm: 'sales',
  fulfillment: 'sales',
  'sales-order-revisions': 'sales',
  'technical-office': 'technical-office',
  'cable-build': 'technical-office',
  'cable-matching': 'technical-office',
  'cable-versions': 'technical-office',
  'custom-cable': 'technical-office',
  costing: 'costing',
  customer: 'customer',
};
const MIXED = new Set(['inquiry-quotation', 'quotation-flow', 'cable-configurator', 'dashboard', 'home', 'internal', 'v2']);
const LAYER_OF = {
  domain: 'rules',
  platform: 'rules',
  server: 'server',
  services: 'client',
  api: 'client',
  components: 'screens',
  app: 'screens',
  context: 'screens',
  hooks: 'screens',
  'App.tsx': 'screens',
  'main.tsx': 'screens',
};
const FORBIDDEN = {
  rules: ['server', 'client', 'screens'],
  server: ['client', 'screens'],
  client: ['server', 'screens'],
  screens: ['server'],
  common: ['server', 'client', 'screens'],
};

function layer(file) {
  if (file === 'server.ts') return 'server';
  const [, area] = file.split('/');
  // The sign-in pages are screens; the rest of src/auth keeps the session for the API clients.
  if (area === 'auth') return file.endsWith('.tsx') ? 'screens' : 'client';
  return LAYER_OF[area] ?? 'common';
}

const isTest = (file) => /\.test\.|__tests__|^src\/testSupport\/|(Test(Harness|Fixtures?|Data|Kit|Support|Cleanup|Helpers?)|jsdomHarness)\.tsx?$/.test(file);
const isVip = (file) => /(^|\/)vip[^/]*\//i.test(file) || /vip/i.test(basename(file));

function department(file) {
  const [, area, folder, ...rest] = file.split('/');
  if (area !== 'components') return null;
  if (!rest.length) return 'shared';
  if (MIXED.has(folder)) return 'mixed';
  return DEPARTMENT_OF[folder] ?? 'shared';
}

/** The rule an import breaks, or null. */
export function brokenRule(from, to) {
  if (isTest(from) || isTest(to)) return null;
  const [layerFrom, layerTo] = [from, to].map(layer);
  if (FORBIDDEN[layerFrom]?.includes(layerTo)) return `${layerFrom} imports ${layerTo}`;
  if (isVip(to) && !isVip(from)) return 'vip imported from outside';
  const [here, there] = [department(from), department(to)];
  if (here && there && here !== there && here !== 'mixed' && there !== 'mixed' && there !== 'shared') return `${here} imports ${there}`;
  return null;
}

function listFiles(folder) {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return listFiles(path);
    return /\.([cm]?[jt]s|[jt]sx)$/.test(name) && !name.endsWith('.d.ts') ? [path] : [];
  });
}

function importedPaths(path) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    let target = null;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) target = node.moduleSpecifier;
    else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText(source) === 'require')) [target] = node.arguments;
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) target = node.argument.literal;
    if (target && ts.isStringLiteralLike(target)) found.push(target.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** Every import that breaks a rule, as "rule: from -> to", sorted. */
export function findCrossings(root) {
  const files = listFiles(join(root, 'src')).map((path) => relative(root, path).split(sep).join('/'));
  const known = new Set([...files, 'server.ts']);
  const resolve = (from, specifier) => {
    if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
    const base = specifier.startsWith('@/') ? posix.normalize(specifier.slice(2)) : posix.join(dirname(from), specifier);
    const bare = base.replace(/\.js$/, '');
    return [base, `${bare}.ts`, `${bare}.tsx`, `${bare}.mts`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => known.has(path)) ?? null;
  };
  const crossings = new Set();
  for (const from of files) {
    if (isTest(from)) continue;
    for (const specifier of importedPaths(join(root, from))) {
      const to = resolve(from, specifier);
      const rule = to && brokenRule(from, to);
      if (rule) crossings.add(`${rule}: ${from} -> ${to}`);
    }
  }
  return [...crossings].sort();
}
