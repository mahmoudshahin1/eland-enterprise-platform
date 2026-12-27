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
import { QuotationFlowError, VIP_NOT_ON_PATH, getQuotationFlow, isVipInquiry, salesOwnerChangeRefusal, isSalesSectionHead } from './quotationFlowService';
import { isUserHeadOfSales, salesTeamRegions, loadQuotationSalesOwners, syncFamilyFlowSalesUser } from './quotationSalesOwnerRepository';
import { listAssignableSalesUsers } from './salesWorkbenchRepository';
import { appendServerAudit } from './serverAudit';
import { createUserNotification } from './userNotificationService';
import { notificationPaths } from '../domain/notificationTargets';

/** The bell for the new Sales owner (the quotation is theirs to follow now) and a short one for the earlier owner. */
export function planSalesOwnerChangeNotices(input: {
  inquiryId: string;
  label: string;
  customerName: string | null;
  actorUserId: string;
  actorName: string;
  newOwnerUserId: string;
  newOwnerName: string;
  previousOwnerUserId: string | null;
}): Array<{ userAccountId: string; title: string; message: string; eventCode: string; link: string }> {
  const link = notificationPaths.salesQuotation(input.inquiryId);
  const customer = input.customerName ? ` for ${input.customerName}` : '';
  const out: Array<{ userAccountId: string; title: string; message: string; eventCode: string; link: string }> = [];
  if (input.newOwnerUserId !== input.actorUserId) {
    out.push({
      userAccountId: input.newOwnerUserId,
      title: `${input.label} is now yours`,
      message: `${input.actorName} made you the Sales owner of ${input.label}${customer}.`,
      eventCode: 'SALES_OWNER_ASSIGNED',
      link,
    });
  }
  const previous = input.previousOwnerUserId;
  if (previous && previous !== input.newOwnerUserId && previous !== input.actorUserId) {
    out.push({
      userAccountId: previous,
      title: `${input.label} has a new Sales owner`,
      message: `${input.actorName} made ${input.newOwnerName} the Sales owner of ${input.label}. It left your list.`,
      eventCode: 'SALES_OWNER_REMOVED',
      link,
    });
  }
  return out;
}

const FAMILY_SELECT = {
  id: true,
  inquiryNumber: true,
  inquiryGroupKey: true,
  customerName: true,
  customerId: true,
  versionNo: true,
  isCurrent: true,
  status: true,
  createdBy: true,
  salesAssigneeUserId: true,
  commercialMetadata: true,
  marketRegion: true,
  quotationFlow: { select: { id: true } },
} satisfies Prisma.CommercialInquirySelect;

function metaOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export const OTHER_REGION_OWNER_MESSAGE = 'This quotation belongs to another market region.';

/**
 * Change owner (item 0): a Sales manager, or the section head of the quotation's region, names the active Sales user who owns a Sales-path quotation from now on
 * (for example while its owner is on leave or after a customer's inquiry was copied). The new owner sends it to
 * the Technical Office; the manager does not, unless they named themselves. Recorded on the current version (later
 * versions keep it), set as its Sales assignee, and audited.
 */
