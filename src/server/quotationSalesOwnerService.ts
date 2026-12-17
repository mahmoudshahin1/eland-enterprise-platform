import type { Prisma } from '@prisma/client';
import {
  CHANGE_SALES_OWNER_MANAGER_ONLY,
  SALES_OWNER_CHANGE_KEY,
  canChangeSalesOwner,
  type SalesOwnerChange,
} from '../domain/quotationSalesOwner';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { legacyNumberWhere } from './legacyInquiryNumber';
import { QuotationFlowError, VIP_NOT_ON_PATH, getQuotationFlow, isVipInquiry } from './quotationFlowService';
import { loadQuotationSalesOwners } from './quotationSalesOwnerRepository';
import { listAssignableSalesUsers } from './salesWorkbenchRepository';
import { appendServerAudit } from './serverAudit';

function metaOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Change owner (item 0): a Sales manager names the active Sales user who owns a Sales-path quotation from now on
 * (for example while its owner is on leave or after a customer's inquiry was copied). The new owner sends it to
 * the Technical Office; the manager does not, unless they named themselves. Recorded on the current version (later
 * versions keep it), set as its Sales assignee, and audited.
 */
export async function changeQuotationSalesOwner(inquiryId: string, input: { userId?: unknown }, actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (!canChangeSalesOwner(actor)) throw new QuotationFlowError(CHANGE_SALES_OWNER_MANAGER_ONLY, 'FORBIDDEN');
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (!userId) throw new QuotationFlowError('Choose the new owner.', 'VALIDATION_FAILED');
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');

  const select = {
    id: true,
    inquiryNumber: true,
    inquiryGroupKey: true,
    customerId: true,
    versionNo: true,
    isCurrent: true,
    status: true,
    createdBy: true,
    salesAssigneeUserId: true,
    commercialMetadata: true,
  } satisfies Prisma.CommercialInquirySelect;
  const legacy = legacyNumberWhere(inquiryId);
  const shown = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }, ...(legacy ? [legacy] : [])] },
    select,
  });
  if (!shown) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  if (isVipInquiry(shown)) throw new QuotationFlowError(VIP_NOT_ON_PATH, 'INVALID_STATE');
  const group = shown.inquiryGroupKey || shown.inquiryNumber;
  const family = await prisma.commercialInquiry.findMany({
    where: { OR: [{ inquiryGroupKey: group, customerId: shown.customerId }, { id: shown.id }] },
    select,
  });
  const current = family.find((row) => row.isCurrent) ?? shown;
  if (current.status === 'CANCELLED' || current.status === 'CLOSED') {
    throw new QuotationFlowError(`This quotation is ${current.status.toLowerCase()}.`, 'INVALID_STATE');
  }
  const target = (await listAssignableSalesUsers()).find((u) => u.userId === userId);
  if (!target) throw new QuotationFlowError('Choose an active Sales user as the owner.', 'VALIDATION_FAILED');

  const before = await loadQuotationSalesOwners(prisma, family);
  if (before.source === 'CHANGED' && before.primaryOwnerUserId === userId) return getQuotationFlow(current.id, actor);
  const now = new Date();
  const change: SalesOwnerChange = {
    userId,
    at: now.toISOString(),
    byUserId: actor.id,
    byName: actor.name || actor.email || null,
    previousUserId: before.primaryOwnerUserId,
  };
  await prisma.commercialInquiry.update({
    where: { id: current.id },
    data: {
      commercialMetadata: { ...metaOf(current.commercialMetadata), [SALES_OWNER_CHANGE_KEY]: { ...change } } as unknown as Prisma.InputJsonValue,
      salesAssigneeUserId: userId,
      salesAssignedAt: now,
    },
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: current.inquiryNumber,
    action: 'SALES_OWNER_CHANGED',
    oldValue: { ownerUserId: before.primaryOwnerUserId },
    newValue: { ownerUserId: userId, ownerName: target.name },
    message: `Sales owner of ${current.inquiryNumber} changed to ${target.name}`,
  });
  return getQuotationFlow(current.id, actor);
}
