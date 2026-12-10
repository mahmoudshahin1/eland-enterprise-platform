/** Prisma-backed collaborators of the customer cable request tracker and the leader messaging. */

import { getPrisma } from './db';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { findDepartmentLeaders, findSalesOwnerUserIds, loadOrgContext, resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope } from './technicalOfficeVisibilityWhere';
import { CUSTOMER_VISIBILITY } from '../domain/customerCableRequestView';
import type { CustomerCableLifecycleFlags } from '../domain/customerCableLifecycle';
import type { CableRequestRecord, StoredThread } from './customerCableRequestService';
import type { StaffCustomerMessageDeps } from './customerMessagesStaffService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

const requestSelect = {
  id: true,
  requestNumber: true,
  customCableState: true,
  createdAt: true,
  updatedAt: true,
  customerId: true,
  teamId: true,
  assignedToUserId: true,
  createdMaterialNumber: true,
  codedMaterialNumber: true,
  inquiry: { select: { id: true, inquiryNumber: true, customerId: true, customerMasterId: true, customerName: true, commercialMetadata: true } },
  inquiryLine: { select: { lineNumber: true, cableDescription: true, requestedQuantity: true, quantityUom: true, materialNumber: true } },
} as const;


function toRecord(row: unknown): CableRequestRecord {
  return row as CableRequestRecord;
}

const ISSUED_STATUSES = ['SUBMITTED', 'ACCEPTED'];

export const prismaStaffCustomerMessageDeps: StaffCustomerMessageDeps = {
  async listRequestRows(ownerKeys) {
    const rows = await requirePrisma().technicalOfficeRequest.findMany({
      where: {
        customCableState: { not: null },
        OR: [
          { customerId: { in: ownerKeys } },
          { inquiry: { customerMasterId: { in: ownerKeys } } },
          { inquiry: { customerId: { in: ownerKeys } } },
        ],
      },
      select: requestSelect,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((r) => toRecord(r));
  },

  async findRequestRow(idOrNumber) {
    const row = await requirePrisma().technicalOfficeRequest.findFirst({
      where: { OR: [{ id: idOrNumber }, { requestNumber: idOrNumber }] },
      select: requestSelect,
    });
    return row ? toRecord(row) : null;
  },

  async lifecycleFlags(inquiryIds) {
    const result = new Map<string, CustomerCableLifecycleFlags>();
    if (inquiryIds.length === 0) return result;
    const prisma = requirePrisma();
    const [quotations, orders] = await Promise.all([
      prisma.commercialQuotation.findMany({
        where: { inquiryId: { in: inquiryIds }, status: { notIn: ['CANCELLED', 'SUPERSEDED'] } },
        select: { inquiryId: true, status: true, issuedAt: true },
      }),
      prisma.epcSalesOrder.findMany({
        where: { inquiryId: { in: inquiryIds }, status: 'CONFIRMED' },
        select: { inquiryId: true },
      }),
    ]);
    for (const id of inquiryIds) {
      const mine = quotations.filter((q) => q.inquiryId === id);
      result.set(id, {
        quotationExists: mine.length > 0,
        quotationIssued: mine.some((q) => q.issuedAt != null || ISSUED_STATUSES.includes(String(q.status))),
        quotationAccepted: mine.some((q) => q.status === 'ACCEPTED'),
        salesOrderExists: orders.some((o) => o.inquiryId === id),
      });
    }
    return result;
  },

  async threadSummaries(requestIds) {
    const map = new Map<string, { messageCount: number; lastMessageAt: Date | null }>();
    if (requestIds.length === 0) return map;
    const threads = await requirePrisma().technicalClarificationThread.findMany({
      where: { technicalOfficeRequestId: { in: requestIds }, visibility: CUSTOMER_VISIBILITY },
      select: { technicalOfficeRequestId: true, _count: { select: { messages: true } }, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } },
    });
    for (const t of threads) {
      if (!t.technicalOfficeRequestId) continue;
      const last = t.messages[0]?.createdAt ?? null;
      const prev = map.get(t.technicalOfficeRequestId);
      map.set(t.technicalOfficeRequestId, {
        messageCount: (prev?.messageCount ?? 0) + t._count.messages,
        lastMessageAt: prev?.lastMessageAt && (!last || prev.lastMessageAt > last) ? prev.lastMessageAt : last,
      });
    }
    return map;
  },

  async listThreads(requestId): Promise<StoredThread[]> {
    const threads = await requirePrisma().technicalClarificationThread.findMany({
      where: { technicalOfficeRequestId: requestId, visibility: CUSTOMER_VISIBILITY },
      select: {
        visibility: true,
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { id: true, authorRole: true, content: true, createdAt: true, authorUser: { select: { fullName: true } } },
        },
      },
    });
    return threads.map((t) => ({
      visibility: t.visibility,
      messages: t.messages.map((m) => ({
        id: m.id,
        authorRole: m.authorRole,
        content: m.content,
        createdAt: m.createdAt,
        authorName: m.authorUser?.fullName || '',
      })),
    }));
  },

  async appendMessage({ request, customerId, authorUserId, authorRole, content }) {
    const prisma = requirePrisma();
    let thread = await prisma.technicalClarificationThread.findFirst({
      where: { technicalOfficeRequestId: request.id, visibility: CUSTOMER_VISIBILITY },
      select: { id: true },
    });
    if (!thread) {
      thread = await prisma.technicalClarificationThread.create({
        data: {
          customerId,
          topic: request.requestNumber,
          createdByUserId: authorUserId,
          technicalOfficeRequestId: request.id,
          inquiryId: request.inquiry?.id ?? null,
          visibility: CUSTOMER_VISIBILITY,
        },
        select: { id: true },
      });
    }
    const message = await prisma.technicalClarificationMessage.create({
      data: { threadId: thread.id, authorUserId, authorRole, content },
      select: { id: true, authorRole: true, content: true, createdAt: true, authorUser: { select: { fullName: true } } },
    });
    await prisma.technicalClarificationThread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } });
    return {
      id: message.id,
      authorRole: message.authorRole,
      content: message.content,
      createdAt: message.createdAt,
      authorName: message.authorUser?.fullName || '',
    };
  },

  findLeaders: (department, customerId) => findDepartmentLeaders(department, customerId),

  async notify(event, context) {
    const result = await notifyWorkflowTransition(event, context);
    if (result.warnings.length > 0) console.warn('[customer-cable-message] notification warnings', event, result.warnings);
  },

  async staffAccess(actor, row) {
    const customerId = row.customerId || row.inquiry?.customerMasterId || null;
    const [salesOwnerUserIds, org] = await Promise.all([
      customerId ? findSalesOwnerUserIds(customerId) : Promise.resolve([] as string[]),
      actor.id ? loadOrgContext(actor.id) : Promise.resolve({ memberships: [], rosters: [] }),
    ]);
    const isTeamManager = org.memberships.some((m) => m.position === 'MANAGER');
    let teamScopeAllows = false;
    if (isTeamManager) {
      try {
        const full = await requirePrisma().technicalOfficeRequest.findUnique({
          where: { id: row.id },
          select: { id: true, requestNumber: true, customerId: true, teamId: true, assignedToUserId: true },
        });
        if (full) {
          assertRequestInScope(await resolveActorVisibility(actor), full);
          teamScopeAllows = true;
        }
      } catch {
        teamScopeAllows = false;
      }
    }
    return { salesOwnerUserIds, isTeamManager, teamScopeAllows };
  },
};
