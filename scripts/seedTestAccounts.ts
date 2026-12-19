/**
 * Test accounts for every role, for on-premises testing of the standalone package.
 *
 * Opt-in only (SEED_TEST_ACCOUNTS=1 or true):   SEED_TEST_ACCOUNTS=1 TEST_ACCOUNTS_PASSWORD='<your password>' npx tsx scripts/seedTestAccounts.ts
 * The Docker entrypoint runs it when SEED_TEST_ACCOUNTS=1. The accounts and the seeding live in
 * src/server/testAccounts.ts; `npm run seed:test-accounts` seeds these together with every other test account.
 *
 * - Every account gets TEST_ACCOUNTS_PASSWORD (never logged, never stored in the repo).
 * - The account list is printed (emails and roles only) and documented in deploy/STANDALONE.md.
 */
import dotenv from 'dotenv';
import { disconnectPrisma } from '../src/server/db';
import { INSECURE_DEFAULT_SEED_PASSWORDS } from '../src/server/identityService';
import { seedTestAccounts } from '../src/server/testAccounts';
import { isTestAccountSeedOptIn } from './lib/testDatabaseGuard.mjs';

export { TEST_ACCOUNTS, type TestAccount } from '../src/server/testAccounts';

dotenv.config();

async function main() {
  if (!isTestAccountSeedOptIn(process.env.SEED_TEST_ACCOUNTS)) {
    console.log('[test-accounts] SEED_TEST_ACCOUNTS is not set; nothing to do.');
    return;
  }
  const password = (process.env.TEST_ACCOUNTS_PASSWORD || '').trim();
  if (password.length < 10 || INSECURE_DEFAULT_SEED_PASSWORDS.includes(password)) {
    throw new Error('TEST_ACCOUNTS_PASSWORD must be set to at least 10 characters and not a known default.');
  }
  const rows = await seedTestAccounts(password);
  console.log('[test-accounts] Ready (password = TEST_ACCOUNTS_PASSWORD from .env):');
  for (const r of rows) console.log(`  ${r.username.padEnd(22)} ${r.email.padEnd(36)} ${r.role}${r.customerCode ? ` (${r.customerCode})` : ''}`);
}

if (process.argv[1]?.endsWith('seedTestAccounts.ts')) {
  main()
    .catch((err) => {
      console.error('[test-accounts]', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectPrisma();
    });
}
