import { randomUUID } from 'node:crypto';
import { getPrisma } from './db';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { actorRoleCodes } from './orgStructureRepository';
import { assertEnglishOnlyText } from '../domain/englishOnlyValidation';
import {
  acquireDepartmentHierarchyLock,
  isS1AuthorizedActor,
  isS5DirectorAuthorizedActor,
  lockRequestsOrderedTx,
  lockUsersOrderedTx,
} from './orgHierarchyConcurrency';

export const ESCALATION_RESOLUTION_OUTCOMES = ['REASSIGNED', 'UNBLOCKED', 'ACKNOWLEDGED', 'CANCELLED'] as const;
export type EscalationResolutionOutcome = (typeof ESCALATION_RESOLUTION_OUTCOMES)[number];

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DB_UNAVAILABLE', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function chaseRequest(actor: RequestActor, requestId: string, rawNote?: string) {
  if (!(await isS1AuthorizedActor(actor))) {
    throw issue('FORBIDDEN', 'Only Section Heads, Technical Office Managers, or Administrators can chase a request.');
  }
  const note = rawNote ? assertEnglishOnlyText(rawNote, 'Chase note') : '';
  const prisma = requirePrisma();
  const reqRow = await prisma.technicalOfficeRequest.findUnique({
    where: { id: requestId },
    select: { id: true, requestNumber: true, customCableState: true, canonicalStatus: true, displayStatus: true, assignedToUserId: true },
  });
  if (!reqRow) throw issue('NOT_FOUND', 'Technical Office request not found.');
  if (['CUSTOMER_APPROVED', 'REJECTED', 'CANCELLED'].includes(String(reqRow.customCableState || ''))) {
    throw issue('INVALID_STATE', 'Cannot chase a closed request.');
  }

  const actorName = actor.name || actor.email || actor.id || 'Manager';
  const chasedAt = new Date().toISOString();
  await prisma.$transaction(async (tx) => {
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: reqRow.id,
        fromCanonicalStatus: reqRow.canonicalStatus,
        toCanonicalStatus: reqRow.canonicalStatus,
        fromDisplayStatus: reqRow.displayStatus,
        toDisplayStatus: reqRow.displayStatus,
        changedByUserId: actor.id ?? null,
        changedByUserName: actorName,
        notes: note || 'Manual chase reminder sent by Technical Office leadership.',
        metadata: { eventType: 'CHASE_SENT', chasedAt, assigneeUserId: reqRow.assignedToUserId },
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: actor.id ?? null,
        actorName,
        entity: 'TechnicalOfficeRequest',
        entityId: reqRow.id,
        action: 'REQUEST_CHASED',
        newValue: { note: note || null, chasedAt },
        message: `Chased request ${reqRow.requestNumber}`,
      },
    });
  });
  return { ok: true, requestId: reqRow.id, chasedAt };
}

async function findIndependentEscalationResolversTx(tx: any, excludedIds: string[]) {
  const candidates = await tx.userAccount.findMany({
    where: {
      id: { notIn: excludedIds },
      isActive: true,
      status: 'ACTIVE',
      userType: 'internal',
      OR: [
        { isTechnicalOfficeDepartmentHead: true },
        { roles: { some: { role: { code: 'SYSTEM_ADMINISTRATOR' } } } },
      ],
    },
    select: { id: true, fullName: true, isTechnicalOfficeDepartmentHead: true },
    orderBy: [{ isTechnicalOfficeDepartmentHead: 'desc' }, { fullName: 'asc' }],
  });
  return candidates as Array<{ id: string; fullName: string; isTechnicalOfficeDepartmentHead: boolean }>;
}

