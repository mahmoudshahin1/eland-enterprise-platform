/**
 * Sales workbench persistence: reads of the inquiries in the Sales stage and the guarded (compare-and-swap)
 * writes of the assignment lock and outcome. No business rules here; those live in domain/salesWorkbench.
 */

import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { updateRequestIfUnchanged } from './customCableAtomicTransition';
import { clearSalesOwnerChangeOnAssign, lockSalesOwnerFamily } from './quotationSalesOwnerRepository';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { SALES_OUTCOME_CANCELLED_BY_CUSTOMER } from '../domain/salesWorkbench';

export const SALES_ROLE_CODES_FOR_ASSIGNMENT = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] as const;
const SALES_TCR_STATES = ['SALES_READY', 'CUSTOMER_NOTIFIED'] as const;

export const salesInquiryInclude = {
  lines: {
    orderBy: { lineNumber: 'asc' },
    select: {
      id: true,
      lineNumber: true,
      materialNumber: true,
      cableDescription: true,
      requestedQuantity: true,
      quantityUom: true,
      requestedLengthMeters: true,
      costingCalculationId: true,
    },
  },
  technicalOfficeRequests: {
    where: { customCableState: { not: null } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      requestNumber: true,
      customCableState: true,
      canonicalStatus: true,
      displayStatus: true,
      assignedToUserId: true,
      inquiryLineId: true,
      processCode: true,
      createdAt: true,
      approvedAt: true,
      approvedByUserName: true,
      autoCostedAt: true,
      assignedTo: { select: { fullName: true } },
    },
  },
  quotations: {
    where: { isCurrent: true, status: { notIn: ['SUPERSEDED', 'CANCELLED'] } },
    orderBy: { versionNo: 'desc' },
    take: 1,
    select: { id: true, quotationNumber: true, versionNo: true, status: true, currency: true, sellingPrice: true, issuedAt: true },
  },
} satisfies Prisma.CommercialInquiryInclude;

export type SalesInquiryRow = Prisma.CommercialInquiryGetPayload<{ include: typeof salesInquiryInclude }>;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

/**
 * The inquiries that have reached Sales: stamped on entry, or (older data) ready for commercial / quoted / with a
 * costed custom cable. A VIP inquiry stays DRAFT until its offer is issued, so a stamped DRAFT counts too.
 * A version the customer replaced stays on the list, closed, as "Cancelled by the customer" with the reason.
 */
const IN_SALES_STAGE: Prisma.CommercialInquiryWhereInput = {
  OR: [
    {
      isCurrent: true,
      status: { notIn: ['CANCELLED'] },
      OR: [
        { salesReceivedAt: { not: null } },
        { status: { in: ['READY_FOR_COMMERCIAL', 'QUOTED'] } },
        { technicalOfficeRequests: { some: { customCableState: { in: [...SALES_TCR_STATES] } } } },
      ],
      NOT: { status: 'DRAFT', salesReceivedAt: null },
    },
    { salesReceivedAt: { not: null }, salesOutcome: SALES_OUTCOME_CANCELLED_BY_CUSTOMER },
  ],
};

export interface SalesListScope {
  /** Sales manager / administrator: every inquiry. */
  all: boolean;
  userId: string;
  /** Customers owned by the user's Sales teams. */
  ownedCustomerIds: string[];
}

export async function listSalesInquiryRows(scope: SalesListScope): Promise<SalesInquiryRow[]> {
  const visibility: Prisma.CommercialInquiryWhereInput = scope.all
    ? {}
    : {
        OR: [
          { salesAssigneeUserId: scope.userId },
          { salesAssigneeUserId: null },
          ...(scope.ownedCustomerIds.length > 0 ? [{ customerMasterId: { in: scope.ownedCustomerIds } }] : []),
        ],
      };
  const rows = await requirePrisma().commercialInquiry.findMany({
    where: { AND: [IN_SALES_STAGE, visibility] },
    include: salesInquiryInclude,
    orderBy: { updatedAt: 'desc' },
    take: 500,
  });
  // A customer portal (V2) inquiry is QUOTED as soon as it is calculated; it reaches Sales only once the customer approves and sends it.
  return rows.filter((row) => row.salesReceivedAt != null || !isV2InquiryMetadata(row.commercialMetadata));
}

/** One inquiry by id, inquiry number or the id of one of its custom cable requests (deep links use either). */
export async function loadSalesInquiryRow(idOrNumber: string): Promise<SalesInquiryRow | null> {
  const prisma = requirePrisma();
  const found = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: idOrNumber }, { inquiryNumber: idOrNumber }, { technicalOfficeRequests: { some: { id: idOrNumber } } }] },
    include: salesInquiryInclude,
  });
  return found;
}

export async function userNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();
  const users = await requirePrisma().userAccount.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true } });
  return new Map(users.map((u) => [u.id, u.fullName]));
}

