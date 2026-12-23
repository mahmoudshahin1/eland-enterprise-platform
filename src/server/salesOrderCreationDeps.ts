import { Prisma } from '@prisma/client';
import { displayInquiryNumber, portalLifecycleFromInquiry } from '../domain/inquiryPortalLifecycle';
import { salesOrderReleaseMetadata } from '../domain/salesOrderCreation';
import { getPrisma } from './db';
import { assertNoOtherFamilyOrder } from './salesOrderRevisions/salesOrderFamily';
import { assertCanMutateCommercialFulfillment } from './rbac';
import { appendServerAudit } from './serverAudit';
import { allocateSalesOrderNumber } from './salesOrderNumbering';
import { notifyWorkflowTransition } from './workflowNotificationService';
import {
  confirmDraftSalesOrder,
  createPortalSalesOrder,
  currentQuotation,
  loadInquiry,
} from './inquiryPortalLifecycleRepository';
import { DomainError } from '../platform/errors/domainError';
import { assertSalesOfferOwnerDomainInTx, salesOrderOwnerCheck } from './salesOfferOwnerGuard';
import type { SalesOrderCreationDeps, SalesOrderFromQuotationDeps } from './salesOrderCreationService';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

const asMetadata = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};

/** Prisma-backed collaborators of the Sales Order creation service. */
export const prismaSalesOrderCreationDeps: SalesOrderCreationDeps = {
  assertCanCreate: assertCanMutateCommercialFulfillment,

  async loadTarget(inquiryId) {
    const inquiry = await loadInquiry(inquiryId);
    const quotation = await currentQuotation(inquiry.id);
    return {
      inquiryId: inquiry.id,
      inquiryNumber: displayInquiryNumber(inquiry),
      versionNo: inquiry.versionNo || 1,
      customerName: inquiry.customerName,
      customerMasterId: inquiry.customerMasterId,
      currency: inquiry.currency,
      metadata: inquiry.commercialMetadata,
      portalLifecycle: portalLifecycleFromInquiry(inquiry),
      quotation: quotation
        ? {
            id: quotation.id,
            quotationNumber: quotation.quotationNumber,
            versionNo: quotation.versionNo,
            status: quotation.status,
            fulfillmentType: quotation.fulfillmentType,
            sellingPrice: quotation.sellingPrice == null ? null : Number(quotation.sellingPrice),
          }
        : null,
    };
  },

  // B3: the quotation's Sales owner, a Sales manager or an administrator. UNAUTHORIZED: both Sales Order routes answer
  // it with 403, as the role checks.
  assertCanActOnQuotation: salesOrderOwnerCheck(),


  async findActiveOrder(quotationId) {
    const order = await requirePrisma().epcSalesOrder.findFirst({
      where: { quotationId, status: { in: ['DRAFT', 'CONFIRMED'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, salesOrderNumber: true, status: true },
    });
    return order;
  },

  async persist({ target, existing, actor, releasedBy, releasedAt }) {
    const prisma = requirePrisma();
    const current = await loadInquiry(target.inquiryId);
    const quotation = await currentQuotation(target.inquiryId);
    if (!quotation) throw Object.assign(new Error('The quotation is no longer available.'), { code: 'INVALID_STATE' });
    // The number is allocated before the transaction; a gap after a rollback is acceptable.
    const newNumber = existing ? null : await allocateSalesOrderNumber();
    return prisma.$transaction(async (tx) => {
      // B3: the quotation row first, then its versions (the order Price and Issue lock them in), and the Sales owner
      // again through this transaction: a Change owner that landed after the first check wins (403), and one that
      // comes later waits until this Sales Order is committed.
      await tx.$queryRaw`SELECT id FROM "CommercialQuotation" WHERE id = ${quotation.id} FOR UPDATE`;
      await assertSalesOfferOwnerDomainInTx(tx, { inquiry: current, actor, step: 'CREATE_SALES_ORDER' });
      // R13-10B: a revised version never opens a second Sales Order of the same inquiry family.
      await assertNoOtherFamilyOrder(tx, { inquiryId: current.id, quotationId: quotation.id });
      let order: { id: string; salesOrderNumber: string };
      let adopted = false;
      if (existing) {
        const confirmed = await confirmDraftSalesOrder(tx, existing.id);
        if (!confirmed) {
          const currentOrder = await tx.epcSalesOrder.findUnique({
            where: { id: existing.id },
            select: { id: true, salesOrderNumber: true, status: true },
          });
          throw new DomainError(
            'CONFLICT',
            currentOrder?.status === 'CONFIRMED'
              ? 'A Sales Order already exists for this inquiry version.'
              : 'The draft Sales Order could not be confirmed.',
            { reason: 'ALREADY_ORDERED' }
          );
        }
        order = confirmed;
        adopted = true;
      } else {
        // Prefer any DRAFT that appeared between readiness and persist (ACCEPT race).
        const draft = await tx.epcSalesOrder.findFirst({
          where: { quotationId: quotation.id, status: 'DRAFT' },
          orderBy: { createdAt: 'desc' },
          select: { id: true },
        });
        if (draft) {
          const confirmed = await confirmDraftSalesOrder(tx, draft.id);
          if (!confirmed) {
            throw new DomainError('CONFLICT', 'A Sales Order already exists for this inquiry version.', {
              reason: 'ALREADY_ORDERED',
            });
          }
          order = confirmed;
          adopted = true;
        } else {
          order = await createPortalSalesOrder(tx, {
            current,
            quotation,
            createdBy: releasedBy,
            status: 'CONFIRMED',
            salesOrderNumber: newNumber as string,
          });
        }
      }
      await tx.commercialInquiry.update({
        where: { id: current.id },
        data: {
          commercialMetadata: {
            ...asMetadata(current.commercialMetadata),
            ...salesOrderReleaseMetadata({ salesOrderId: order.id, salesOrderNumber: order.salesOrderNumber, releasedAt, releasedBy }),
          } as Prisma.InputJsonValue,
          modifiedBy: releasedBy,
        },
      });
      return { salesOrderId: order.id, salesOrderNumber: order.salesOrderNumber, adopted };
    });
  },

  async audit({ actor, target, order }) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'EpcSalesOrder',
      entityId: order.salesOrderNumber,
      action: 'SALES_ORDER_CREATED',
      newValue: { salesOrderId: order.salesOrderId, inquiryId: target.inquiryId, quotationId: target.quotation?.id, adopted: order.adopted },
      message: `Sales Order ${order.salesOrderNumber} created for ${target.inquiryNumber} V${target.versionNo}`,
    });
  },

  notify: notifyWorkflowTransition,
  now: () => new Date(),
};

/** Adds the quotation lookup of the legacy "from quotation" endpoint (by id, or by number → its latest version). */
export const prismaSalesOrderFromQuotationDeps: SalesOrderFromQuotationDeps = {
  ...prismaSalesOrderCreationDeps,
  async findQuotation(idOrNumber) {
    const row = await requirePrisma().commercialQuotation.findFirst({
      where: { OR: [{ id: idOrNumber }, { quotationNumber: idOrNumber }] },
      orderBy: { versionNo: 'desc' },
      select: { id: true, inquiryId: true, quotationNumber: true, versionNo: true, isCurrent: true, supersededByQuotationId: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      inquiryId: row.inquiryId,
      quotationNumber: row.quotationNumber,
      versionNo: row.versionNo,
      isCurrent: row.isCurrent && !row.supersededByQuotationId,
    };
  },
};
