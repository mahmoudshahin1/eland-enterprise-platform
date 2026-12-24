import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { actorRoleCodes } from './orgStructureRepository';
import { assertEnglishOnlyText } from '../domain/englishOnlyValidation';
import type { DelegationPolicyMode, ServerDelegationAuthContext } from '../domain/customCableWorkflow';
import {
  acquireDepartmentHierarchyLock,
  isUserInManagerLineTx,
  lockDelegationsOrderedTx,
  lockRequestsOrderedTx,
  lockUsersOrderedTx,
} from './orgHierarchyConcurrency';

export type DelegationScopeType = 'ALL_OWNER_REQUESTS' | 'SINGLE_REQUEST';

export function getDelegationPolicyMode(): DelegationPolicyMode {
  const raw = String(process.env.DELEGATION_POLICY_MODE || 'OPTION_B1').trim().toUpperCase();
  if (raw === 'OPTION_A' || raw === 'OPTION_B2') return raw;
  return 'OPTION_B1';
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function listDelegations(actor: RequestActor, filter?: { workOwnerUserId?: string; activeOnly?: boolean }) {
  if (!actor.id || actor.userType === 'customer') {
    throw issue('FORBIDDEN', 'Only authorized internal users can view delegations.');
  }
  const prisma = requirePrisma();
  const roles = actorRoleCodes(actor);
  const isLeader = roles.includes('SYSTEM_ADMINISTRATOR') || roles.includes('TECHNICAL_OFFICE_MANAGER');
  const supervisorTeam = !isLeader
    ? await prisma.orgTeamMember.findFirst({
        where: { userId: actor.id, isActive: true, position: { in: ['SUPERVISOR', 'MANAGER'] }, team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } },
        select: { id: true },
      })
    : null;

  const where: Record<string, unknown> = {};
  if (filter?.activeOnly) where.isActive = true;
  if (filter?.workOwnerUserId) where.workOwnerUserId = filter.workOwnerUserId;
  if (!isLeader && !supervisorTeam) {
    // Plain engineers only see delegations where they are the Work Owner or Delegate.
    where.OR = [{ workOwnerUserId: actor.id }, { delegateUserId: actor.id }];
  }

  return prisma.userDelegation.findMany({
    where,
    include: {
      scopedRequest: { select: { id: true, requestNumber: true, customCableState: true } },
    },
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    take: 200,
  });
}

export interface CreateDelegationInput {
  workOwnerUserId: string;
  delegateUserId: string;
  scopeType: DelegationScopeType;
  scopedRequestId?: string | null;
  startsAt: string | Date;
  endsAt: string | Date;
  reason: string;
}

