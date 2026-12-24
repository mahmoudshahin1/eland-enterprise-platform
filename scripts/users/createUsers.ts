/**
 * Idempotent demo/owner user upsert from a local CSV (never committed).
 *
 *   npm run users:create
 *   npm run users:create -- path/to/users.csv
 *
 * CSV columns: email,name,role,customerCode,password
 * Prints created/updated emails only — never passwords.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../../src/server/db';
import { hashPassword } from '../../src/domain/passwordService';
import { parseCsv } from './usersCsv';

dotenv.config();

const CREATED_BY = 'users-create';
const TEAM_CODE = 'DEMO-TO';

function usernameFromEmail(email: string): string {
  return email;
}

function toPositionForRole(role: string): 'MANAGER' | 'ENGINEER' | null {
  if (role === 'TECHNICAL_OFFICE_MANAGER') return 'MANAGER';
  if (role === 'TECHNICAL_OFFICE_ENGINEER') return 'ENGINEER';
  return null;
}

async function main() {
  const csvPath = path.resolve(
    process.argv[2] || path.join(process.cwd(), 'scripts', 'users', 'users.csv')
  );
  if (!fs.existsSync(csvPath)) {
    throw new Error(`CSV not found: ${csvPath}. Copy users.example.csv to users.csv and fill locally.`);
  }

  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');

  const rows = parseCsv(fs.readFileSync(csvPath, 'utf8'));
  const created: string[] = [];
  const updated: string[] = [];

  for (const row of rows) {
    const role = await prisma.role.findUnique({ where: { code: row.role } });
    if (!role) throw new Error(`Unknown role code (not inventing): ${row.role} for ${row.email}`);

    let customerId: string | null = null;
    if (row.customerCode) {
      const customer = await prisma.customer.findUnique({ where: { code: row.customerCode } });
      if (!customer) throw new Error(`Customer not found: ${row.customerCode} for ${row.email}`);
      customerId = customer.id;
    }

    const passwordHash = await hashPassword(row.password);
    const existing = await prisma.userAccount.findUnique({ where: { email: row.email } });
    const userType = customerId ? 'customer' : 'internal';

    let userId: string;
    if (!existing) {
      const user = await prisma.userAccount.create({
        data: {
          email: row.email,
          username: usernameFromEmail(row.email),
          fullName: row.name,
          passwordHash,
          passwordChangedAt: new Date(),
          userType,
          department: customerId
            ? 'Commercial Procurement'
            : row.role.startsWith('TECHNICAL_OFFICE')
              ? 'Technical Office'
              : row.role.startsWith('COSTING')
                ? 'Costing'
                : row.role.startsWith('SALES')
                  ? 'Sales'
                  : 'Administration',
          customerId: customerId ?? undefined,
          createdBy: CREATED_BY,
          isActive: true,
          status: 'ACTIVE',
          isLocked: false,
          failedLoginAttempts: 0,
        },
      });
      userId = user.id;
      created.push(row.email);
    } else {
      await prisma.userAccount.update({
        where: { id: existing.id },
        data: {
          fullName: row.name,
          passwordHash,
          passwordChangedAt: new Date(),
          userType,
          customerId: customerId ?? existing.customerId,
          isActive: true,
          status: 'ACTIVE',
          isLocked: false,
          failedLoginAttempts: 0,
        },
      });
      userId = existing.id;
      updated.push(row.email);
    }

    const existingRole = await prisma.userRole.findFirst({
      where: { userId, roleId: role.id },
    });
    if (!existingRole) {
      await prisma.userRole.create({
        data: { userId, roleId: role.id, assignedBy: CREATED_BY },
      });
    }

    if (customerId) {
      await prisma.customerUser.upsert({
        where: { customerId_userAccountId: { customerId, userAccountId: userId } },
        create: {
          customerId,
          userAccountId: userId,
          status: 'ACTIVE',
          assignedBy: CREATED_BY,
        },
        update: { status: 'ACTIVE' },
      });
    }

    const position = toPositionForRole(row.role);
    if (position) {
      const team = await prisma.orgTeam.findUnique({ where: { code: TEAM_CODE } });
      if (team) {
        await prisma.orgTeamMember.upsert({
          where: { teamId_userId: { teamId: team.id, userId } },
          create: { teamId: team.id, userId, position, isActive: true },
          update: { position, isActive: true },
        });
      }
    }
  }

  for (const email of created) console.log(`created ${email}`);
  for (const email of updated) console.log(`updated ${email}`);
  console.log(`done created=${created.length} updated=${updated.length}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
