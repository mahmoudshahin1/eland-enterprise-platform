import type { Prisma } from '@prisma/client';
import { canChangeSalesOwner } from '../domain/quotationSalesOwner';
import { REGION_LABEL } from '../domain/quotationFlow';
import { notificationPaths } from '../domain/notificationTargets';
import { TAKE_OWNERSHIP_REPS_ONLY, isSalesRepresentative, planTakeOwnershipNotices, takeOwnershipRefusal } from '../domain/salesTakeOwnership';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { legacyNumberWhere } from './legacyInquiryNumber';
import { QuotationFlowError, canJoinPath, getQuotationFlow, isVipInquiry } from './quotationFlowService';
import { loadQuotationSalesOwners, salesTeamRegions, syncFamilyFlowSalesUser } from './quotationSalesOwnerRepository';
import { salesManagersForRegion } from './salesPricingApproval';
import { appendServerAuditTx } from './serverAudit';
import { createUserNotification } from './userNotificationService';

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
  marketRegion: true,
  commercialMetadata: true,
  quotationFlow: { select: { id: true } },
} satisfies Prisma.CommercialInquirySelect;

/**
 * Take ownership (B1): a Sales representative takes an unowned Sales quotation of their own region
 * (rule: takeOwnershipRefusal). The quotation is assigned to them on its current version (the owner rules then read
 * them as its owner), every version's path row names them, an audit entry is written with the change, and the
 * region's Sales managers hear about it. A Sales manager still names or changes the owner with Change owner.
 */
export async function takeQuotationSalesOwnership(inquiryId: string, actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  const actorId = actor.id;
  const actorName = actor.name || actor.email || 'A Sales representative';
  // Refused before anything is read: only a Sales representative takes a quotation.
  if (!isSalesRepresentative(actor) || canChangeSalesOwner(actor)) throw new QuotationFlowError(TAKE_OWNERSHIP_REPS_ONLY, 'FORBIDDEN');
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');

  const legacy = legacyNumberWhere(inquiryId);
  const shown = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }, ...(legacy ? [legacy] : [])] },
    select: FAMILY_SELECT,
  });
  if (!shown) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  const group = shown.inquiryGroupKey || shown.inquiryNumber;

  // One transaction over the locked versions (the order Change owner locks them in): two people taking the same
  // quotation at the same moment are applied one after the other, and the second finds it owned.
  const taken = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${shown.id} OR ("inquiryGroupKey" = ${group} AND "customerId" = ${shown.customerId}) ORDER BY id FOR UPDATE`;
    const family = await tx.commercialInquiry.findMany({
      where: { OR: [{ inquiryGroupKey: group, customerId: shown.customerId }, { id: shown.id }] },
      select: FAMILY_SELECT,
    });
    const current = family.find((row) => row.isCurrent) ?? family.find((row) => row.id === shown.id) ?? shown;
    const [owners, regions] = await Promise.all([loadQuotationSalesOwners(tx, family), salesTeamRegions(tx, actorId)]);
    const refused = takeOwnershipRefusal({
      isSalesRepresentative: true,
      canChangeOwner: false,
      actorRegions: regions,
      quotationRegion: current.marketRegion,
      status: current.status,
      vip: isVipInquiry(current),
      onSalesPath: canJoinPath(current),
      ownerUserIds: owners.ownerUserIds,
    });
    if (refused) throw new QuotationFlowError(refused.message, refused.code);
    const now = new Date();
    await tx.commercialInquiry.update({
      where: { id: current.id },
      data: { salesAssigneeUserId: actorId, salesAssignedAt: now, quotationOwner: actor.name || actor.email || null },
    });
    await syncFamilyFlowSalesUser(tx, family.map((row) => row.id), actorId);
    await appendServerAuditTx(tx, {
      actorId,
      actorName,
      entity: 'CommercialInquiry',
      entityId: current.inquiryNumber,
      action: 'SALES_OWNER_TAKEN',
      oldValue: { ownerUserId: null },
      newValue: { ownerUserId: actorId, ownerName: actorName, marketRegion: current.marketRegion },
      message: `${actorName} took ${current.inquiryNumber} (it had no Sales owner)`,
    });
    return current;
  });

  const region = taken.marketRegion;
  const managers = await salesManagersForRegion(region).catch(() => []);
  const notices = planTakeOwnershipNotices({
    inquiryId: taken.id,
    label: `${taken.inquiryNumber} V${taken.versionNo}`,
    customerName: taken.customerName,
    regionLabel: region ? REGION_LABEL[region] : null,
    actorUserId: actorId,
    actorName,
    managerUserIds: managers.map((m) => m.id),
    link: notificationPaths.salesQuotation(taken.id),
  });
  for (const n of notices) {
    // A failed bell never undoes the take itself.
    await createUserNotification({ ...n, entityType: 'CommercialInquiry', entityId: taken.id }).catch((err) =>
      console.warn('[sales-owner] take notification failed (take kept)', err)
    );
  }
  return getQuotationFlow(taken.id, actor);
}
