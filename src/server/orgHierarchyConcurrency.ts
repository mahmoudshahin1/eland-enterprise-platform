import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { actorRoleCodes } from './orgStructureRepository';
import type { TechnicalOfficeDelegationScope } from './technicalOfficeVisibilityWhere';

export type HierarchyLockMode = 'SHARED' | 'EXCLUSIVE';

/**
 * Global Canonical Lock Hierarchy (PLAN.md Section 5B):
 *   0. Department Hierarchy Advisory Lock (alphabetical ASC)
 *   1. OrgTeamMember (id ASC FOR UPDATE)
 *   2. UserAccount (id ASC FOR UPDATE)
 *   3. TechnicalOfficeRequest (id ASC FOR UPDATE)
 *   4. UserDelegation (id ASC FOR UPDATE)
 */
export async function acquireDepartmentHierarchyLock(
  tx: { $executeRawUnsafe?: (query: string, ...values: unknown[]) => Promise<unknown> },
  departments: Array<string | null | undefined>,
  mode: HierarchyLockMode
): Promise<void> {
  if (typeof tx.$executeRawUnsafe !== 'function') return;
  const keys = Array.from(
    new Set(
      departments
        .map((d) => (d || '').trim())
        .filter(Boolean)
        .map((d) => `org_hierarchy:${d}`)
    )
  ).sort((a, b) => a.localeCompare(b));
  if (keys.length === 0) keys.push('org_hierarchy:__default__');

  for (const key of keys) {
    if (mode === 'EXCLUSIVE') {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, key);
    } else {
      await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock_shared(hashtext($1))`, key);
    }
  }
}

export async function lockUsersOrderedTx(
  tx: { $queryRawUnsafe?: (query: string, ...values: unknown[]) => Promise<unknown> },
  userIds: Array<string | null | undefined>
): Promise<void> {
  if (typeof tx.$queryRawUnsafe !== 'function') return;
  const ids = Array.from(new Set(userIds.map((id) => (id || '').trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  if (ids.length === 0) return;
  await tx.$queryRawUnsafe(
    `SELECT id FROM "UserAccount" WHERE id = ANY($1::text[]) ORDER BY id ASC FOR UPDATE`,
    ids
  );
}

export async function lockRequestsOrderedTx(
  tx: { $queryRawUnsafe?: (query: string, ...values: unknown[]) => Promise<unknown> },
  requestIds: Array<string | null | undefined>
): Promise<void> {
  if (typeof tx.$queryRawUnsafe !== 'function') return;
  const ids = Array.from(new Set(requestIds.map((id) => (id || '').trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  if (ids.length === 0) return;
  await tx.$queryRawUnsafe(
    `SELECT id FROM "TechnicalOfficeRequest" WHERE id = ANY($1::text[]) ORDER BY id ASC FOR UPDATE`,
    ids
  );
}

export async function lockDelegationsOrderedTx(
  tx: { $queryRawUnsafe?: (query: string, ...values: unknown[]) => Promise<unknown> },
  delegationIds: Array<string | null | undefined>
): Promise<void> {
  if (typeof tx.$queryRawUnsafe !== 'function') return;
  const ids = Array.from(new Set(delegationIds.map((id) => (id || '').trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  );
  if (ids.length === 0) return;
  await tx.$queryRawUnsafe(
    `SELECT id FROM "UserDelegation" WHERE id = ANY($1::text[]) ORDER BY id ASC FOR UPDATE`,
    ids
  );
}

export async function assertNoReportingCycleTx(
  tx: {
    userAccount: {
      findUnique: (args: any) => Promise<{ id: string; reportToUserId: string | null } | null>;
    };
  },
  userId: string,
  nextReportToUserId: string | null
): Promise<void> {
  if (!nextReportToUserId) return;
  if (nextReportToUserId === userId) {
    throw issue('VALIDATION_FAILED', 'A user cannot report to themselves.');
  }
  const visited = new Set<string>([userId]);
  let cursor: string | null = nextReportToUserId;
  let hops = 0;
  while (cursor && hops < 50) {
    if (visited.has(cursor)) {
      throw issue('VALIDATION_FAILED', 'Reporting hierarchy update would create a reporting cycle.');
    }
    visited.add(cursor);
    const parent = await tx.userAccount.findUnique({
      where: { id: cursor },
      select: { id: true, reportToUserId: true },
    });
    if (!parent) {
      throw issue('VALIDATION_FAILED', 'Selected reporting manager account was not found.');
    }
    cursor = parent.reportToUserId;
    hops += 1;
  }
}

export async function isUserInManagerLineTx(
  tx: {
    userAccount: {
      findUnique: (args: any) => Promise<{ id: string; reportToUserId: string | null; department: string | null; isActive: boolean; status: string } | null>;
    };
  },
  managerId: string,
  targetUserId: string,
  requiredDepartment?: string | null
): Promise<boolean> {
  let cursor: string | null = targetUserId;
  const seen = new Set<string>();
  let hops = 0;
  while (cursor && hops < 50) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const node = await tx.userAccount.findUnique({
      where: { id: cursor },
      select: { id: true, reportToUserId: true, department: true, isActive: true, status: true },
    });
    if (!node || !node.isActive || node.status !== 'ACTIVE') return false;
    if (requiredDepartment && (node.department || '').trim() !== requiredDepartment.trim()) return false;
    if (node.reportToUserId === managerId) return true;
    cursor = node.reportToUserId;
    hops += 1;
  }
  return false;
}

export async function isS1AuthorizedActor(actor: RequestActor): Promise<boolean> {
  if (!actor.id || actor.userType === 'customer') return false;
  const roles = actorRoleCodes(actor);
  if (roles.includes('SYSTEM_ADMINISTRATOR') || roles.includes('TECHNICAL_OFFICE_MANAGER')) return true;
  const prisma = getPrisma();
  if (!prisma) return false;
  const membership = await prisma.orgTeamMember.findFirst({
    where: {
      userId: actor.id,
      isActive: true,
      position: { in: ['SUPERVISOR', 'MANAGER'] },
      team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } },
    },
    select: { id: true },
  });
  return Boolean(membership);
}

/**
 * Fail-safe S5 Director authorization (PLAN.md Section 3A / Gate 3B):
 *   - Active SYSTEM_ADMINISTRATOR, OR
 *   - Active (TECHNICAL_OFFICE_MANAGER or TO OrgTeamMember position = 'MANAGER')
 *     AND UserAccount.isTechnicalOfficeDepartmentHead === true.
 *   `reportToUserId IS NULL` NEVER grants S5.
 */
export async function isS5DirectorAuthorizedActor(actor: RequestActor): Promise<boolean> {
  if (!actor.id || actor.userType === 'customer') return false;
  const roles = actorRoleCodes(actor);
  if (roles.includes('SYSTEM_ADMINISTRATOR')) return true;
  const prisma = getPrisma();
  if (!prisma) return false;
  const account = await prisma.userAccount.findUnique({
    where: { id: actor.id },
    select: {
      id: true,
      isActive: true,
      status: true,
      isTechnicalOfficeDepartmentHead: true,
      orgTeamMemberships: {
        where: { isActive: true, position: 'MANAGER', team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } },
        select: { id: true },
      },
    },
  });
  if (!account || !account.isActive || account.status !== 'ACTIVE') return false;
  if (!account.isTechnicalOfficeDepartmentHead) return false;
  return roles.includes('TECHNICAL_OFFICE_MANAGER') || account.orgTeamMemberships.length > 0;
}

export async function getTechnicalOfficeDelegationScope(
  userId: string | undefined,
  now = new Date()
): Promise<TechnicalOfficeDelegationScope> {
  if (!userId) return { allOwnerIds: [], singleRequestIds: [] };
  const prisma = getPrisma();
  if (!prisma) return { allOwnerIds: [], singleRequestIds: [] };
  const activeDelegations = await prisma.userDelegation.findMany({
    where: {
      delegateUserId: userId,
      isActive: true,
      startsAt: { lte: now },
      endsAt: { gt: now },
      workOwner: { isActive: true, status: 'ACTIVE' },
      delegate: { isActive: true, status: 'ACTIVE' },
    },
    select: { scopeType: true, workOwnerUserId: true, scopedRequestId: true },
  });
  const allOwnerIds: string[] = [];
  const singleRequestIds: string[] = [];
  for (const row of activeDelegations) {
    if (row.scopeType === 'ALL_OWNER_REQUESTS') {
      allOwnerIds.push(row.workOwnerUserId);
    } else if (row.scopeType === 'SINGLE_REQUEST' && row.scopedRequestId) {
      singleRequestIds.push(row.scopedRequestId);
    }
  }
  return {
    allOwnerIds: Array.from(new Set(allOwnerIds)),
    singleRequestIds: Array.from(new Set(singleRequestIds)),
  };
}

export function isPgConstraintViolation(err: unknown, constraintName: string): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError &&
    err.code === 'P2004' &&
    String(err.message || '').includes(constraintName)
  );
}
