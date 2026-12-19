/**
 * Every test account in one run: the Quotation Flow accounts, the role test accounts and the development personas,
 * with the names, departments, roles and teams of docs/handoff/TEST_ACCOUNTS.md.
 *
 *   TEST_ACCOUNTS_PASSWORD='<your password>' npm run seed:test-accounts
 *
 * Passwords (never logged, never stored in the repo):
 * - Quotation Flow accounts and role test accounts: TEST_ACCOUNTS_PASSWORD.
 * - Development personas: the app's own development seed (seedDevelopmentUsers), only outside production, each from
 *   the environment (src/server/personaPasswordRules.mjs): admin@energya.com and ehab.maher@energya.com from
 *   ADMIN_SEED_PASSWORD; the sales, technical, costing, procurement and Eland customer personas from their own
 *   DEMO_*_PASSWORD, else TEST_ACCOUNTS_PASSWORD. A persona whose variables are unset (or under 8 characters, or
 *   trivial) is not created. standard.test takes TEST_STANDARD_USER_PASSWORD. An existing persona keeps its password.
 *
 * Safety: refuses when NODE_ENV=production, and unless the database name ends in _dev, _test or _e2e (energya_dev,
 * eland_test, eland_e2e) or SEED_TEST_ACCOUNTS=1 (or true) is set; the name is read from DATABASE_URL, or from
 * DATABASE_URL_UNPOOLED when DATABASE_URL is unset (src/server/db.ts connects the same way). Personas are renamed and
 * given roles only when the development identity seed is allowed (isDevelopmentIdentitySeedAllowed) and only if the
 * dev or demo seed created them; any other user with the same email (the production administrator, a real account) is left as it is.
 *
 * Idempotent. Order: personas, then the flow teams (they create the department rows), then the role accounts, then
 * the one-time org hierarchy backfill, then each persona's name, department and role as listed.
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import { isDevelopmentIdentitySeedAllowed, seedDevelopmentUsers } from '../src/server/identityService';
import { isInsecureSeedPassword } from '../src/server/seedPasswordPolicy';
import { FLOW_ACCOUNTS, seedQuotationFlowAccounts } from '../src/server/quotationFlowAccounts';
import { DEV_PERSONA_ACCOUNTS, devPersonaProfile, isDevSeededUser } from '../src/server/devPersonaAccounts';
import { TEST_ACCOUNTS, seedTestAccounts } from '../src/server/testAccounts';
import { backfillOrgHierarchy } from './backfillOrgHierarchy';
import { decideTestAccountSeed } from './lib/testDatabaseGuard.mjs';

dotenv.config();

export function assertTestAccountsPassword(raw: string | undefined): string {
  const password = (raw || '').trim();
  if (password.length < 10 || isInsecureSeedPassword(password)) {
    throw new Error('TEST_ACCOUNTS_PASSWORD must be set to at least 10 characters and not a trivial value.');
  }
  return password;
}

/** Throws unless this database may receive the test accounts (see the header). */
export function assertTestAccountSeedAllowed(env: NodeJS.ProcessEnv = process.env): void {
  const decision = decideTestAccountSeed({ databaseUrl: env.DATABASE_URL, databaseUrlUnpooled: env.DATABASE_URL_UNPOOLED, nodeEnv: env.NODE_ENV, optIn: env.SEED_TEST_ACCOUNTS });
  if ('reason' in decision) throw new Error(`Refusing to seed test accounts: ${decision.reason}`);
}

export async function seedAllTestAccounts(password: string) {
  assertTestAccountSeedAllowed();
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');
  await seedDevelopmentUsers();
  const flow = await seedQuotationFlowAccounts(password);
  const roles = await seedTestAccounts(password);
  await backfillOrgHierarchy(prisma);
  // The backfill renames DEMO-TO only once per database; keep the listed name on every run.
  await prisma.orgTeam.updateMany({ where: { code: 'DEMO-TO' }, data: { name: 'Technical Office Design Team' } });

  const personas: Array<{ email: string; role: string; present: boolean }> = [];
  const personasAllowed = isDevelopmentIdentitySeedAllowed();
  for (const persona of DEV_PERSONA_ACCOUNTS) {
    const found = await prisma.userAccount.findUnique({ where: { email: persona.email } });
    // Only users the development or demo seed created; never a real or production account with the same email.
    const user = personasAllowed && found && isDevSeededUser(found) ? found : null;
    personas.push({ email: persona.email, role: persona.role, present: Boolean(user) });
    if (!user) continue;
    const profile = devPersonaProfile(persona.email);
    if (profile && (user.fullName !== profile.fullName || user.department !== profile.department)) {
      await prisma.userAccount.update({ where: { id: user.id }, data: profile });
    }
    const role = await prisma.role.findUnique({ where: { code: persona.role } });
    if (role && !(await prisma.userRole.findFirst({ where: { userId: user.id, roleId: role.id } }))) {
      await prisma.userRole.create({ data: { userId: user.id, roleId: role.id, assignedBy: 'all-test-accounts-seed' } });
    }
  }
  return { flow, roles, personas };
}

async function main() {
  const password = assertTestAccountsPassword(process.env.TEST_ACCOUNTS_PASSWORD);
  const { flow, roles, personas } = await seedAllTestAccounts(password);
  console.log(`[test-accounts] Quotation Flow accounts (${flow.length}, password = TEST_ACCOUNTS_PASSWORD):`);
  for (const r of flow) console.log(`  ${r.email.padEnd(40)} ${r.role.padEnd(26)} ${r.teams.join(', ')}`);
  console.log(`[test-accounts] Role test accounts (${roles.length}, password = TEST_ACCOUNTS_PASSWORD):`);
  for (const r of roles) console.log(`  ${r.email.padEnd(40)} ${r.role}${r.customerCode ? ` (${r.customerCode})` : ''}`);
  console.log('[test-accounts] Development personas (their own development-seed passwords):');
  for (const p of personas) console.log(`  ${p.email.padEnd(40)} ${p.role.padEnd(26)} ${p.present ? 'ready' : 'not created by the development seed, left as it is (see the header of this script)'}`);
  const expected = FLOW_ACCOUNTS.length + TEST_ACCOUNTS.length + DEV_PERSONA_ACCOUNTS.length;
  console.log(`[test-accounts] ${flow.length + roles.length + personas.filter((p) => p.present).length} of ${expected} accounts ready.`);
}

if (process.argv[1]?.endsWith('seedAllTestAccounts.ts')) {
  main()
    .catch((err) => {
      console.error('[test-accounts]', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await disconnectPrisma();
    });
}