export async function createDelegation(actor: RequestActor, input: CreateDelegationInput) {
  if (!actor.id || actor.userType === 'customer') {
    throw issue('FORBIDDEN', 'Only authorized Technical Office leaders or administrators can create delegations.');
  }
  const reason = assertEnglishOnlyText(input.reason, 'Delegation reason');
  if (!reason) throw issue('REASON_REQUIRED', 'Delegation reason is required.');

  const workOwnerUserId = String(input.workOwnerUserId || '').trim();
  const delegateUserId = String(input.delegateUserId || '').trim();
  if (!workOwnerUserId || !delegateUserId) {
    throw issue('VALIDATION_FAILED', 'Both work owner and delegate are required.');
  }
  if (workOwnerUserId === delegateUserId) {
    throw issue('VALIDATION_FAILED', 'Work owner and delegate must be different users.');
  }

  const scopeType = input.scopeType;
  if (scopeType !== 'ALL_OWNER_REQUESTS' && scopeType !== 'SINGLE_REQUEST') {
    throw issue('VALIDATION_FAILED', 'scopeType must be ALL_OWNER_REQUESTS or SINGLE_REQUEST.');
  }
  const scopedRequestId = scopeType === 'SINGLE_REQUEST' ? String(input.scopedRequestId || '').trim() || null : null;
  if (scopeType === 'SINGLE_REQUEST' && !scopedRequestId) {
    throw issue('VALIDATION_FAILED', 'SINGLE_REQUEST delegation requires a scopedRequestId.');
  }
  if (scopeType === 'ALL_OWNER_REQUESTS' && input.scopedRequestId) {
    throw issue('VALIDATION_FAILED', 'ALL_OWNER_REQUESTS delegation cannot specify a scopedRequestId.');
  }

  const startsAt = input.startsAt instanceof Date ? input.startsAt : new Date(input.startsAt);
  const endsAt = input.endsAt instanceof Date ? input.endsAt : new Date(input.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt.getTime() <= startsAt.getTime()) {
    throw issue('VALIDATION_FAILED', 'Delegation end date must be after start date.');
  }

  const prisma = requirePrisma();
  const roles = actorRoleCodes(actor);
  const isAdmin = roles.includes('SYSTEM_ADMINISTRATOR');
  const isToManager = roles.includes('TECHNICAL_OFFICE_MANAGER');

  return prisma.$transaction(async (tx) => {
    const preAccounts = await tx.userAccount.findMany({
      where: { id: { in: [actor.id!, workOwnerUserId, delegateUserId] } },
      select: { id: true, department: true },
    });
    await acquireDepartmentHierarchyLock(
      tx,
      ['Technical Office', ...preAccounts.map((a) => a.department)],
      'SHARED'
    );
    await lockUsersOrderedTx(tx, [actor.id!, workOwnerUserId, delegateUserId]);
    if (scopedRequestId) await lockRequestsOrderedTx(tx, [scopedRequestId]);

    const existingForOwner = await tx.userDelegation.findMany({
      where: { workOwnerUserId, isActive: true },
      select: { id: true, scopeType: true, scopedRequestId: true, startsAt: true, endsAt: true },
    });
    await lockDelegationsOrderedTx(tx, existingForOwner.map((d) => d.id));

    const [actorRow, ownerRow, delegateRow] = await Promise.all([
      tx.userAccount.findUnique({ where: { id: actor.id! } }),
      tx.userAccount.findUnique({ where: { id: workOwnerUserId } }),
      tx.userAccount.findUnique({ where: { id: delegateUserId } }),
    ]);

    if (!actorRow || !actorRow.isActive || actorRow.status !== 'ACTIVE') {
      throw issue('FORBIDDEN', 'Actor account is inactive.');
    }
    if (!ownerRow || !ownerRow.isActive || ownerRow.status !== 'ACTIVE') {
      throw issue('VALIDATION_FAILED', 'Work owner account must be active.');
    }
    if (!delegateRow || !delegateRow.isActive || delegateRow.status !== 'ACTIVE') {
      throw issue('VALIDATION_FAILED', 'Delegate account must be active.');
    }
    if (ownerRow.userType === 'customer' || delegateRow.userType === 'customer') {
      throw issue('VALIDATION_FAILED', 'Delegation is limited to internal staff accounts.');
    }
    if ((ownerRow.department || '').trim() !== (delegateRow.department || '').trim()) {
      throw issue('FORBIDDEN', 'Work owner and delegate must belong to the same department.');
    }

    // Revalidate authority inside the locked transaction
    if (!isAdmin && !isToManager) {
      const supMembership = await tx.orgTeamMember.findFirst({
        where: { userId: actor.id!, isActive: true, position: { in: ['SUPERVISOR', 'MANAGER'] }, team: { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } },
        select: { id: true },
      });
      if (!supMembership) {
        throw issue('FORBIDDEN', 'Only a Technical Office manager, supervisor, or administrator can create delegations.');
      }
      const inLine = await isUserInManagerLineTx(tx, actor.id!, workOwnerUserId, ownerRow.department);
      if (!inLine) {
        throw issue('FORBIDDEN', 'Supervisors may only delegate work owners in their reporting line and department.');
      }
    } else if (isAdmin && (actorRow.department || '').trim() !== 'Administration' && (actorRow.department || '').trim() !== (ownerRow.department || '').trim()) {
      throw issue('FORBIDDEN', 'Cross-department delegation is not allowed.');
    }

    if (scopedRequestId) {
      const reqRow = await tx.technicalOfficeRequest.findUnique({
        where: { id: scopedRequestId },
        select: { id: true, assignedToUserId: true, customCableState: true },
      });
      if (!reqRow) throw issue('NOT_FOUND', 'Scoped Technical Office request not found.');
      if (reqRow.assignedToUserId !== workOwnerUserId) {
        throw issue('VALIDATION_FAILED', 'Single-request delegation requires the work owner to be the currently assigned engineer.');
      }
    }

    // Strict non-overlap: ALL_OWNER_REQUESTS conflicts with any active overlapping window;
    // SINGLE_REQUEST conflicts with overlapping ALL_OWNER_REQUESTS or same scopedRequestId.
    const overlap = existingForOwner.find((d) => {
      const timeOverlaps = d.startsAt.getTime() < endsAt.getTime() && d.endsAt.getTime() > startsAt.getTime();
      if (!timeOverlaps) return false;
      if (scopeType === 'ALL_OWNER_REQUESTS') return true;
      if (d.scopeType === 'ALL_OWNER_REQUESTS') return true;
      return d.scopedRequestId === scopedRequestId;
    });
    if (overlap) {
      throw issue('CONFLICT', 'An active overlapping delegation already exists for this work owner/request window.');
    }

    const created = await tx.userDelegation.create({
      data: {
        workOwnerUserId: ownerRow.id,
        delegateUserId: delegateRow.id,
        createdByUserId: actorRow.id,
        workOwnerNameSnapshot: ownerRow.fullName,
        delegateNameSnapshot: delegateRow.fullName,
        createdByNameSnapshot: actorRow.fullName,
        scopeType,
        scopedRequestId,
        startsAt,
        endsAt,
        reason,
        isActive: true,
      },
    });

    await tx.auditEvent.create({
      data: {
        actorId: actorRow.id,
        actorName: actorRow.fullName,
        entity: 'UserDelegation',
        entityId: created.id,
        action: 'DELEGATION_CREATED',
        newValue: {
          workOwnerUserId: ownerRow.id,
          delegateUserId: delegateRow.id,
          createdByUserId: actorRow.id,
          scopeType,
          scopedRequestId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          reason,
        },
        message: `Delegated ${ownerRow.fullName}'s work to ${delegateRow.fullName} (${scopeType})`,
      },
    });

    return created;
  });
}