export async function escalateRequest(
  actor: RequestActor,
  requestId: string,
  input: { reason: string; escalatedToUserId?: string | null }
) {
  if (!actor.id || !(await isS1AuthorizedActor(actor))) {
    throw issue('FORBIDDEN', 'Only Section Heads, Technical Office Managers, or Administrators can escalate a request.');
  }
  const reason = assertEnglishOnlyText(input.reason, 'Escalation reason');
  if (!reason) throw issue('REASON_REQUIRED', 'Escalation reason is required.');

  const prisma = requirePrisma();
  return prisma.$transaction(async (tx) => {
    await acquireDepartmentHierarchyLock(tx, ['Technical Office', 'Administration'], 'SHARED');
    await lockUsersOrderedTx(tx, [actor.id!, input.escalatedToUserId]);
    await lockRequestsOrderedTx(tx, [requestId]);

    const current = await tx.technicalOfficeRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requestNumber: true,
        customCableState: true,
        canonicalStatus: true,
        displayStatus: true,
        escalationCycleCount: true,
        escalatedAt: true,
        escalationResolvedAt: true,
      },
    });
    if (!current) throw issue('NOT_FOUND', 'Technical Office request not found.');
    if (['CUSTOMER_APPROVED', 'REJECTED', 'CANCELLED'].includes(String(current.customCableState || ''))) {
      throw issue('INVALID_STATE', 'Cannot escalate a terminal request.');
    }

    const independentResolvers = await findIndependentEscalationResolversTx(tx, [actor.id!]);
    if (independentResolvers.length === 0) {
      throw issue(
        'VALIDATION_FAILED',
        'No active independent escalation resolver (Department Head or another System Administrator) is available.'
      );
    }

    const chosenRecipient = input.escalatedToUserId
      ? independentResolvers.find((r) => r.id === input.escalatedToUserId)
      : independentResolvers[0];
    if (!chosenRecipient) {
      throw issue('VALIDATION_FAILED', 'Selected escalation recipient is not an active independent resolver.');
    }

    const cycleId = `esc_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const nextCycleNumber = (current.escalationCycleCount || 0) + 1;
    const now = new Date();

    const updated = await tx.technicalOfficeRequest.updateMany({
      where: {
        id: requestId,
        customCableState: { notIn: ['CUSTOMER_APPROVED', 'REJECTED', 'CANCELLED'] },
        OR: [{ escalatedAt: null }, { escalationResolvedAt: { not: null } }],
      },
      data: {
        escalationCycleId: cycleId,
        escalationCycleCount: nextCycleNumber,
        escalatedAt: now,
        escalatedByUserId: actor.id!,
        escalatedToUserId: chosenRecipient.id,
        escalationReason: reason,
        escalationResolvedAt: null,
        escalationResolvedByUserId: null,
        escalationResolutionOutcome: null,
        escalationResolutionNote: null,
      },
    });

    if (updated.count === 0) {
      throw issue('CONFLICT', 'This request already has an open escalation cycle.');
    }

    const actorName = actor.name || actor.email || actor.id!;
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: current.id,
        fromCanonicalStatus: current.canonicalStatus,
        toCanonicalStatus: current.canonicalStatus,
        fromDisplayStatus: current.displayStatus,
        toDisplayStatus: current.displayStatus,
        changedByUserId: actor.id!,
        changedByUserName: actorName,
        notes: reason,
        metadata: {
          eventType: 'ESCALATION_OPENED',
          escalationCycleId: cycleId,
          cycleNumber: nextCycleNumber,
          escalatedToUserId: chosenRecipient.id,
          escalatedToName: chosenRecipient.fullName,
        },
      },
    });

    await tx.auditEvent.create({
      data: {
        actorId: actor.id!,
        actorName,
        entity: 'TechnicalOfficeRequest',
        entityId: current.id,
        action: 'ESCALATION_OPENED',
        newValue: {
          escalationCycleId: cycleId,
          cycleNumber: nextCycleNumber,
          escalatedToUserId: chosenRecipient.id,
          reason,
        },
        message: `Escalated ${current.requestNumber} (cycle ${nextCycleNumber}) to ${chosenRecipient.fullName}`,
      },
    });

    return tx.technicalOfficeRequest.findUnique({ where: { id: requestId } });
  });
}

export async function resolveEscalation(
  actor: RequestActor,
  requestId: string,
  input: { outcome: EscalationResolutionOutcome; note: string; recoveryOverride?: boolean }
) {
  if (!actor.id || !(await isS5DirectorAuthorizedActor(actor))) {
    throw issue('FORBIDDEN', 'Only an authorized Technical Office Department Head or System Administrator can resolve escalations.');
  }
  const outcome = String(input.outcome || '').trim().toUpperCase() as EscalationResolutionOutcome;
  if (!ESCALATION_RESOLUTION_OUTCOMES.includes(outcome)) {
    throw issue('VALIDATION_FAILED', `Invalid escalation outcome: ${input.outcome}`);
  }
  const note = assertEnglishOnlyText(input.note, 'Escalation resolution note');
  if (!note) throw issue('REASON_REQUIRED', 'Escalation resolution note is required.');

  const prisma = requirePrisma();
  const roles = actorRoleCodes(actor);
  const isAdmin = roles.includes('SYSTEM_ADMINISTRATOR');

  return prisma.$transaction(async (tx) => {
    await acquireDepartmentHierarchyLock(tx, ['Technical Office', 'Administration'], 'SHARED');
    await lockUsersOrderedTx(tx, [actor.id!]);
    await lockRequestsOrderedTx(tx, [requestId]);

    const current = await tx.technicalOfficeRequest.findUnique({
      where: { id: requestId },
      select: {
        id: true,
        requestNumber: true,
        canonicalStatus: true,
        displayStatus: true,
        escalationCycleId: true,
        escalationCycleCount: true,
        escalatedAt: true,
        escalatedByUserId: true,
        escalatedToUserId: true,
        escalationResolvedAt: true,
      },
    });
    if (!current) throw issue('NOT_FOUND', 'Technical Office request not found.');
    if (!current.escalatedAt || current.escalationResolvedAt || !current.escalationCycleId) {
      throw issue('CONFLICT', 'This request does not have an open escalation.');
    }
    if (current.escalatedByUserId === actor.id) {
      throw issue('FORBIDDEN', 'An escalation initiator cannot resolve their own escalation.');
    }
    if (current.escalatedToUserId !== actor.id && !(isAdmin && input.recoveryOverride)) {
      throw issue('FORBIDDEN', 'Only the assigned escalation recipient (or an administrator recovery override) can resolve this escalation.');
    }

    const now = new Date();
    const updated = await tx.technicalOfficeRequest.updateMany({
      where: {
        id: requestId,
        escalationCycleId: current.escalationCycleId,
        escalatedAt: { not: null },
        escalationResolvedAt: null,
      },
      data: {
        escalationResolvedAt: now,
        escalationResolvedByUserId: actor.id!,
        escalationResolutionOutcome: outcome,
        escalationResolutionNote: note,
      },
    });
    if (updated.count === 0) {
      throw issue('CONFLICT', 'Escalation was already resolved concurrently.');
    }

    const actorName = actor.name || actor.email || actor.id!;
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: current.id,
        fromCanonicalStatus: current.canonicalStatus,
        toCanonicalStatus: current.canonicalStatus,
        fromDisplayStatus: current.displayStatus,
        toDisplayStatus: current.displayStatus,
        changedByUserId: actor.id!,
        changedByUserName: actorName,
        notes: note,
        metadata: {
          eventType: 'ESCALATION_RESOLVED',
          escalationCycleId: current.escalationCycleId,
          cycleNumber: current.escalationCycleCount,
          outcome,
          recoveryOverride: Boolean(input.recoveryOverride && current.escalatedToUserId !== actor.id),
        },
      },
    });

    await tx.auditEvent.create({
      data: {
        actorId: actor.id!,
        actorName,
        entity: 'TechnicalOfficeRequest',
        entityId: current.id,
        action: 'ESCALATION_RESOLVED',
        newValue: {
          escalationCycleId: current.escalationCycleId,
          cycleNumber: current.escalationCycleCount,
          outcome,
          note,
        },
        message: `Resolved escalation on ${current.requestNumber} (${outcome})`,
      },
    });

    return tx.technicalOfficeRequest.findUnique({ where: { id: requestId } });
  });
}

export async function rerouteOpenEscalationsOnDeactivationTx(
  tx: any,
  deactivatedUserId: string,
  actor: RequestActor
): Promise<number> {
  const openEscalations = await tx.technicalOfficeRequest.findMany({
    where: {
      escalatedToUserId: deactivatedUserId,
      escalatedAt: { not: null },
      escalationResolvedAt: null,
    },
    select: {
      id: true,
      requestNumber: true,
      canonicalStatus: true,
      displayStatus: true,
      escalationCycleId: true,
      escalationCycleCount: true,
      escalatedByUserId: true,
    },
  });
  if (openEscalations.length === 0) return 0;

  await lockRequestsOrderedTx(tx, openEscalations.map((e: any) => e.id));
  const actorName = actor.name || actor.email || actor.id || 'System';

  for (const esc of openEscalations) {
    const excluded = [deactivatedUserId, ...(esc.escalatedByUserId ? [esc.escalatedByUserId] : [])];
    const fallbacks = await findIndependentEscalationResolversTx(tx, excluded);
    if (fallbacks.length === 0) {
      throw issue(
        'VALIDATION_FAILED',
        `Cannot deactivate user because open escalation on ${esc.requestNumber} would have no independent active resolver.`
      );
    }
    const nextRecipient = fallbacks[0];
    await tx.technicalOfficeRequest.update({
      where: { id: esc.id },
      data: { escalatedToUserId: nextRecipient.id },
    });
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: esc.id,
        fromCanonicalStatus: esc.canonicalStatus,
        toCanonicalStatus: esc.canonicalStatus,
        fromDisplayStatus: esc.displayStatus,
        toDisplayStatus: esc.displayStatus,
        changedByUserId: actor.id ?? null,
        changedByUserName: actorName,
        notes: `Escalation rerouted to ${nextRecipient.fullName} because the previous recipient was deactivated.`,
        metadata: {
          eventType: 'ESCALATION_REROUTED_RECIPIENT_INACTIVE',
          escalationCycleId: esc.escalationCycleId,
          cycleNumber: esc.escalationCycleCount,
          previousRecipientUserId: deactivatedUserId,
          nextRecipientUserId: nextRecipient.id,
        },
      },
    });
  }
  return openEscalations.length;
}
