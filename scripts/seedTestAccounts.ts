/**
 * Test accounts for every role, for on-premises testing of the standalone package.
 *
 * Opt-in only:   SEED_TEST_ACCOUNTS=1 TEST_ACCOUNTS_PASSWORD='<your password>' npx tsx scripts/seedTestAccounts.ts
 * The Docker entrypoint runs it when SEED_TEST_ACCOUNTS=1.
 *
 * - Idempotent: users are upserted by email; roles and customer links are added if missing.
 * - Every account gets TEST_ACCOUNTS_PASSWORD (never logged, never stored in the repo).
 * - Two customers: C-ELAND (VIP fast track, the governed master) and C-TEST-STD (standard workflow).
 * - The account list is printed (emails and roles only) and documented in deploy/STANDALONE.md.
 */
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../src/server/db';
import { hashPassword } from '../src/domain/passwordService';
import { ensureIdentitySeed, INSECURE_DEFAULT_SEED_PASSWORDS } from '../src/server/identityService';
import { seedGovernedElandCustomer } from '../src/server/customerMigration';
import { ensureDefaultCustomerPortalPermissions } from '../src/server/customerPortalPermissions';
import { seedRegionalTestCustomers } from '../src/server/regionalTestCustomers';

dotenv.config();

const CREATED_BY = 'test-accounts-seed';
const TO_TEAM_CODE = 'DEMO-TO';

export type TestAccount = {
  email: string;
  username: string;
  fullName: string;
  role: string;
  department: string;
  customerCode?: string;
  toPosition?: 'MANAGER' | 'ENGINEER';
};

export const TEST_ACCOUNTS: TestAccount[] = [
  { email: 'admin.test@energya.local', username: 'admin.test', fullName: 'Sherif El-Naggar', role: 'SYSTEM_ADMINISTRATOR', department: 'Administration' },
  { email: 'sales.rep@energya.local', username: 'sales.rep', fullName: 'Dalia Fouad', role: 'SALES_REPRESENTATIVE', department: 'Sales' },
  { email: 'sales.manager@energya.local', username: 'sales.manager', fullName: 'Rania Sobhy', role: 'SALES_MANAGER', department: 'Sales' },
  { email: 'to.engineer@energya.local', username: 'to.engineer', fullName: 'Karim El-Sayed', role: 'TECHNICAL_OFFICE_ENGINEER', department: 'Technical Office', toPosition: 'ENGINEER' },
  { email: 'to.manager@energya.local', username: 'to.manager', fullName: 'Hany Gamal', role: 'TECHNICAL_OFFICE_MANAGER', department: 'Technical Office', toPosition: 'MANAGER' },
  { email: 'costing.user@energya.local', username: 'costing.user', fullName: 'Salma Fathy', role: 'COSTING_USER', department: 'Costing' },
  { email: 'costing.manager@energya.local', username: 'costing.manager', fullName: 'Adel Rashad', role: 'COSTING_MANAGER', department: 'Costing' },
  { email: 'procurement.user@energya.local', username: 'procurement.user', fullName: 'Yara Nabil', role: 'PROCUREMENT_USER', department: 'Procurement' },
  { email: 'procurement.manager@energya.local', username: 'procurement.manager', fullName: 'Omar Khalil', role: 'PROCUREMENT_MANAGER', department: 'Procurement' },
  { email: 'finance.user@energya.local', username: 'finance.user', fullName: 'Mostafa Adel', role: 'FINANCE_USER', department: 'Finance' },
  { email: 'finance.manager@energya.local', username: 'finance.manager', fullName: 'Hassan Ibrahim', role: 'FINANCE_MANAGER', department: 'Finance' },
  { email: 'reports.viewer@energya.local', username: 'reports.viewer', fullName: 'Nourhan Hassan', role: 'REPORT_VIEWER', department: 'Management' },
  { email: 'auditor@energya.local', username: 'auditor', fullName: 'Amr Soliman', role: 'AUDITOR', department: 'Audit' },
  { email: 'customer.vip@energya.local', username: 'customer.vip', fullName: 'Eland', role: 'CUSTOMER_USER', department: 'Commercial Procurement', customerCode: 'C-ELAND' },
  { email: 'customer.std@energya.local', username: 'customer.std', fullName: 'Hossam El-Din', role: 'CUSTOMER_USER', department: 'Commercial Procurement', customerCode: 'C-TEST-STD' },
];