export async function changeQuotationSalesOwner(inquiryId: string, input: { userId?: unknown }, actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  const sectionHead = await isSalesSectionHead(actor);
  if (!canChangeSalesOwner(actor) && !sectionHead) throw new QuotationFlowError(CHANGE_SALES_OWNER_MANAGER_ONLY, 'FORBIDDEN');
  const actorId = actor.id;
  const userId = typeof input.userId === 'string' ? input.userId.trim() : '';
  if (!userId) throw new QuotationFlowError('Choose the new owner.', 'VALIDATION_FAILED');
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');

  const legacy = legacyNumberWhere(inquiryId);
  const shown = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }, ...(legacy ? [legacy] : [])] },
    select: FAMILY_SELECT,
  });
  if (!shown) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  if (isVipInquiry(shown)) throw new QuotationFlowError(VIP_NOT_ON_PATH, 'INVALID_STATE');
  const target = (await listAssignableSalesUsers()).find((u) => u.userId === userId);
  if (!target) throw new QuotationFlowError('Choose an active Sales user as the owner.', 'VALIDATION_FAILED');
  // This route has its own rule in place of the gate's: the quotation's region and the new owner's must be the person's.
  const ownRegions = await salesTeamRegions(prisma, actorId);
  if (ownRegions.length && shown.marketRegion && !ownRegions.includes(shown.marketRegion) && !(await isUserHeadOfSales(prisma, actorId))) {
    throw new QuotationFlowError(OTHER_REGION_OWNER_MESSAGE, 'FORBIDDEN');
  }
  const targetRegions = await salesTeamRegions(prisma, userId);
  if (targetRegions.length && shown.marketRegion && !targetRegions.includes(shown.marketRegion)) {
    throw new QuotationFlowError('That Sales user works for another market region.', 'VALIDATION_FAILED');
  }
  const group = shown.inquiryGroupKey || shown.inquiryNumber;

  // One transaction over the locked versions: two changes (or a change and a copy to a new version) at the same
  // moment are applied one after the other, each reading what the other wrote.
  const changed = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${shown.id} OR ("inquiryGroupKey" = ${group} AND "customerId" = ${shown.customerId}) ORDER BY id FOR UPDATE`;
    const family = await tx.commercialInquiry.findMany({
      where: { OR: [{ inquiryGroupKey: group, customerId: shown.customerId }, { id: shown.id }] },
      select: FAMILY_SELECT,
    });
    const current = family.find((row) => row.isCurrent) ?? family.find((row) => row.id === shown.id) ?? shown;
    // The same rule that shows Change owner on the Sales quotation page.
    const refused = salesOwnerChangeRefusal(current, actor, sectionHead);
    if (refused) throw new QuotationFlowError(refused.message, refused.code);
    const before = await loadQuotationSalesOwners(tx, family);
    if (before.source === 'CHANGED' && before.primaryOwnerUserId === userId) return { current, before: null };
    const now = new Date();
    const change: SalesOwnerChange = {
      userId,
      at: now.toISOString(),
      byUserId: actorId,
      byName: actor.name || actor.email || null,
      previousUserId: before.primaryOwnerUserId,
    };
    await tx.commercialInquiry.update({
      where: { id: current.id },
      data: {
        commercialMetadata: { ...metaOf(current.commercialMetadata), [SALES_OWNER_CHANGE_KEY]: { ...change } } as unknown as Prisma.InputJsonValue,
        salesAssigneeUserId: userId,
        salesAssignedAt: now,
        // The register's "Quotation Owner" column reads this display name.
        quotationOwner: target.name,
      },
    });
    // The path rows name the owner too: the "mine" list, the dashboards and the Technical Office's notifications
    // to Sales read them, so every version's row follows the new owner.
    await syncFamilyFlowSalesUser(tx, family.map((row) => row.id), userId);
    return { current, before };
  });

  if (changed.before) {
    await appendServerAudit({
      actorId,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: changed.current.inquiryNumber,
      action: 'SALES_OWNER_CHANGED',
      oldValue: { ownerUserId: changed.before.primaryOwnerUserId },
      newValue: { ownerUserId: userId, ownerName: target.name },
      message: `Sales owner of ${changed.current.inquiryNumber} changed to ${target.name}`,
    });
    const notices = planSalesOwnerChangeNotices({
      inquiryId: changed.current.id,
      label: `${changed.current.inquiryNumber} V${changed.current.versionNo}`,
      customerName: changed.current.customerName,
      actorUserId: actorId,
      actorName: actor.name || actor.email || 'A Sales manager',
      newOwnerUserId: userId,
      newOwnerName: target.name,
      previousOwnerUserId: changed.before.primaryOwnerUserId,
    });
    for (const n of notices) {
      // A failed bell never undoes the change itself.
      await createUserNotification({ ...n, entityType: 'CommercialInquiry', entityId: changed.current.id }).catch((err) =>
        console.warn('[sales-owner] notification failed (change kept)', err)
      );
    }
  }
  return getQuotationFlow(changed.current.id, actor);
}
