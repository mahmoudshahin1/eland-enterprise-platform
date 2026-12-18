// Adds the role test accounts the flow seed lacks (admin, finance, auditor, report viewer) to eland_e2e only,
// with TEST_ACCOUNTS_PASSWORD. No team or customer changes. Idempotent.
import { getPrisma, disconnectPrisma } from '/home/user/fresh/energya-quotation-technical-office/src/server/db';
import { hashPassword } from '/home/user/fresh/energya-quotation-technical-office/src/domain/passwordService';
if (!/\/eland_e2e(\?|$)/.test(process.env.DATABASE_URL || '')) throw new Error('Refusing: DATABASE_URL must point at eland_e2e');
const pw = process.env.TEST_ACCOUNTS_PASSWORD; if (!pw) throw new Error('no TEST_ACCOUNTS_PASSWORD');
const prisma = getPrisma()!;
const accs = [
  { email: 'admin.test@energya.local', username: 'admin.test', fullName: 'Sherif El-Naggar', role: 'SYSTEM_ADMINISTRATOR', department: 'Administration' },
  { email: 'finance.user@energya.local', username: 'finance.user', fullName: 'Mostafa Adel', role: 'FINANCE_USER', department: 'Finance' },
  { email: 'finance.manager@energya.local', username: 'finance.manager', fullName: 'Hassan Ibrahim', role: 'FINANCE_MANAGER', department: 'Finance' },
  { email: 'auditor@energya.local', username: 'auditor', fullName: 'Amr Soliman', role: 'AUDITOR', department: 'Audit' },
  { email: 'reports.viewer@energya.local', username: 'reports.viewer', fullName: 'Nourhan Hassan', role: 'REPORT_VIEWER', department: 'Management' },
];
const passwordHash = await hashPassword(pw);
for (const a of accs) {
  const role = await prisma.role.findUnique({ where: { code: a.role } });
  const u = await prisma.userAccount.upsert({ where: { email: a.email },
    create: { email: a.email, username: a.username, fullName: a.fullName, passwordHash, passwordChangedAt: new Date(), userType: 'internal', department: a.department, createdBy: 'e2e-roles-seed', isActive: true, status: 'ACTIVE', isLocked: false, failedLoginAttempts: 0 },
    update: { passwordHash, isActive: true, status: 'ACTIVE', isLocked: false, failedLoginAttempts: 0 } });
  if (!(await prisma.userRole.findFirst({ where: { userId: u.id, roleId: role!.id } }))) await prisma.userRole.create({ data: { userId: u.id, roleId: role!.id, assignedBy: 'e2e-roles-seed' } });
  console.log('ok', a.username, a.role);
}
await disconnectPrisma();
