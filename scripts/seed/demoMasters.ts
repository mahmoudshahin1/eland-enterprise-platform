/**
 * DM-1a: idempotent DEMO- master seed (customers, users, roles, TO team).
 * Does NOT seed workflow state (issuedAt, quotations, orders, costing runs).
 *
 *   npx tsx scripts/seed/demoMasters.ts --dry-run
 *   npm run seed:demo-masters
 *
 * Credentials (shared password) are printed to stdout only — never written to a repo file.
 */
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from '../../src/server/db';
import { hashPassword } from '../../src/domain/passwordService';
import { listAssignableEngineers } from '../../src/server/orgStructureAdminRepository';

dotenv.config();

const DRY = process.argv.includes('--dry-run');
/** When set, existing DEMO users also get the shared password rewritten. */
const RESET_PASSWORDS = process.argv.includes('--reset-passwords');
const CREATED_BY = 'seed-demo-masters';
const TEAM_CODE = 'DEMO-TO';
const TEAM_NAME = 'Demo Technical Office';
const DEPARTMENT_CODE = 'TECHNICAL_OFFICE';

type DemoUserDef = {
  email: string;
  username: string;
  fullName: string;
  userType: 'customer' | 'internal';
  roleCode: string;
  customerCode?: string;
  department?: string;
  /** TO team position when applicable */
  toPosition?: 'ENGINEER' | 'MANAGER' | 'SUPERVISOR';
};

const CUSTOMERS = [
  {
    code: 'DEMO-VIP',
    name: 'Demo VIP Customer',
    defaultInquiryProcessCode: 'VIP_FAST_TRACK',
  },
  {
    code: 'DEMO-STD',
    name: 'Demo Standard Customer',
    defaultInquiryProcessCode: 'STANDARD_WORKFLOW',
  },
] as const;

/** Prefer DM-0 emails when present; never create a second account for the same person. */
const USERS: DemoUserDef[] = [
  {
    email: 'demo.vip.dm0@example.com',
    username: 'demo.vip.dm0@example.com',
    fullName: 'Demo VIP Customer',
    userType: 'customer',
    roleCode: 'CUSTOMER_USER',
    customerCode: 'DEMO-VIP',
  },
  {
    email: 'demo.std.so1@example.com',
    username: 'demo.std.so1@example.com',
    fullName: 'Demo Standard Customer',
    userType: 'customer',
    roleCode: 'CUSTOMER_USER',
    customerCode: 'DEMO-STD',
  },
  {
    email: 'demo.to.eng@example.com',
    username: 'demo.to.eng@example.com',
    fullName: 'Demo TO Engineer',
    userType: 'internal',
    roleCode: 'TECHNICAL_OFFICE_ENGINEER',
    department: 'Technical Office',
    toPosition: 'ENGINEER',
  },
  {
    email: 'demo.to.mgr@example.com',
    username: 'demo.to.mgr@example.com',
    fullName: 'Demo TO Manager',
    userType: 'internal',
    roleCode: 'TECHNICAL_OFFICE_MANAGER',
    department: 'Technical Office',
    toPosition: 'MANAGER',
  },
  {
    email: 'demo.costing.user@example.com',
    username: 'demo.costing.user@example.com',
    fullName: 'Demo Costing User',
    userType: 'internal',
    roleCode: 'COSTING_USER',
    department: 'Costing',
  },
  {
    email: 'demo.costing@example.com',
    username: 'demo.costing@example.com',
    fullName: 'Demo Costing Manager',
    userType: 'internal',
    roleCode: 'COSTING_MANAGER',
    department: 'Costing',
  },
  {
    email: 'demo.sales.rep@example.com',
    username: 'demo.sales.rep@example.com',
    fullName: 'Demo Sales Representative',
    userType: 'internal',
    roleCode: 'SALES_REPRESENTATIVE',
    department: 'Sales',
  },
  {
    email: 'demo.sales.mgr@example.com',
    username: 'demo.sales.mgr@example.com',
    fullName: 'Demo Sales Manager',
    userType: 'internal',
    roleCode: 'SALES_MANAGER',
    department: 'Sales',
  },
];

function log(msg: string, extra?: unknown) {
  if (extra !== undefined) console.log(msg, typeof extra === 'string' ? extra : JSON.stringify(extra, null, 2));
  else console.log(msg);
}

