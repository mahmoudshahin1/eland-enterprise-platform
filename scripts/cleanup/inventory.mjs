// Inventory of what the built app offers: endpoints with their guards, page addresses, API addresses the screens
// call, the texts in the screens, the server and the worker, permission keys, database tables and registered tests.
// It reads the built bundles, not the source files, so moving or splitting a file does not change it. Texts, addresses
// and numbers are counted with their repeats: losing one of two "Save" buttons shows.
//
// Left out: texts without two Latin letters in a row, styles, library code and the worker's numbers. Permission keys and
// tables are listed once each. It does not see logic: two versions with the same texts and numbers can still behave differently (a condition turned
// round, a guard called with another person). Tests and a second reader check that.
//
//   node scripts/cleanup/inventory.mjs take <tree> <out.json>       build <tree> and write its inventory
//   node scripts/cleanup/inventory.mjs compare <before> <after>     list what was lost or added; exit 1 when lost
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'use']);

function run(tree, script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: tree, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.status !== 0) throw new Error(`${script} failed:\n${result.stderr || result.stdout}`);
}

function build(tree, out) {
  const requireFrom = createRequire(join(tree, 'package.json'));
  const vite = join(requireFrom.resolve('vite/package.json'), '..', 'bin', 'vite.js');
  run(tree, vite, ['build', '--minify', 'false', '--outDir', join(out, 'ui'), '--emptyOutDir', '--logLevel', 'error']);
  const esbuild = requireFrom('esbuild');
  for (const [entry, name] of [['server.ts', 'server.cjs'], ['src/server/jobs/worker.ts', 'worker.cjs']]) {
    esbuild.buildSync({
      absWorkingDir: tree,
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      packages: 'external',
      outfile: join(out, name),
      logLevel: 'error',
    });
  }
}

const parse = (name, text) => ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const unnumbered = (text) => text.replace(/([A-Za-z_$])\d+\b/g, '$1').replace(/\s+/g, ' ');

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function propertyValue(object, key) {
  return object.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText() === key)?.initializer ?? null;
}

/** Constants that hold a text, so a page address given by name is listed as the address. */
function namedTexts(sources) {
  const values = new Map();
  for (const source of sources) {
    walk(source, (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isStringLiteralLike(node.initializer)) {
        values.set(node.name.text, node.initializer.text);
      }
    });
  }
  return values;
}

/** "METHOD /path [guards]" for each route, and "use" for each router and guard mounted on a path. A path that is not
 * written out is listed as its expression. */
