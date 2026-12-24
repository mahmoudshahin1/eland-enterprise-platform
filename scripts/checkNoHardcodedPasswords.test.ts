// The S1 guard (scripts/checkNoHardcodedPasswords.mjs): each rule finds its kind of hard-coded credential, the
// placeholders and environment look-ups pass, a finding never carries the value, and the repository itself is clean.
// Every sample below is built at run time from random parts, so this file holds no credential itself.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, it } from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALLOW_LIST,
  RULES,
  dirFindings,
  historyFindings,
  isDottedIdentifier,
  isMinifiedCodeFragment,
  isRealEnvFileName,
  listFiles,
  looksLikeStrongPassword,
  scanFiles,
  scanMinified,
  scanText,
} from './checkNoHardcodedPasswords.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const word = () => 'Q' + randomBytes(4).toString('hex').replace(/[0-9]/g, 'k');
const strong = () => `${word()}-${randomBytes(3).toString('hex')}!Z9`;
const q = (value: string) => `'${value}'`;
const rules = (text: string, file = 'sample.ts') => scanText(file, text).map((h: { rule: string }) => h.rule);

describe('checkNoHardcodedPasswords rules', () => {
  it('finds a retired-default shaped value and a PasswordNNN! value', () => {
    assert.ok(rules(`const p = ${q(`${word()}@20${27}!`)};`).includes('retired-default-shape'));
    // The same shape in lower case (as a test that lower-cases a dump would write it) is found too.
    assert.ok(rules(`x.includes(${q(`${word().toLowerCase()}@20${27}!`)})`).includes('retired-default-shape'));
    assert.ok(rules(`login(${q(`${'Pass'}word${321}!`)})`).includes('pass-123'));
  });

  it('finds a literal passed to hashPassword and a strong literal on a password line', () => {
    const value = strong();
    assert.ok(rules(`passwordHash: await hashPassword(${q(value)}),`).includes('hash-password-literal'));
    assert.ok(rules(`body: JSON.stringify({ email, password: ${q(value)} }),`).includes('password-literal'));
    assert.deepEqual(rules('passwordHash: await hashPassword(PW_TEST),'), []);
    assert.deepEqual(rules('const passwordHash = await hashPassword(`${prefix}${suffix}`);'), []);
  });

  it('does not flag paths, file names or words on lines about passwords', () => {
    assert.deepEqual(rules("// see `src/server/passwordService.ts` and 'docs/Password_Guide-2.md'"), []);
    assert.deepEqual(rules("const label = 'Initial password (never shown again)';"), []);
    assert.equal(looksLikeStrongPassword(strong()), true);
    assert.equal(looksLikeStrongPassword('all-lower-case-1'), false);
    assert.equal(looksLikeStrongPassword('<your-password>'), false);
    // A dotted issuer / namespace name next to JWT_SECRET in a bundle is not a password.
    const dotted = `${word()}.${word()}${randomBytes(1)[0] % 10}.${word()}`;
    assert.equal(looksLikeStrongPassword(dotted), false);
    assert.deepEqual(rules(`const JWT_ISSUER = ${q(dotted)}; // next to JWT_SECRET`), []);
  });

  it('exempts only dotted identifiers of three or more segments with no all-digit segment', () => {
    const digits = () => String(100 + (randomBytes(1)[0] % 900));
    assert.equal(isDottedIdentifier(`${word()}.${word()}9.${word()}`), true);
    assert.equal(isDottedIdentifier(`${word()}.${word()}.${word()}.${word()}`), true);
    // Two segments: not exempt, so a strong two-part value on a password line is still found.
    const twoPart = `${word()}9.${word()}`;
    assert.equal(isDottedIdentifier(twoPart), false);
    assert.ok(rules(`const password = ${q(`${twoPart}!`)};`).includes('password-literal'));
    // An all-digit segment (Word.2026.x style): not exempt.
    const withDigits = `${word()}.${digits()}.${word()}`;
    assert.equal(isDottedIdentifier(withDigits), false);
    // A strong value with a symbol and an all-digit segment is found on a password line.
    const strongDotted = `${word()}.${digits()}.${word()}`;
    assert.equal(isDottedIdentifier(strongDotted), false);
    assert.equal(looksLikeStrongPassword(`${strongDotted}!`), true);
    assert.ok(rules(`const password = ${q(`${strongDotted}!`)};`).includes('password-literal'));
  });

  it('finds a connection string with a real password, not an environment or placeholder one', () => {
    const pw = randomBytes(5).toString('hex');
    assert.ok(rules(`url: 'postgresql://app:${pw}@127.0.0.1:5432/db'`).includes('connection-string-credentials'));
    assert.deepEqual(rules("DATABASE_URL=postgresql://<db-user>:<db-password>@localhost:5432/energya_dev"), []);
    assert.deepEqual(rules('url: postgresql://${POSTGRES_USER:-app}:${POSTGRES_PASSWORD}@db:5432/x'), []);
    assert.deepEqual(rules("const u = 'postgresql://u:p@localhost:5432/eland_test';"), []);
  });

  it('finds a secret variable set to a value, not a placeholder, prompt, flag or empty value', () => {
    assert.ok(rules(`ADMIN_SEED_PASSWORD=${strong()}`, '.env').includes('secret-env-assignment'));
    assert.ok(rules(`export JWT_SECRET='${randomBytes(20).toString('hex')}'`, 'run.sh').includes('secret-env-assignment'));
    for (const ok of [
      'ADMIN_SEED_PASSWORD=change-me-admin-password',
      'JWT_SECRET=<at-least-32-random-characters>',
      '# TEST_ACCOUNTS_PASSWORD=<your-test-password>',
      "$env:ADMIN_SEED_PASSWORD = Read-Host 'Admin seed password' -MaskInput",
      'DEMO_RESET_PASSWORDS=true',
      'TO_SEED_PASSWORD_SUFFIX=',
      'export TEST_ACCOUNTS_PASSWORD="$(cat /secure/file)"',
    ]) {
      assert.deepEqual(rules(ok, '.env.example'), [], ok);
    }
  });

  it('finds a full bcrypt hash and well-known key formats', () => {
    const b64 = './ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const hash = '$2b$10$' + Array.from(randomBytes(53), (b) => b64[b % 64]).join('');
    assert.ok(rules(`const h = '${hash}';`).includes('bcrypt-hash'));
    assert.ok(rules(`key: 'AKIA${randomBytes(8).toString('hex').toUpperCase()}'`).includes('key-format'));
    assert.ok(rules(`-----BEGIN ${'RSA'} PRIVATE KEY-----`).includes('key-format'));
  });

  it('never returns the matched value, only file, line and rule', () => {
    const value = strong();
    const hits = scanText('a.ts', `x\npassword: ${q(value)}`);
    assert.equal(hits.length > 0, true);
    for (const hit of hits) {
      assert.deepEqual(Object.keys(hit).sort(), ['file', 'line', 'rule']);
      assert.equal(JSON.stringify(hit).includes(value), false);
    }
    assert.equal(hits[0].line, 2);
  });

  it('honours the allow-list only for its own file and rule, and every entry has a reason', () => {
    const line = `apiKey: 'sk-${randomBytes(16).toString('hex')}'`;
    assert.deepEqual(rules(line, 'scripts/migrateLocalToSupabaseAuth.test.ts'), []);
    assert.ok(rules(line, 'scripts/other.test.ts').includes('key-format'));
    for (const entry of ALLOW_LIST) {
      assert.ok(entry.file && entry.reason && RULES.some((r: { id: string }) => r.id === entry.rule), JSON.stringify(entry));
    }
  });

  it('scans minified bundles in windows', () => {
    const bundle = 'a'.repeat(5000) + `defaultPassword:${q(`${word()}@20${26}!`)},` + 'b'.repeat(5000);
    const hits = scanMinified('dist/assets/index.js', bundle);
    assert.ok(hits.some((h: { rule: string }) => h.rule === 'retired-default-shape'));
    assert.deepEqual(scanMinified('dist/assets/index.js', 'a'.repeat(9000)), []);
  });
});

