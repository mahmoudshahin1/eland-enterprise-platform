// Every test account (scripts/seedAllTestAccounts.ts: the Quotation Flow accounts, the role test accounts and the
// development personas) on the e2e database only, with TEST_ACCOUNTS_PASSWORD. Idempotent.
// The seed is taken from the app checkout E2E_APP_ROOT (default: this repository). Refuses unless DATABASE_URL is a
// test database whose name ends in _e2e (assertE2eDatabase).
import { appImport, assertE2eDatabase } from './e2eEnv.mjs';
await assertE2eDatabase();
const { assertTestAccountsPassword, seedAllTestAccounts } = await appImport('scripts/seedAllTestAccounts.ts');
const { disconnectPrisma } = await appImport('src/server/db.ts');
try {
  const { flow, roles, personas } = await seedAllTestAccounts(assertTestAccountsPassword(process.env.TEST_ACCOUNTS_PASSWORD));
  for (const r of [...flow, ...roles]) console.log('ok', r.username, r.role);
  for (const p of personas) console.log(p.present ? 'ok' : 'missing', p.email, p.role);
} finally {
  await disconnectPrisma();
}