function serverEndpoints(source) {
  const found = [];
  walk(source, (node) => {
    if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return;
    const method = node.expression.name.text;
    if (!HTTP_METHODS.has(method) || !ts.isIdentifier(node.expression.expression)) return;
    const [first, ...rest] = node.arguments;
    if (!first) return;
    const paths = ts.isStringLiteralLike(first)
      ? [first.text]
      : ts.isArrayLiteralExpression(first) && first.elements.every(ts.isStringLiteralLike)
        ? first.elements.map((element) => element.text)
        : /router|^app\d*$/i.test(node.expression.expression.text) && rest.length
          ? [`{${unnumbered(first.getText(source))}}`]
          : [];
    if (!paths.length || !paths.every((path) => /^[/{*]/.test(path))) return;
    const guards = rest
      .filter((argument) => !ts.isArrowFunction(argument) && !ts.isFunctionExpression(argument))
      .map((argument) => unnumbered(argument.getText(source)));
    for (const path of paths) found.push(`${method.toUpperCase()} ${path} [${guards.join(', ')}]`);
  });
  return found;
}

function clientFacts(sources) {
  const pages = [];
  const calls = [];
  const texts = [];
  const numbers = [];
  const constants = namedTexts(sources);
  const addressOf = (value) => {
    if (ts.isStringLiteralLike(value)) return value.text;
    if (ts.isIdentifier(value)) return constants.get(value.text) ?? `{${unnumbered(value.text)}}`;
    if (ts.isTemplateExpression(value)) return value.head.text + value.templateSpans.map((span) => addressOf(span.expression) + span.literal.text).join('');
    return `{${unnumbered(value.getText()).slice(0, 80)}}`;
  };
  for (const source of sources) {
    walk(source, (node) => {
      if (ts.isCallExpression(node) && node.arguments.length > 1 && ts.isObjectLiteralExpression(node.arguments[1])) {
        const component = node.arguments[0].getText();
        const path = propertyValue(node.arguments[1], 'path');
        if (path && /^(Route|Navigate)\$?\d*$/.test(component)) pages.push(addressOf(path));
      }
      if (ts.isNumericLiteral(node)) numbers.push(node.text);
      if (ts.isTemplateExpression(node)) {
        const shape = node.head.text + node.templateSpans.map((span) => `{}${span.literal.text}`).join('');
        if (shape.includes('/')) calls.push(shape);
        for (const part of [node.head.text, ...node.templateSpans.map((span) => span.literal.text)]) {
          if (/[A-Za-z]{2}/.test(part)) texts.push(part.trim());
        }
      } else if (ts.isStringLiteralLike(node)) {
        if (/^\/[a-z]/i.test(node.text)) calls.push(node.text);
        if (/[A-Za-z]{2}/.test(node.text) && !/^\.\/.*\.js$|^assets\//.test(node.text)) texts.push(node.text.trim());
      }
    });
  }
  return { pages, calls, texts, numbers };
}

const sortedUnique = (list) => [...new Set(list)].sort();

function textsOf(source) {
  const texts = [];
  walk(source, (node) => {
    if (ts.isTemplateExpression(node)) texts.push(node.head.text.trim(), ...node.templateSpans.map((span) => span.literal.text.trim()));
    else if (ts.isStringLiteralLike(node)) texts.push(node.text.trim());
  });
  return texts.filter((text) => /[A-Za-z]{2}/.test(text)).sort();
}

function numbersOf(source) {
  const numbers = [];
  walk(source, (node) => {
    if (ts.isNumericLiteral(node)) numbers.push(node.text);
  });
  return numbers.sort();
}

function take(tree) {
  const out = mkdtempSync(join(tmpdir(), 'inventory-'));
  try {
    build(tree, out);
    const assets = join(out, 'ui', 'assets');
    // Vendor chunks (React, charts, 3D, spreadsheets) are libraries, not the app's own screens.
    const own = readdirSync(assets).filter((name) => name.endsWith('.js') && !/^(react|charts|three|xlsx|pdf)[-.]/.test(name));
    const client = clientFacts(own.map((name) => parse(name, readFileSync(join(assets, name), 'utf8'))));
    const serverText = readFileSync(join(out, 'server.cjs'), 'utf8');
    const workerText = readFileSync(join(out, 'worker.cjs'), 'utf8');
    const server = parse('server.cjs', serverText);
    const worker = parse('worker.cjs', workerText);
    const serverTexts = textsOf(server);
    const schema = readFileSync(join(tree, 'prisma', 'schema.prisma'), 'utf8');
    const tests = join(tree, 'scripts', 'registered-tests.txt');
    return {
      endpoints: serverEndpoints(server).sort(),
      pages: client.pages.sort(),
      addressesInScreens: client.calls.sort(),
      textsInScreens: client.texts.sort(),
      numbersInScreens: client.numbers.sort(),
      permissions: sortedUnique([...serverTexts, ...client.texts].filter((text) => /^[A-Z][A-Z_]+(?::[A-Z][A-Z_]+){1,3}$/.test(text))),
      textsInServer: serverTexts,
      numbersInServer: numbersOf(server),
      textsInWorker: textsOf(worker),
      tables: sortedUnique([...schema.matchAll(/^model (\w+)/gm)].map((match) => match[1])),
      tests: existsSync(tests) ? sortedUnique(readFileSync(tests, 'utf8').split(/\r?\n/).filter((line) => line && !line.startsWith('#'))) : [],
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/** What is in `a` and not in `b`, counting repeats: the same endpoint registered twice counts twice. */
function missing(a, b) {
  const left = new Map();
  for (const item of b) left.set(item, (left.get(item) ?? 0) + 1);
  return a.filter((item) => {
    const count = left.get(item) ?? 0;
    left.set(item, count - 1);
    return count <= 0;
  });
}

const [command, first, second] = process.argv.slice(2);
if (command === 'take' && first && second) {
  const inventory = take(resolve(first));
  writeFileSync(second, `${JSON.stringify(inventory, null, 1)}\n`);
  for (const [name, list] of Object.entries(inventory)) console.log(`${name}: ${list.length}`);
} else if (command === 'compare' && first && second) {
  const [before, after] = [first, second].map((file) => JSON.parse(readFileSync(file, 'utf8')));
  let lostTotal = 0;
  for (const name of Object.keys(before)) {
    const lost = missing(before[name], after[name] ?? []);
    const added = missing(after[name] ?? [], before[name]);
    lostTotal += lost.length;
    console.log(`${name}: ${before[name].length} -> ${(after[name] ?? []).length}, lost ${lost.length}, added ${added.length}`);
    for (const item of lost) console.log(`  - ${item.slice(0, 200)}`);
    for (const item of added) console.log(`  + ${item.slice(0, 200)}`);
  }
  process.exitCode = lostTotal ? 1 : 0;
} else {
  console.error('Usage: inventory.mjs take <tree> <out.json> | compare <before.json> <after.json>');
  process.exitCode = 2;
}