export async function revokeDelegation(actor: RequestActor, delegationId: string, rawReason: string) {
  if (!actor.id || actor.userType === 'customer') {
    throw issue('FORBIDDEN', 'Only authorized leaders or administrators can revoke delegations.');
  }
  const reason = assertEnglishOnlyText(rawReason, 'Revocation reason');
  if (!reason) throw issue('REASON_REQUIRED', 'A revocation reason is required.');

  const prisma = requirePrisma();
  const roles = actorRoleCodes(actor);
  const isAdmin = roles.includes('SYSTEM_ADMINISTRATOR');
  const isToManager = roles.includes('TECHNICAL_OFFICE_MANAGER');

  return prisma.$transaction(async (tx) => {
    const existing = await tx.userDelegation.findUnique({ where: { id: delegationId } });
    if (!existing) throw issue('NOT_FOUND', 'Delegation not found.');

    await acquireDepartmentHierarchyLock(tx, ['Technical Office'], 'SHARED');
    await lockUsersOrderedTx(tx, [actor.id!, existing.workOwnerUserId]);
    await lockDelegationsOrderedTx(tx, [delegationId]);

    const current = await tx.userDelegation.findUnique({ where: { id: delegationId } });
    if (!current) throw issue('NOT_FOUND', 'Delegation not found.');
    if (!current.isActive) {
      throw issue('CONFLICT', 'This delegation has already been revoked or deactivated.');
    }

    if (!isAdmin && !isToManager) {
      const ownerRow = await tx.userAccount.findUnique({
        where: { id: current.workOwnerUserId },
        select: { department: true },
      });
      const inLine = await isUserInManagerLineTx(tx, actor.id!, current.workOwnerUserId, ownerRow?.department);
      if (!inLine) {
        throw issue('FORBIDDEN', 'You are not authorized to revoke this delegation.');
      }
    }

    const updated = await tx.userDelegation.update({
      where: { id: delegationId },
      data: {
        isActive: false,
        revokedAt: new Date(),
        revokedByUserId: actor.id!,
        revokeReason: reason,
      },
    });

    await tx.auditEvent.create({
      data: {
        actorId: actor.id!,
        actorName: actor.name || actor.email || actor.id!,
        entity: 'UserDelegation',
        entityId: updated.id,
        action: 'DELEGATION_REVOKED',
        oldValue: { isActive: true },
        newValue: { isActive: false, revokeReason: reason },
        message: `Revoked delegation ${updated.id}: ${reason}`,
      },
    });

    return updated;
  });
}

/**
 * Server-only active delegation resolver for `mark_cable_created` & internal comments.
 * Never reads client headers or body claims.
 */
export async function resolveServerDelegationContextForRequest(
  tx: {
    userDelegation: { findFirst: (args: any) => Promise<any> };
  },
  actorUserId: string | undefined,
  request: { id: string; assignedToUserId: string | null },
  now = new Date()
): Promise<ServerDelegationAuthContext | null> {
  if (!actorUserId || !request.assignedToUserId) return null;
  if (actorUserId === request.assignedToUserId) return null;

  const row = await tx.userDelegation.findFirst({
    where: {
      workOwnerUserId: request.assignedToUserId,
      delegateUserId: actorUserId,
      isActive: true,
      startsAt: { lte: now },
      endsAt: { gt: now },
      workOwner: { isActive: true, status: 'ACTIVE' },
      delegate: { isActive: true, status: 'ACTIVE' },
      OR: [
        { scopeType: 'ALL_OWNER_REQUESTS' },
        { scopeType: 'SINGLE_REQUEST', scopedRequestId: request.id },
      ],
    },
    orderBy: [{ scopeType: 'desc' }, { createdAt: 'desc' }],
  });

  if (!row) return null;
  return {
    delegationId: row.id,
    workOwnerUserId: row.workOwnerUserId,
    delegateUserId: row.delegateUserId,
    createdByUserId: row.createdByUserId,
    policyMode: getDelegationPolicyMode(),
  };
}
