/**
 * Sample accounts for the Technical Office path (Sales, Technical Office, Costing, Procurement, Planning),
 * split by team. Opt-in only:
 *
 *   SEED_QUOTATION_FLOW_ACCOUNTS=1 TEST_ACCOUNTS_PASSWORD='<your password>' npx tsx scripts/seedQuotationFlowAccounts.ts
 *
 * Every account gets TEST_ACCOUNTS_PASSWORD (never logged, never stored in the repo).
 * The list below is printed with emails, roles and teams only.
 */
import dotenv from 'dotenv';
import { disconnectPrisma } from '../src/server/db';
import { INSECURE_DEFAULT_SEED_PASSWORDS } from '../src/server/identityService';
import { seedQuotationFlowAccounts } from '../src/server/quotationFlowAccounts';

dotenv.config();

async function main() {
  if (process.env.SEED_QUOTATION_FLOW_ACCOUNTS !== '1' && process.env.SEED_QUOTATION_FLOW_ACCOUNTS !== 'true') {
    console.log('[quotation-flow-accounts] SEED_QUOTATION_FLOW_ACCOUNTS is not set; nothing to do.');
    return;
  }
  const password = (process.env.TEST_ACCOUNTS_PASSWORD || '').trim();
  if (password.length < 10 || INSECURE_DEFAULT_SEED_PASSWORDS.includes(password)) {
    throw new Error('TEST_ACCOUNTS_PASSWORD must be set to at least 10 characters and not a known default.');
  }
  const rows = await seedQuotationFlowAccounts(password);
  console.log('[quotation-flow-accounts] Ready (password = TEST_ACCOUNTS_PASSWORD):');
  for (const r of rows) console.log(`  ${r.username.padEnd(26)} ${r.email.padEnd(40)} ${r.role.padEnd(26)} ${r.teams.join(', ')}`);
}

main()
  .catch((err) => {
    console.error('[quotation-flow-accounts]', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