function generateSharedPassword(): string {
  // 16 chars, meets passwordService min length; printable ASCII without ambiguous chars.
  const raw = crypto.randomBytes(12).toString('base64url');
  return `Demo-${raw}!`;
}

async function main() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required');

  const sharedPassword =
    (process.env.DEMO_MASTERS_PASSWORD || '').trim() || generateSharedPassword();
  if (sharedPassword.length < 8) throw new Error('DEMO_MASTERS_PASSWORD must be at least 8 characters.');
  const passwordHash = await hashPassword(sharedPassword);

  const roleCodes = [...new Set(USERS.map((u) => u.roleCode))];
  const roles = await prisma.role.findMany({ where: { code: { in: roleCodes } } });
  const roleIdOf = new Map(roles.map((r) => [r.code, r.id]));
  for (const code of roleCodes) {
    if (!roleIdOf.has(code)) throw new Error(`Role ${code} missing; run identity seed first.`);
  }

  const department = await prisma.orgDepartment.findUnique({ where: { code: DEPARTMENT_CODE } });
  if (!department) throw new Error(`Department ${DEPARTMENT_CODE} missing; apply org-structure migration.`);

  const customerIds = new Map<string, string>();
  const summary = {
    dryRun: DRY,
    customers: [] as Array<{ code: string; action: string; processCode: string }>,
    users: [] as Array<{ email: string; action: string; role: string }>,
    team: '' as string,
    memberships: [] as string[],
    customerLinks: [] as string[],
    assignableEngineerCheck: null as null | { engineerEmail: string; inAssignableList: boolean },
    postSundayGaps: [
      'Admin customer API ignores defaultInquiryProcessCode (customerAdminRepository.ts CustomerWriteInput ~233-257); seed sets it via Prisma.',
      'Pricing approval for the demo script is done by COSTING_MANAGER (rbac.ts assertCanApprovePricingRules ~577-586), not SALES_MANAGER.',
    ],
  };

  for (const c of CUSTOMERS) {
    const existing = await prisma.customer.findUnique({ where: { code: c.code } });
    if (DRY) {
      summary.customers.push({
        code: c.code,
        action: existing ? 'would-update' : 'would-create',
        processCode: c.defaultInquiryProcessCode,
      });
      continue;
    }
    const row = await prisma.customer.upsert({
      where: { code: c.code },
      create: {
        code: c.code,
        name: c.name,
        status: 'ACTIVE',
        defaultCurrency: 'USD',
        defaultInquiryProcessCode: c.defaultInquiryProcessCode,
        createdBy: CREATED_BY,
      },
      update: {
        name: c.name,
        status: 'ACTIVE',
        defaultInquiryProcessCode: c.defaultInquiryProcessCode,
      },
    });
    customerIds.set(c.code, row.id);
    summary.customers.push({
      code: c.code,
      action: existing ? 'updated' : 'created',
      processCode: c.defaultInquiryProcessCode,
    });
  }

  if (!DRY) {
    for (const c of CUSTOMERS) {
      if (!customerIds.has(c.code)) {
        const row = await prisma.customer.findUniqueOrThrow({ where: { code: c.code } });
        customerIds.set(c.code, row.id);
      }
    }

    // Master delivery combo so VIP/Standard header Destination + Incoterm can be filled in the UI.
    let port = await prisma.destinationPort.findFirst({ where: { active: true }, orderBy: { code: 'asc' } });
    if (!port) {
      port = await prisma.destinationPort.create({
        data: {
          code: 'ROTTERDAM',
          name: 'Rotterdam',
          countryCode: 'NL',
          active: true,
          createdBy: CREATED_BY,
        },
      });
    }
    const incoterm =
      (await prisma.incoterm.findFirst({ where: { code: 'CIF', active: true } })) ||
      (await prisma.incoterm.findFirst({ where: { active: true }, orderBy: { code: 'asc' } }));
    if (!incoterm) throw new Error('No active Incoterm master row; import masters first.');
    for (const code of ['DEMO-VIP', 'DEMO-STD'] as const) {
      const customerId = customerIds.get(code)!;
      await prisma.customerDeliveryCombination.upsert({
        where: {
          customerId_countryCode_incotermCode_destinationPortCode: {
            customerId,
            countryCode: port.countryCode,
            incotermCode: incoterm.code,
            destinationPortCode: port.code,
          },
        },
        create: {
          customerId,
          countryCode: port.countryCode,
          countryLabel: port.countryCode === 'NL' ? 'Netherlands' : port.countryCode === 'EG' ? 'Egypt' : port.countryCode,
          incotermCode: incoterm.code,
          destinationPortCode: port.code,
          active: true,
          isDefault: true,
          createdBy: CREATED_BY,
        },
        update: { active: true, isDefault: true },
      });
    }
    summary.postSundayGaps.push(
      `Seeded delivery combo ${incoterm.code}+${port.code} for DEMO-VIP/DEMO-STD (master data for header Destination/Incoterm).`
    );

    // Keep APPROVED GLOBAL USD pricing rules valid for VIP calculate (PRICING_RULE_EXPIRED blocks costing).
    const pricingEffectiveTo = new Date('2027-12-31T00:00:00.000Z');
    const pricingExt = await prisma.commercialPricingRule.updateMany({
      where: {
        isCurrent: true,
        workflowStatus: 'APPROVED',
        status: 'ACTIVE',
        scope: 'GLOBAL',
        currency: 'USD',
        OR: [{ effectiveTo: null }, { effectiveTo: { lt: pricingEffectiveTo } }],
      },
      data: { effectiveTo: pricingEffectiveTo },
    });
    summary.postSundayGaps.push(
      `Extended ${pricingExt.count} APPROVED GLOBAL USD CommercialPricingRule effectiveTo → ${pricingEffectiveTo.toISOString().slice(0, 10)} (master data for VIP calculate).`
    );
    summary.postSundayGaps.push(
      'FIX-2 open: DEMO-FIXTURE BOM for custom MV TCR (e.g. 1X2000 Cu/XLPE/CWS/MDPE 6/10 kV) so TO Create cable & BOM / Approve cable can leave SUBMITTED. Do not patch TCR workflow state in seed.'
    );
  }

  const userIds = new Map<string, string>();

  for (const u of USERS) {
    const existing = await prisma.userAccount.findUnique({ where: { email: u.email } });
    if (DRY) {
      summary.users.push({
        email: u.email,
        action: existing ? 'would-reuse-update' : 'would-create',
        role: u.roleCode,
      });
      continue;
    }

    let user = existing;
    if (!user) {
      user = await prisma.userAccount.create({
        data: {
          email: u.email,
          username: u.username,
          fullName: u.fullName,
          passwordHash,
          passwordChangedAt: new Date(),
          userType: u.userType,
          department: u.department || null,
          status: 'ACTIVE',
          createdBy: CREATED_BY,
        },
      });
      summary.users.push({ email: u.email, action: 'created', role: u.roleCode });
    } else {
      user = await prisma.userAccount.update({
        where: { id: user.id },
        data: {
          fullName: u.fullName,
          userType: u.userType,
          department: u.department || user.department,
          status: 'ACTIVE',
          ...(RESET_PASSWORDS
            ? { passwordHash, passwordChangedAt: new Date() }
            : {}),
        },
      });
      summary.users.push({
        email: u.email,
        action: RESET_PASSWORDS ? 'reused-password-reset' : 'reused',
        role: u.roleCode,
      });
    }
    userIds.set(u.email, user.id);

    const roleId = roleIdOf.get(u.roleCode)!;
    const hasRole = await prisma.userRole.findFirst({ where: { userId: user.id, roleId } });
    if (!hasRole) {
      await prisma.userRole.create({ data: { userId: user.id, roleId, assignedBy: CREATED_BY } });
    }

    if (u.customerCode) {
      const customerId = customerIds.get(u.customerCode);
      if (!customerId) throw new Error(`Customer ${u.customerCode} missing for user ${u.email}`);
      // Canonical association is CustomerUser. Exactly one active link — extra links make
      // resolvePostLoginDestination return ambiguous → blocked at /login (shellRoutes.ts).
      await prisma.customerUser.deleteMany({
        where: { userAccountId: user.id, NOT: { customerId } },
      });
      await prisma.customerUser.upsert({
        where: { customerId_userAccountId: { customerId, userAccountId: user.id } },
        create: {
          customerId,
          userAccountId: user.id,
          status: 'ACTIVE',
          assignedBy: CREATED_BY,
        },
        update: { status: 'ACTIVE' },
      });
      await prisma.userAccount.update({
        where: { id: user.id },
        data: { customerId },
      });
    }
  }

  let teamId: string | null = null;
  if (DRY) {
    const existingTeam = await prisma.orgTeam.findUnique({ where: { code: TEAM_CODE } });
    summary.team = existingTeam ? 'would-reuse DEMO-TO' : 'would-create DEMO-TO';
  } else {
    let team = await prisma.orgTeam.findUnique({ where: { code: TEAM_CODE } });
    if (!team) {
      team = await prisma.orgTeam.create({
        data: { code: TEAM_CODE, name: TEAM_NAME, departmentId: department.id, isActive: true },
      });
      summary.team = 'created DEMO-TO';
    } else {
      if (team.departmentId !== department.id) {
        throw new Error(`Team ${TEAM_CODE} exists outside ${DEPARTMENT_CODE}`);
      }
      if (!team.isActive) {
        team = await prisma.orgTeam.update({ where: { id: team.id }, data: { isActive: true } });
      }
      summary.team = 'reused DEMO-TO';
    }
    teamId = team.id;

    for (const u of USERS.filter((x) => x.toPosition)) {
      const userId = userIds.get(u.email);
      if (!userId) continue;
      await prisma.orgTeamMember.upsert({
        where: { teamId_userId: { teamId: team.id, userId } },
        create: {
          teamId: team.id,
          userId,
          position: u.toPosition!,
          isActive: true,
        },
        update: { position: u.toPosition!, isActive: true },
      });
      summary.memberships.push(`${u.email} → ${u.toPosition}`);
    }

    for (const code of ['DEMO-VIP', 'DEMO-STD'] as const) {
      const customerId = customerIds.get(code)!;
      await prisma.orgTeamCustomer.upsert({
        where: { teamId_customerId: { teamId: team.id, customerId } },
        create: { teamId: team.id, customerId },
        update: {},
      });
      summary.customerLinks.push(`${TEAM_CODE} ↔ ${code}`);
    }
  }

  // Check whether DEMO TO engineer is assignable (listAssignableEngineers).
  if (!DRY) {
    const engId = userIds.get('demo.to.eng@example.com');
    const mgrId = userIds.get('demo.to.mgr@example.com');
    if (engId && mgrId) {
      const mgrActor = {
        id: mgrId,
        name: 'Demo TO Manager',
        email: 'demo.to.mgr@example.com',
        username: 'demo.to.mgr@example.com',
        userType: 'internal' as const,
        roles: ['TECHNICAL_OFFICE_MANAGER'],
      };
      const assignable = await listAssignableEngineers(mgrActor);
      const inList = assignable.some((a) => a.userId === engId);
      summary.assignableEngineerCheck = {
        engineerEmail: 'demo.to.eng@example.com',
        inAssignableList: inList,
      };
      if (!inList) {
        log('BUG: DEMO TO engineer not in listAssignableEngineers after membership', {
          file: 'src/server/orgStructureAdminRepository.ts',
          listAssignableEngineers: 'listAssignableEngineers',
          teamId,
          engId,
          assignableCount: assignable.length,
        });
      }
    }
  }

  log('DEMO masters seed summary', summary);

  // Credentials for the owner — stdout only, never a repo file.
  console.log('');
  console.log('=== DEMO CREDENTIALS (owner only; not stored in repo) ===');
  if (DRY) {
    console.log('Dry-run: password not applied. Re-run without --dry-run (add --reset-passwords to rewrite existing hashes).');
  } else if (RESET_PASSWORDS || summary.users.some((u) => u.action === 'created')) {
    console.log(`Shared password: ${sharedPassword}`);
  } else {
    console.log('Shared password: (unchanged — pass --reset-passwords to set a new shared password)');
  }
  console.log('Username (email)                          | Role');
  console.log('------------------------------------------|---------------------------');
  for (const u of USERS) {
    console.log(`${u.email.padEnd(42)} | ${u.roleCode}`);
  }
  console.log('=== end credentials ===');
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