export async function listAssignableSalesUsers(): Promise<Array<{ userId: string; name: string }>> {
  const rows = await requirePrisma().userRole.findMany({
    where: { role: { code: { in: [...SALES_ROLE_CODES_FOR_ASSIGNMENT] } }, user: { isActive: true } },
    select: { user: { select: { id: true, fullName: true } } },
  });
  const byId = new Map(rows.map((r) => [r.user.id, r.user.fullName]));
  return [...byId].map(([userId, name]) => ({ userId, name })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function costingSnapshotsFor(calculationIds: string[]): Promise<Map<string, unknown>> {
  if (calculationIds.length === 0) return new Map();
  const rows = await requirePrisma().costingCalculation.findMany({ where: { id: { in: calculationIds } }, select: { id: true, outputSnapshot: true } });
  return new Map(rows.map((r) => [r.id, r.outputSnapshot]));
}

export async function bomRowsFor(materialNumbers: string[]) {
  if (materialNumbers.length === 0) return [];
  return requirePrisma().cableBomLine.findMany({
    where: { cableMaterialNumber: { in: materialNumbers } },
    include: { rawMaterial: { select: { description: true } } },
    orderBy: [{ cableMaterialNumber: 'asc' }, { processStage: 'asc' }],
  });
}

export async function engineerAssignedAt(requestId: string): Promise<Array<{ createdAt: Date; metadata: unknown }>> {
  return requirePrisma().technicalOfficeRequestEvent.findMany({
    where: { requestId },
    orderBy: { createdAt: 'asc' },
    select: { createdAt: true, metadata: true },
  });
}

/**
 * Assign / take: succeeds only while nobody holds the inquiry (the loser of a race updates zero rows). The new
 * assignee replaces an earlier manager's Change owner, in the same transaction.
 */
export async function assignIfUnassigned(inquiryId: string, userId: string): Promise<boolean> {
  return requirePrisma().$transaction(async (tx) => {
    // Every version first, in id order, as Change owner locks them: otherwise this would hold the assigned row
    // while waiting for an older version Change owner holds, and the two would deadlock.
    await lockSalesOwnerFamily(tx, inquiryId);
    const { count } = await tx.commercialInquiry.updateMany({
      where: { id: inquiryId, salesAssigneeUserId: null, salesOutcome: null },
      data: { salesAssigneeUserId: userId, salesAssignedAt: new Date() },
    });
    if (count > 0) await clearSalesOwnerChangeOnAssign(tx, inquiryId, userId);
    return count > 0;
  });
}

/** Release: only while the holder is still the one the decision was made against. */
export async function releaseIfHeldBy(inquiryId: string, holderUserId: string): Promise<boolean> {
  const { count } = await requirePrisma().commercialInquiry.updateMany({
    where: { id: inquiryId, salesAssigneeUserId: holderUserId, salesOutcome: null },
    data: { salesAssigneeUserId: null, salesAssignedAt: null },
  });
  return count > 0;
}

export async function closeIfHeldBy(
  inquiryId: string,
  holderUserId: string,
  outcome: 'WON' | 'LOST',
  reason: string | null
): Promise<boolean> {
  const { count } = await requirePrisma().commercialInquiry.updateMany({
    where: { id: inquiryId, salesAssigneeUserId: holderUserId, salesOutcome: null },
    data: { salesOutcome: outcome, salesOutcomeReason: reason, salesClosedAt: new Date() },
  });
  return count > 0;
}

export async function ownedCustomerIdsOf(userId: string): Promise<string[]> {
  const links = await requirePrisma().orgTeamCustomer.findMany({
    where: { team: { isActive: true, department: { code: 'SALES' }, members: { some: { userId, isActive: true } } } },
    select: { customerId: true },
  });
  return [...new Set(links.map((l) => l.customerId))];
}

export interface TcrReturnMove {
  id: string;
  fromState: string;
  fromCanonical: string;
  fromDisplay: string;
  holderUserId: string | null;
  toState: string;
  toCanonical: string;
  toDisplay: string;
}

/**
 * Sales sends the inquiry back (to Costing or the Technical Office) in one transaction: the inquiry leaves the
 * Sales pool (outcome RETURNED, unassigned) and every custom cable request handed to Sales moves to the earlier
 * stage. Any row changed by someone else meanwhile aborts everything with a CONFLICT.
 */
export async function returnUpstream(args: {
  inquiryId: string;
  holderUserId: string | null;
  reason: string;
  action: 'sales_return_to_costing' | 'sales_return_to_to';
  moves: TcrReturnMove[];
  actor: { id?: string; name: string | null };
}): Promise<void> {
  await requirePrisma().$transaction(async (tx) => {
    const { count } = await tx.commercialInquiry.updateMany({
      where: { id: args.inquiryId, salesAssigneeUserId: args.holderUserId, salesOutcome: null },
      data: { salesOutcome: 'RETURNED', salesOutcomeReason: args.reason, salesAssigneeUserId: null, salesAssignedAt: null },
    });
    if (count === 0) {
      throw Object.assign(new Error('This request was changed by someone else. Refresh and try again.'), { code: 'CONFLICT' });
    }
    for (const move of args.moves) {
      await updateRequestIfUnchanged(
        tx,
        { id: move.id, customCableState: move.fromState, assignedToUserId: move.holderUserId },
        args.action,
        { customCableState: move.toState, canonicalStatus: move.toCanonical, displayStatus: move.toDisplay, lastReason: args.reason }
      );
      await tx.technicalOfficeRequestEvent.create({
        data: {
          requestId: move.id,
          fromCanonicalStatus: move.fromCanonical,
          toCanonicalStatus: move.toCanonical,
          fromDisplayStatus: move.fromDisplay,
          toDisplayStatus: move.toDisplay,
          changedByUserId: args.actor.id,
          changedByUserName: args.actor.name,
          notes: `${args.action}: ${args.reason}`,
          metadata: { action: args.action, fromState: move.fromState, toState: move.toState },
        },
      });
    }
  });
}
