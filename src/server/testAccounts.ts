/**
 * Test accounts for every role, for on-premises testing of the standalone package (moved from
 * scripts/seedTestAccounts.ts so the one test-account seed, scripts/seedAllTestAccounts.ts, can reuse it).
 *
 * - Idempotent: users are upserted by email; roles and customer links are added if missing.
 * - Every account gets the password the caller passes (TEST_ACCOUNTS_PASSWORD; never logged, never stored in the repo).
 * - Two customers: C-ELAND (VIP fast track, the governed master) and C-TEST-STD (standard workflow).
 */
import { getPrisma } from './db';
import { hashPassword } from '../domain/passwordService';
import { ensureIdentitySeed } from './identityService';
import { seedGovernedElandCustomer } from './customerMigration';
import { ensureDefaultCustomerPortalPermissions } from './customerPortalPermissions';
import { seedRegionalTestCustomers } from './regionalTestCustomers';

const CREATED_BY = 'test-accounts-seed';
const TO_TEAM_CODE = 'DEMO-TO';
/** The name the org hierarchy backfill gives DEMO-TO (scripts/backfillOrgHierarchy.ts). */
const TO_TEAM_NAME = 'Technical Office Design Team';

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
  { email: 'customer.vip@energya.local', username: 'customer.vip', fullName: 'Eland', role: 'CUSTOMER_USER', department: 'External Customer', customerCode: 'C-ELAND' },
  { email: 'customer.std@energya.local', username: 'customer.std', fullName: 'Hossam El-Din', role: 'CUSTOMER_USER', department: 'External Customer', customerCode: 'C-TEST-STD' },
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

export async function seedTestAccounts(password: string) {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');

  await ensureIdentitySeed();
  await seedGovernedElandCustomer();
  await ensureStandardCustomer();
  await seedRegionalTestCustomers(prisma);

  const passwordHash = await hashPassword(password);
  const rows: Array<{ username: string; email: string; role: string; customerCode?: string }> = [];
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
          team = await prisma.orgTeam.create({ data: { code: TO_TEAM_CODE, name: TO_TEAM_NAME, departmentId: department.id } });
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
    rows.push({ username: acc.username, email: acc.email, role: acc.role, customerCode: acc.customerCode });
  }
  return rows;
}
