/**
 * Every test account in one run: the Quotation Flow accounts, the role test accounts and the development personas,
 * with the names, departments, roles and teams of docs/handoff/TEST_ACCOUNTS.md.
 *
 *   TEST_ACCOUNTS_PASSWORD='<your password>' npm run seed:test-accounts
 *
 * Passwords (never logged, never stored in the repo):
 * - Quotation Flow accounts and role test accounts: TEST_ACCOUNTS_PASSWORD.
 * - Development personas: the app's own development seed (seedDevelopmentUsers) as before. It runs only outside
 *   production; admin@energya.com and ehab.maher@energya.com only when ADMIN_SEED_PASSWORD is set; standard.test
 *   takes TEST_STANDARD_USER_PASSWORD. An existing persona keeps its password.
 *
 * Idempotent. Order: personas, then the flow teams (they create the department rows), then the role accounts, then
 * the one-time org hierarchy backfill, then each persona's name, department and role as listed.
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import { INSECURE_DEFAULT_SEED_PASSWORDS, seedDevelopmentUsers } from '../src/server/identityService';
import { FLOW_ACCOUNTS, seedQuotationFlowAccounts } from '../src/server/quotationFlowAccounts';
import { TEST_ACCOUNTS, seedTestAccounts } from '../src/server/testAccounts';
import { backfillOrgHierarchy, PHASE3B_ORG_ACCOUNT_MATRIX } from './backfillOrgHierarchy';

dotenv.config();

/** The development personas (identityService seedDevelopmentUsers, customerMigration seedStandardTestCustomer) and their role. */
export const DEV_PERSONA_ACCOUNTS: ReadonlyArray<{ email: string; role: string }> = [
  { email: 'admin@energya.com', role: 'SYSTEM_ADMINISTRATOR' },
  { email: 'ehab.maher@energya.com', role: 'SYSTEM_ADMINISTRATOR' },
  { email: 'sales@energya.com', role: 'SALES_MANAGER' },
  { email: 'm.ahmed@energya.com', role: 'SALES_MANAGER' },
  { email: 'technical@energya.com', role: 'TECHNICAL_OFFICE_ENGINEER' },
  { email: 'k.salem@energya.com', role: 'COSTING_MANAGER' },
  { email: 'n.nabil@energya.com', role: 'PROCUREMENT_MANAGER' },
  { email: 'david.smith@elandcables.com', role: 'CUSTOMER_USER' },
  { email: 'standard.test@energya.local', role: 'CUSTOMER_USER' },
];

/** Name and department each persona is listed with (the org hierarchy matrix). */
export function devPersonaProfile(email: string): { fullName: string; department: string } | null {
  const spec = PHASE3B_ORG_ACCOUNT_MATRIX.find((s) => s.email.toLowerCase() === email.toLowerCase());
  return spec ? { fullName: spec.fullName, department: spec.department } : null;
}

export function assertTestAccountsPassword(raw: string | undefined): string {
  const password = (raw || '').trim();
  if (password.length < 10 || INSECURE_DEFAULT_SEED_PASSWORDS.includes(password)) {
    throw new Error('TEST_ACCOUNTS_PASSWORD must be set to at least 10 characters and not a known default.');
  }
  return password;
}

export async function seedAllTestAccounts(password: string) {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');
  await seedDevelopmentUsers();
  const flow = await seedQuotationFlowAccounts(password);
  const roles = await seedTestAccounts(password);
  await backfillOrgHierarchy(prisma);
  // The backfill renames DEMO-TO only once per database; keep the listed name on every run.
  await prisma.orgTeam.updateMany({ where: { code: 'DEMO-TO' }, data: { name: 'Technical Office Design Team' } });

  const personas: Array<{ email: string; role: string; present: boolean }> = [];
  for (const persona of DEV_PERSONA_ACCOUNTS) {
    const user = await prisma.userAccount.findUnique({ where: { email: persona.email } });
    personas.push({ ...persona, present: Boolean(user) });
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
  for (const p of personas) console.log(`  ${p.email.padEnd(40)} ${p.role.padEnd(26)} ${p.present ? 'ready' : 'not created (see the header of this script)'}`);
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