describe('checkNoHardcodedPasswords --dir (an unpacked ZIP)', () => {
  it('reports a .git folder and patch / bundle files as findings, without reading them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-secrets-'));
    try {
      mkdirSync(join(dir, '.git'));
      writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/x\n');
      mkdirSync(join(dir, 'out'));
      writeFileSync(join(dir, 'out', 'change.patch'), 'diff --git a/x b/x\n');
      writeFileSync(join(dir, 'repo.bundle'), 'bundle');
      writeFileSync(join(dir, 'clean.ts'), 'export const x = 1;\n');
      const { base, files, history } = listFiles({ root, dir, includeDist: false });
      assert.deepEqual([...history].sort(), ['.git', 'out/change.patch', 'repo.bundle']);
      const hits = [...historyFindings(history), ...scanFiles(base, files)];
      assert.deepEqual(
        hits.map((h: { file: string; rule: string }) => `${h.file} ${h.rule}`).sort(),
        ['.git git-history-or-patch', 'out/change.patch git-history-or-patch', 'repo.bundle git-history-or-patch']
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a node_modules folder without reading it, and every real .env file (not *.example)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-secrets-'));
    try {
      mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
      mkdirSync(join(dir, 'deploy'));
      writeFileSync(join(dir, '.env'), 'NODE_ENV=development\n');
      writeFileSync(join(dir, 'deploy', '.env.production'), 'NODE_ENV=production\n');
      writeFileSync(join(dir, '.env.example'), 'NODE_ENV=development\n');
      writeFileSync(join(dir, 'deploy', '.env.local.example'), 'NODE_ENV=development\n');
      writeFileSync(join(dir, 'clean.ts'), 'export const x = 1;\n');
      const listed = listFiles({ root, dir, includeDist: false });
      assert.deepEqual(listed.nodeModules, ['node_modules']);
      assert.ok(!listed.files.some((f: string) => f.startsWith('node_modules/')));
      assert.deepEqual([...listed.envFiles].sort(), ['.env', 'deploy/.env.production']);
      const hits = [...dirFindings(listed), ...scanFiles(listed.base, listed.files)];
      assert.deepEqual(
        hits.map((h: { file: string; rule: string }) => `${h.file} ${h.rule}`).sort(),
        ['.env env-file', 'deploy/.env.production env-file', 'node_modules node-modules-present']
      );
      assert.equal(isRealEnvFileName('.env'), true);
      assert.equal(isRealEnvFileName('.env.staging'), true);
      assert.equal(isRealEnvFileName('.env.example'), false);
      assert.equal(isRealEnvFileName('env.standalone.example'), false);
      assert.equal(isRealEnvFileName('.envrc'), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('a clean folder passes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'check-secrets-'));
    try {
      writeFileSync(join(dir, 'clean.ts'), 'export const x = 1;\n');
      const listed = listFiles({ root, dir, includeDist: false });
      assert.deepEqual(listed.history, []);
      assert.deepEqual(dirFindings(listed), []);
      assert.deepEqual(scanFiles(listed.base, listed.files), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('checkNoHardcodedPasswords on this repository', () => {
  it('finds no hard-coded password, secret or credential in the tracked files (dist/ is rebuilt separately)', () => {
    const { base, files } = listFiles({ root, dir: undefined, includeDist: false });
    assert.ok(files.length > 100);
    const hits = scanFiles(base, files);
    assert.deepEqual(hits, [], hits.map((h: { file: string; line: number | string; rule: string }) => `${h.file}:${h.line} ${h.rule}`).join('\n'));
  });

  it('does not treat a minified code fragment between two string literals as a password', () => {
    const fragment = [',read', 'Only:!0,val', 'ue:x,class', 'Name:'].join('');
    assert.equal(isMinifiedCodeFragment(fragment), true);
    assert.equal(looksLikeStrongPassword(fragment), false);
    // A password-shaped value with one colon and a comma is still caught.
    const pw = ['Qx7', ':Lm2', ',Rt9', '#kd'].join('');
    assert.equal(isMinifiedCodeFragment(pw), false);
    assert.equal(looksLikeStrongPassword(pw), true);
  });
});
