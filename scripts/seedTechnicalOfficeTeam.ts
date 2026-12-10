/**
 * Seed the Technical Office team TO-CABLES: one Tech Lead and three Technical Engineers.
 *
 * Safety:
 * - Opt-in only: requires ALLOW_TO_TEAM_SEED=true.
 * - Each password is <first-name prefix><TO_SEED_PASSWORD_SUFFIX>; the suffix has no default and is never logged.
 * - Create-only: an existing account is never changed (no password reset, no profile edit). For the four
 *   seed accounts only, a missing role link or team membership is added; nothing is ever deleted.
 * - No customer is linked to TO-CABLES (engineers see only the requests assigned to them).
 * - Other accounts (e.g. technical@energya.com) are not touched.
 *
 * Usage (PowerShell):
 *   $env:ALLOW_TO_TEAM_SEED='true'; $env:TO_SEED_PASSWORD_SUFFIX='<suffix>'; npx tsx scripts/seedTechnicalOfficeTeam.ts
 */
import dotenv from 'dotenv';
import { getPrisma, disconnectPrisma } from '../src/server/db';
import { hashPassword } from '../src/domain/passwordService';

dotenv.config();

const TEAM_CODE = 'TO-CABLES';
const TEAM_NAME = 'Technical Office — Cables';
const DEPARTMENT_CODE = 'TECHNICAL_OFFICE';
const CREATED_BY = 'seed-technical-office-team';
/** Same minimum as the server password hashing (domain/passwordService). */
const MIN_PASSWORD_LENGTH = 8;

interface SeedPerson {
  email: string;
  fullName: string;
  /** Password = prefix + TO_SEED_PASSWORD_SUFFIX. */
  passwordPrefix: string;
  roleCode: 'TECHNICAL_OFFICE_MANAGER' | 'TECHNICAL_OFFICE_ENGINEER';
  position: 'SUPERVISOR' | 'ENGINEER';
}

const PEOPLE: readonly SeedPerson[] = [
  { email: 'mohamed.elsayed@energya.com', fullName: 'Eng. Mohamed El-Sayed', passwordPrefix: 'Mohamed', roleCode: 'TECHNICAL_OFFICE_MANAGER', position: 'SUPERVISOR' },
  { email: 'mosab@energya.com', fullName: 'Eng. Mosab', passwordPrefix: 'Mosab', roleCode: 'TECHNICAL_OFFICE_ENGINEER', position: 'ENGINEER' },
  { email: 'ahmed@energya.com', fullName: 'Eng. Ahmed', passwordPrefix: 'Ahmed', roleCode: 'TECHNICAL_OFFICE_ENGINEER', position: 'ENGINEER' },
  { email: 'aya@energya.com', fullName: 'Eng. Aya', passwordPrefix: 'Aya', roleCode: 'TECHNICAL_OFFICE_ENGINEER', position: 'ENGINEER' },
];

interface SeedSummary {
  team: 'created' | 'existing';
  createdUsers: string[];
  skippedExistingUsers: string[];
  roleLinksAdded: string[];
  membershipsAdded: string[];
  warnings: string[];
}

function readPasswordSuffix(): string {
  const suffix = (process.env.TO_SEED_PASSWORD_SUFFIX || '').trim();
  if (!suffix) throw new Error('TO_SEED_PASSWORD_SUFFIX must be set (no default).');
  const tooShort = PEOPLE.filter((p) => `${p.passwordPrefix}${suffix}`.length < MIN_PASSWORD_LENGTH).map((p) => p.email);
  if (tooShort.length > 0) {
    throw new Error(`Passwords must be at least ${MIN_PASSWORD_LENGTH} characters; too short for: ${tooShort.join(', ')}.`);
  }
  return suffix;
}

async function main(): Promise<SeedSummary> {
  if (process.env.ALLOW_TO_TEAM_SEED !== 'true') {
    throw new Error('Refusing to seed. Set ALLOW_TO_TEAM_SEED=true to create the TO-CABLES team (opt-in only).');
  }
  const suffix = readPasswordSuffix();
  const prisma = getPrisma();
  if (!prisma) throw new Error('DATABASE_URL is required.');

  const summary: SeedSummary = { team: 'existing', createdUsers: [], skippedExistingUsers: [], roleLinksAdded: [], membershipsAdded: [], warnings: [] };

  const department = await prisma.orgDepartment.findUnique({ where: { code: DEPARTMENT_CODE } });
  if (!department) throw new Error(`Department ${DEPARTMENT_CODE} is missing; apply the org-structure migration first.`);

  const roles = await prisma.role.findMany({ where: { code: { in: [...new Set(PEOPLE.map((p) => p.roleCode))] } } });
  const roleIdOf = new Map(roles.map((r) => [r.code, r.id]));
  for (const person of PEOPLE) {
    if (!roleIdOf.has(person.roleCode)) throw new Error(`Role ${person.roleCode} is missing; run the identity seed first.`);
  }

  let team = await prisma.orgTeam.findUnique({ where: { code: TEAM_CODE } });
  if (!team) {
    team = await prisma.orgTeam.create({ data: { code: TEAM_CODE, name: TEAM_NAME, departmentId: department.id } });
    summary.team = 'created';
  } else if (team.departmentId !== department.id) {
    throw new Error(`Team ${TEAM_CODE} exists outside ${DEPARTMENT_CODE}; resolve it manually.`);
  }

  for (const person of PEOPLE) {
    let user = await prisma.userAccount.findUnique({ where: { email: person.email } });
    if (user) {
      summary.skippedExistingUsers.push(person.email);
    } else {
      const passwordHash = await hashPassword(`${person.passwordPrefix}${suffix}`);
      user = await prisma.userAccount.create({
        data: {
          email: person.email,
          username: person.email,
          fullName: person.fullName,
          passwordHash,
          passwordChangedAt: new Date(),
          userType: 'internal',
          department: 'Technical Office',
          createdBy: CREATED_BY,
        },
      });
      summary.createdUsers.push(person.email);
    }

    const roleId = roleIdOf.get(person.roleCode)!;
    const hasRole = await prisma.userRole.findFirst({ where: { userId: user.id, roleId }, select: { roleId: true } });
    if (!hasRole) {
      await prisma.userRole.create({ data: { userId: user.id, roleId, assignedBy: CREATED_BY } });
      summary.roleLinksAdded.push(`${person.email} → ${person.roleCode}`);
    }

    const membership = await prisma.orgTeamMember.findUnique({ where: { teamId_userId: { teamId: team.id, userId: user.id } } });
    if (!membership) {
      await prisma.orgTeamMember.create({ data: { teamId: team.id, userId: user.id, position: person.position } });
      summary.membershipsAdded.push(`${person.email} → ${person.position}`);
    } else if (membership.position !== person.position || !membership.isActive) {
      summary.warnings.push(`${person.email} is already in ${TEAM_CODE} as ${membership.position}${membership.isActive ? '' : ' (inactive)'}; left unchanged.`);
    }
  }

  return summary;
}

main()
  .then((summary) => {
    console.log(JSON.stringify(summary, null, 2));
    console.log('Technical Office team seed complete. Passwords are never logged.');
  })
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
