// The full registered suite on a prepared database (FAILING_TESTS_REPORT.md, groups 1-6).
//
//   DATABASE_URL=... DATABASE_URL_UNPOOLED=... TEST_ACCOUNTS_PASSWORD=... ADMIN_SEED_PASSWORD=... npm run test:full
//   (set the passwords in the shell; ADMIN_SEED_PASSWORD and a usable value for every other persona group
//   (DEMO_*_PASSWORD or TEST_ACCOUNTS_PASSWORD) are checked before anything runs, even with TEST_FULL_SKIP_PREPARE=1,
//   because the suites that sign in as those personas would otherwise skip)
//
// Many DB-backed tests read the standard seed, the official master workbooks and the sample accounts; on an
// empty database they fail for that reason alone. This runs, in order and stopping at the first failure:
//   1. prisma migrate deploy
//   2. prisma db seed                      (parameter masters and VOLTAGE/FAMILY rules)
//   3. scripts/importAllMasters.ts         (the official Cable List, Cable BOM, Raw Materials, Drums)
//   4. scripts/seedAllTestAccounts.ts      (every test account; needs TEST_ACCOUNTS_PASSWORD)
//   5. scripts/approveImportedCablesForTests.ts   (imported cables wait for the Technical Office manager; approved as the test one)
//   6. scripts/runRegisteredTests.mjs      (the registered suite, as `npm test`)
// TEST_FULL_SKIP_PREPARE=1 skips steps 1-5 on a database already prepared.
// Safety: refuses when NODE_ENV=production, when DATABASE_URL_UNPOOLED names another database or host than
// DATABASE_URL (every step gets DATABASE_URL_UNPOOLED, defaulting to DATABASE_URL, so .env cannot fill it), and unless the database name ends in _test, _dev or _e2e (eland_test,
// energya_dev, eland_e2e) or TEST_FULL_CONFIRM_DB equals the database name. Warns when the host is not localhost.
// Two groups need more than this, by design: the Import Center tests refuse any database not named energya_dev
// (group 4), and importCenter/routes.http needs data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx (group 5).
// Never put the database URL or the password in a committed file.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decideFullTestRun, fullTestStepEnv } from './lib/testDatabaseGuard.mjs';
import {
  PERSONA_PASSWORD_ENV,
  firstUsablePassword,
  nonAdminPersonaGroupsWithoutPassword,
} from '../src/server/personaPasswordRules.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const tsxCli = require.resolve('tsx/cli');
const prismaCli = require.resolve('prisma/build/index.js');

function fail(message) {
  console.error(`[test:full] ${message}`);
  process.exit(1);
}

if (!process.env.DATABASE_URL) fail('DATABASE_URL is not set.');
const decision = decideFullTestRun({
  databaseUrl: process.env.DATABASE_URL,
  databaseUrlUnpooled: process.env.DATABASE_URL_UNPOOLED,
  nodeEnv: process.env.NODE_ENV,
  confirmDb: process.env.TEST_FULL_CONFIRM_DB,
});
if (!decision.ok) fail(`Refusing: ${decision.reason}`);
for (const warning of decision.warnings) console.warn(`[test:full] Warning: ${warning}`);
const dbName = decision.dbName;
// The administrator persona of the database suites reads ADMIN_SEED_PASSWORD (the seed creates admin@energya.com from
// it); without a usable value the suites that sign in as the administrator would skip silently, so stop here, also
// with TEST_FULL_SKIP_PREPARE.
if (!firstUsablePassword(PERSONA_PASSWORD_ENV.admin, process.env)) {
  fail('ADMIN_SEED_PASSWORD is not set to a usable value (at least 8 characters, not trivial); the database suites sign in with it.');
}
// The same for every other persona group (sales, tech, costing, procurement, customer): each needs one usable value
// among its variables, or the suites that sign in as it would skip. Names the variables, never a value.
const personasWithoutPassword = nonAdminPersonaGroupsWithoutPassword(process.env);
if (personasWithoutPassword.length > 0) {
  const groups = personasWithoutPassword.map((g) => `${g.key} (${g.variables.join(' or ')})`).join('; ');
  fail(`No usable password (at least 8 characters, not trivial) for: ${groups}. Set TEST_ACCOUNTS_PASSWORD or the DEMO_*_PASSWORD named.`);
}

function run(label, args, extraEnv = {}) {
  console.log(`\n[test:full] ${label}`);
  // DATABASE_URL_UNPOOLED is always set (to itself or DATABASE_URL) so .env cannot fill it with another database.
  const env = fullTestStepEnv(process.env, extraEnv);
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env, windowsHide: true });
  if (result.error || result.status !== 0) fail(`${label} failed${result.error ? `: ${result.error.message}` : ` (status ${result.status})`}.`);
}

if (process.env.TEST_FULL_SKIP_PREPARE !== '1') {
  if (!process.env.TEST_ACCOUNTS_PASSWORD) fail('TEST_ACCOUNTS_PASSWORD is not set (the sample accounts need it).');
  run('prisma migrate deploy', [prismaCli, 'migrate', 'deploy']);
  run('prisma db seed', [prismaCli, 'db', 'seed']);
  run('official master workbooks', [tsxCli, 'scripts/importAllMasters.ts']);
  // The database passed the check above (test name or TEST_FULL_CONFIRM_DB), so the seed may write to it.
  run('test accounts', [tsxCli, 'scripts/seedAllTestAccounts.ts'], { SEED_TEST_ACCOUNTS: '1' });
  run('approve the imported cables', [tsxCli, 'scripts/approveImportedCablesForTests.ts']);
}

if (dbName !== 'energya_dev') console.log('[test:full] Note: the Import Center tests (group 4) run only on a database named energya_dev.');
if (!existsSync(join(root, 'data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx'))) {
  console.log('[test:full] Note: importCenter/routes.http (group 5) needs data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx.');
}

run('registered suite', [join(root, 'scripts/runRegisteredTests.mjs')]);