async function ensureStandardCustomer() {
  const prisma = getPrisma()!;
  await prisma.customer.upsert({
    where: { code: 'C-TEST-STD' },
    create: {
      code: 'C-TEST-STD',
      name: 'Energya Test Customer (Standard)',
      type: 'EPC_CUSTOMER',
      status: 'ACTIVE',
      defaultCurrency: 'USD',
      defaultIncoterm: 'EXW',
      paymentTerms: '30 days',
      allowedQuotationCurrencies: ['USD', 'EGP'],
      defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
      createdBy: CREATED_BY,
    },
    update: { defaultInquiryProcessCode: 'STANDARD_WORKFLOW' },
  });
}

async function main() {
  if (process.env.SEED_TEST_ACCOUNTS !== '1' && process.env.SEED_TEST_ACCOUNTS !== 'true') {
    console.log('[test-accounts] SEED_TEST_ACCOUNTS is not set; nothing to do.');
    return;
  }
  const password = (process.env.TEST_ACCOUNTS_PASSWORD || '').trim();
  if (password.length < 10 || INSECURE_DEFAULT_SEED_PASSWORDS.includes(password)) {
    throw new Error('TEST_ACCOUNTS_PASSWORD must be set to at least 10 characters and not a known default.');
  }
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');

  await ensureIdentitySeed();
  await seedGovernedElandCustomer();
  await ensureStandardCustomer();
  await seedRegionalTestCustomers(prisma);

  const passwordHash = await hashPassword(password);
  const rows: string[] = [];
  for (const acc of TEST_ACCOUNTS) {
    const role = await prisma.role.findUnique({ where: { code: acc.role } });
    if (!role) throw new Error(`Role ${acc.role} is missing after identity seed.`);
    const customer = acc.customerCode ? await prisma.customer.findUnique({ where: { code: acc.customerCode } }) : null;
    if (acc.customerCode && !customer) throw new Error(`Customer ${acc.customerCode} is missing.`);
    const userType = customer ? 'customer' : 'internal';
    const user = await prisma.userAccount.upsert({
      where: { email: acc.email },
      create: {
        email: acc.email,
        username: acc.username,
        fullName: acc.fullName,
        passwordHash,
        passwordChangedAt: new Date(),
        userType,
        department: acc.department,
        customerId: customer?.id,
        createdBy: CREATED_BY,
        isActive: true,
        status: 'ACTIVE',
        isLocked: false,
        failedLoginAttempts: 0,
      },
      update: {
        fullName: acc.fullName,
        passwordHash,
        passwordChangedAt: new Date(),
        userType,
        department: acc.department,
        customerId: customer?.id ?? undefined,
        isActive: true,
        status: 'ACTIVE',
        isLocked: false,
        failedLoginAttempts: 0,
      },
    });
    const hasRole = await prisma.userRole.findFirst({ where: { userId: user.id, roleId: role.id } });
    if (!hasRole) await prisma.userRole.create({ data: { userId: user.id, roleId: role.id, assignedBy: CREATED_BY } });
    if (customer) {
      await prisma.$transaction(async (tx) => {
        const link = await tx.customerUser.upsert({
          where: { customerId_userAccountId: { customerId: customer.id, userAccountId: user.id } },
          create: { customerId: customer.id, userAccountId: user.id, status: 'ACTIVE', assignedBy: CREATED_BY },
          update: { status: 'ACTIVE' },
        });
        await ensureDefaultCustomerPortalPermissions(tx, link.id, CREATED_BY);
      });
    }
    if (acc.toPosition) {
      // rc6: create the demo Technical Office team on a fresh database so to.manager can assign to.engineer.
      let team = await prisma.orgTeam.findUnique({ where: { code: TO_TEAM_CODE } });
      if (!team) {
        const department = await prisma.orgDepartment.findUnique({ where: { code: 'TECHNICAL_OFFICE' } });
        if (department) {
          team = await prisma.orgTeam.create({ data: { code: TO_TEAM_CODE, name: 'Technical Office — Test team', departmentId: department.id } });
        }
      }
      if (team) {
        await prisma.orgTeamMember.upsert({
          where: { teamId_userId: { teamId: team.id, userId: user.id } },
          create: { teamId: team.id, userId: user.id, position: acc.toPosition, isActive: true },
          update: { position: acc.toPosition, isActive: true },
        });
      }
    }
    rows.push(`  ${acc.username.padEnd(22)} ${acc.email.padEnd(36)} ${acc.role}${acc.customerCode ? ` (${acc.customerCode})` : ''}`);
  }
  console.log('[test-accounts] Ready (password = TEST_ACCOUNTS_PASSWORD from .env):');
  for (const r of rows) console.log(r);
}

main()
  .catch((err) => {
    console.error('[test-accounts]', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
