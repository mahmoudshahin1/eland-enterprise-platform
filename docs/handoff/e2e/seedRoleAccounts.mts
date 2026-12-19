// Every test account (scripts/seedAllTestAccounts.ts: the Quotation Flow accounts, the role test accounts and the
// development personas) on the e2e database only, with TEST_ACCOUNTS_PASSWORD. Idempotent.
// E2E_APP is the app checkout to take the seed from (default: the build machine's clean install, see README "Paths").
const APP = process.env.E2E_APP || '/home/user/fresh/energya-quotation-technical-office';
if (!/\/eland_e2e(\?|$)/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing: DATABASE_URL must point at eland_e2e');
const { assertTestAccountsPassword, seedAllTestAccounts } = await import(`${APP}/scripts/seedAllTestAccounts.ts`);
const { disconnectPrisma } = await import(`${APP}/src/server/db.ts`);
try {
  const { flow, roles, personas } = await seedAllTestAccounts(assertTestAccountsPassword(process.env.TEST_ACCOUNTS_PASSWORD));
  for (const r of [...flow, ...roles]) console.log('ok', r.username, r.role);
  for (const p of personas) console.log(p.present ? 'ok' : 'missing', p.email, p.role);
} finally {
  await disconnectPrisma();
}
