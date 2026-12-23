/**
 * R13-10B (D5): the Sales Order Amendment.
 *
 *   prepareSalesOrderAmendment   called where the code used to change an existing order (path A: the customer accepted a revised version;
 *                                path B: a revised version was approved and released internally). The order is NOT changed: a pending
 *                                amendment is recorded, an older pending one is marked SUPERSEDED (kept), and the owning Sales Rep is told.
 *   approveSalesOrderAmendment   "Approve Sales Order Amendment": only a current Sales owner of the quotation, with a reason. In one
 *                                transaction the order takes the new version (lines replaced, quotation relinked, same number) and the next
 *                                revision is written (insert-only) with the approver, the reason, the previous revision and the version; the
 *                                audit entry is written and Planning is told afterwards.
 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { DomainError, issue } from '../../platform/errors/domainError';
import { appendServerAuditTx } from '../serverAudit';
import { assertSalesOfferOwnerDomainInTx, prismaSalesOwnerIds } from '../salesOfferOwnerGuard';
import { salesOrderLineData } from '../inquiryPortalLifecycleRepository';
import { createUserNotification } from '../userNotificationService';
import { notifyWorkflowTransition } from '../workflowNotificationService';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import { getInquiryProcessCode } from '../../domain/inquiryProcessCommands';
import {
  AMENDMENT_REASON_MAX,
  amendmentApprovalRefusal,
  amendmentPrepareRefusal,
  normalisedValue,
  revisionLabel,
  type AmendmentPath,
  SALES_ORDER_HEADER_FIELDS,
} from '../../domain/salesOrderRevision/salesOrderRevisionRules';
import { ensureRevisionZero, loadOrderForRevisions, versionHeaderFields } from './salesOrderRevisionService';

type Tx = Prisma.TransactionClient;

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const actorName = (actor: { name?: string | null; email?: string | null }) => actor.name || actor.email || 'user';

export interface PreparedAmendment {
  amendmentId: string;
  salesOrderId: string;
  salesOrderNumber: string;
  /** True when an amendment for this very quotation version was already waiting (nothing new was made). */
  alreadyPending: boolean;
  supersededAmendmentId: string | null;
}

/**
 * Records a pending amendment of an order for a revised Quotation Version, without touching the order. Idempotent for the same version.
 * Returns null when the version already IS the order's own (nothing to amend).
 */
export async function prepareSalesOrderAmendment(
  tx: Tx,
  input: { orderId: string; toQuotationId: string; path: AmendmentPath; actor: { id?: string | null; name?: string | null; email?: string | null } }
): Promise<PreparedAmendment | null> {
  await tx.$queryRaw`SELECT id FROM "EpcSalesOrder" WHERE id = ${input.orderId} FOR UPDATE`;
  const order = await tx.epcSalesOrder.findUniqueOrThrow({ where: { id: input.orderId }, select: { id: true, salesOrderNumber: true, status: true, quotationId: true } });
  const refusal = amendmentPrepareRefusal({ orderStatus: order.status });
  if (refusal) throw issue('INVALID_STATE', refusal);
  if (order.quotationId === input.toQuotationId) return null;
  await ensureRevisionZero(tx, order.id);
  const latest = await tx.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: order.id }, orderBy: { revNo: 'desc' }, select: { id: true } });
  const quotation = await tx.commercialQuotation.findUnique({ where: { id: input.toQuotationId }, select: { id: true, quotationNumber: true, versionNo: true, inquiryId: true } });
  if (!quotation) throw issue('NOT_FOUND', 'The revised quotation version was not found.');
  const pending = await tx.salesOrderAmendment.findFirst({ where: { salesOrderId: order.id, status: 'PENDING_APPROVAL' } });
  if (pending && pending.toQuotationId === quotation.id) {
    return { amendmentId: pending.id, salesOrderId: order.id, salesOrderNumber: order.salesOrderNumber, alreadyPending: true, supersededAmendmentId: null };
  }
  const id = `soa_${randomUUID().replace(/-/g, '')}`;
  // A newer prepared version replaces the older pending one (kept, never deleted); the one-pending index forbids both at once.
  if (pending) await tx.salesOrderAmendment.update({ where: { id: pending.id }, data: { status: 'SUPERSEDED', supersededByAmendmentId: id } });
  await tx.salesOrderAmendment.create({
    data: {
      id,
      salesOrderId: order.id,
      salesOrderNumber: order.salesOrderNumber,
      fromRevisionId: latest.id,
      toQuotationId: quotation.id,
      toQuotationNumber: quotation.quotationNumber,
      toQuotationVersionNo: quotation.versionNo,
      toInquiryId: quotation.inquiryId,
      path: input.path,
      preparedBy: actorName(input.actor),
      preparedByUserId: input.actor.id ?? null,
    },
  });
  await appendServerAuditTx(tx, {
    actorId: input.actor.id ?? undefined,
    actorName: actorName(input.actor),
    entity: 'EpcSalesOrder',
    entityId: order.salesOrderNumber,
    action: 'SALES_ORDER_AMENDMENT_PREPARED',
    newValue: { amendmentId: id, path: input.path, toQuotationId: quotation.id, toQuotation: `${quotation.quotationNumber} V${quotation.versionNo}`, supersededAmendmentId: pending?.id ?? null },
    message: `Amendment of ${order.salesOrderNumber} prepared from ${quotation.quotationNumber} V${quotation.versionNo} (path ${input.path}); the order is unchanged`,
  });
  return { amendmentId: id, salesOrderId: order.id, salesOrderNumber: order.salesOrderNumber, alreadyPending: false, supersededAmendmentId: pending?.id ?? null };
}

/** After the commit: the owning Sales Rep(s) are told an amendment waits for them. A failure never undoes the amendment. */
export async function notifyOwnersOfAmendment(prepared: PreparedAmendment, inquiryId: string | null): Promise<void> {
  try {
    if (prepared.alreadyPending || !inquiryId) return;
    const prisma = db();
    const inquiry = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true } });
    if (!inquiry) return;
    const owners = await prismaSalesOwnerIds(inquiry);
    for (const userAccountId of owners) {
      await createUserNotification({
        userAccountId,
        title: `Sales Order ${prepared.salesOrderNumber}: an amendment waits for your approval`,
        message: `A revised quotation version was prepared for Sales Order ${prepared.salesOrderNumber}. The order is unchanged until you approve the amendment on the Sales page.`,
        eventCode: 'SALES_ORDER_AMENDMENT_PREPARED',
        entityType: 'EpcSalesOrder',
        entityId: prepared.salesOrderId,
        link: `/internal/quotations?inquiry=${encodeURIComponent(inquiry.id)}`,
      });
    }
  } catch (err) {
    console.warn('[sales-order-amendment] owner notice failed (amendment kept)', err);
  }
}

function reasonText(value: unknown): string {
  const checked = validateEnglishOnlyText(value, 'Reason');
  if (checked.ok === false) throw issue('VALIDATION_FAILED', checked.message);
  return checked.value.trim();
}

export interface ApprovedAmendment {
  amendmentId: string;
  salesOrderId: string;
  salesOrderNumber: string;
  revisionId: string;
  revNo: number;
  label: string;
}

export interface ApprovalDone extends ApprovedAmendment {
  notice: { inquiryId: string | null; quotationNumber: string; quotationVersion: number; customerName: string; customerMasterId: string | null };
}

interface ApprovalOptions {
  /** VIP direct update (owner answer O52): the customer's acceptance itself updates the order; there is no Sales owner step and no owner needed. */
  direct?: boolean;
}

/** The approval inside a transaction (also the VIP direct update). */
async function approveInTx(
  tx: Tx,
  amendmentId: string,
  reasonRaw: string,
  actor: { id?: string | null; name?: string | null; email?: string | null; roles?: string[]; role?: string },
  opts: ApprovalOptions = {}
): Promise<ApprovalDone> {
  const first = await tx.salesOrderAmendment.findUnique({ where: { id: amendmentId }, select: { id: true, salesOrderId: true } });
  if (!first) throw issue('NOT_FOUND', 'That amendment was not found.');
  // The order is locked first (the one-writer rule of every change to it), then the owner is checked through the transaction: a Change owner
  // that committed meanwhile is seen here, and one that comes later waits until this approval has committed.
  await tx.$queryRaw`SELECT id FROM "EpcSalesOrder" WHERE id = ${first.salesOrderId} FOR UPDATE`;
  const order = await tx.epcSalesOrder.findUniqueOrThrow({ where: { id: first.salesOrderId }, include: { lines: true } });
  const amendment = await tx.salesOrderAmendment.findUniqueOrThrow({ where: { id: amendmentId } });
  const inquiry = order.inquiryId
    ? await tx.commercialInquiry.findUnique({ where: { id: order.inquiryId }, select: { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true, commercialMetadata: true } })
    : null;
  // The Sales owner step is for Standard quotations. The VIP direct update has no owner step (the request may have no Sales owner at all).
  if (!opts.direct) {
    if (!inquiry) throw new DomainError('UNAUTHORIZED', "Only the quotation's Sales owner can approve the Sales Order amendment: this order has no quotation to name an owner.", { reason: 'NOT_SALES_OWNER' });
    await assertSalesOfferOwnerDomainInTx(tx, { inquiry, actor: { id: actor.id, roles: actor.roles, role: actor.role }, step: 'SO_AMENDMENT' });
  }

  const quotation = await tx.commercialQuotation.findUnique({
    where: { id: amendment.toQuotationId },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
  });
  const accepted = Boolean(
    quotation &&
      !quotation.supersededByQuotationId &&
      (quotation.status === 'ACCEPTED' || (quotation.commercialApprovalStatus === 'APPROVED' && quotation.fulfillmentType === 'DIRECT_ORDER'))
  );
  const refusal = amendmentApprovalRefusal({
    amendmentStatus: amendment.status,
    orderStatus: order.status,
    integrationStatus: order.integrationStatus,
    quotationStillAccepted: accepted,
    reason: reasonRaw,
  });
  if (refusal) {
    throw issue(refusal.code === 'REASON_REQUIRED' || refusal.code === 'REASON_TOO_LONG' ? 'VALIDATION_FAILED' : refusal.code === 'NOT_PENDING' ? 'CONFLICT' : 'INVALID_STATE', refusal.message);
  }
  const reason = reasonText(reasonRaw);
  if (reason.length > AMENDMENT_REASON_MAX) throw issue('VALIDATION_FAILED', `The reason can have at most ${AMENDMENT_REASON_MAX} characters.`);

  await ensureRevisionZero(tx, order.id);
  const latest = await tx.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: order.id }, orderBy: { revNo: 'desc' } });
  if (latest.id !== amendment.fromRevisionId) {
    throw issue('CONFLICT', 'The Sales Order moved to another revision after this amendment was prepared. Reload.');
  }
  const next = latest.revNo + 1;
  const lineData = salesOrderLineData(quotation!.lines);

  // The live order takes the new version under the same number; revisionNo (kept for compatibility) is the revision number plus one.
  await tx.epcSalesOrderLine.deleteMany({ where: { salesOrderId: order.id } });
  // The header follows the revised version too (currency, terms, incoterms, customer reference), as Compare showed before the approval.
  const versionHeader = await versionHeaderFields(tx, amendment.toInquiryId);
  await tx.epcSalesOrder.update({
    where: { id: order.id },
    data: {
      inquiryId: amendment.toInquiryId ?? order.inquiryId,
      quotationId: quotation!.id,
      revisionNo: next + 1,
      // O53 (23 Dec): the new revision's document is approved again before it goes out. (The VIP direct update keeps its own flow.)
      ...(opts.direct ? {} : { documentApprovedAt: null, documentApprovedBy: null }),
      ...(versionHeader as Prisma.EpcSalesOrderUncheckedUpdateInput),
      lines: { create: lineData },
    },
  });
  const fresh = await tx.epcSalesOrder.findUniqueOrThrow({ where: { id: order.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  const header = Object.fromEntries(SALES_ORDER_HEADER_FIELDS.map((f) => [f.key, normalisedValue((fresh as unknown as Record<string, unknown>)[f.key], { date: f.date })]));
  const now = new Date();
  const revision = await tx.epcSalesOrderRevision.create({
    data: {
      salesOrderId: order.id,
      salesOrderNumber: order.salesOrderNumber,
      revNo: next,
      quotationId: quotation!.id,
      quotationNumber: quotation!.quotationNumber,
      quotationVersionNo: quotation!.versionNo,
      inquiryId: fresh.inquiryId,
      headerSnapshot: header as Prisma.InputJsonValue,
      approvedBy: actorName(actor),
      approvedByUserId: actor.id,
      approvedAt: now,
      reason,
      previousRevisionId: latest.id,
      amendmentId: amendment.id,
      lines: {
        create: fresh.lines.map((l) => ({
          lineNumber: l.lineNumber,
          quotationLineId: l.quotationLineId,
          materialNumber: l.materialNumber,
          itemCode: l.itemCode,
          itemDescription: l.itemDescription,
          customerCableCode: l.customerCableCode,
          quantity: l.quantity,
          quantityUom: l.quantityUom,
          unitPrice: l.unitPrice,
          discountPercent: l.discountPercent,
          netPrice: l.netPrice,
          lineAmount: l.lineAmount,
          lengthMeters: l.lengthMeters,
          cuttingLengthMeters: l.cuttingLengthMeters,
          numberOfCuts: l.numberOfCuts,
          drumType: l.drumType,
          drumSize: l.drumSize,
          drumQuantity: l.drumQuantity,
          lineSnapshot: JSON.parse(JSON.stringify({ ...l, id: undefined, salesOrderId: undefined, createdAt: undefined })) as Prisma.InputJsonValue,
        })),
      },
    },
  });
  await tx.salesOrderAmendment.update({
    where: { id: amendment.id },
    data: { status: 'APPROVED', decidedBy: actorName(actor), decidedByUserId: actor.id, decidedAt: now, decisionReason: reason, approvedRevisionId: revision.id },
  });
  await appendServerAuditTx(tx, {
    actorId: actor.id,
    actorName: actorName(actor),
    entity: 'EpcSalesOrder',
    entityId: order.salesOrderNumber,
    action: opts.direct ? 'SALES_ORDER_REVISED_DIRECTLY' : 'SALES_ORDER_AMENDMENT_APPROVED',
    newValue: {
      amendmentId: amendment.id,
      salesOrderId: order.id,
      previousRevision: latest.revNo,
      newRevision: next,
      previousRevisionId: latest.id,
      revisionId: revision.id,
      quotation: `${quotation!.quotationNumber} V${quotation!.versionNo}`,
      quotationId: quotation!.id,
      reason,
      approvedBy: actorName(actor),
      approvedAt: now.toISOString(),
    },
    message: opts.direct
      ? `${revisionLabel(order.salesOrderNumber, next)} written directly (VIP) for ${actorName(actor)} from ${quotation!.quotationNumber} V${quotation!.versionNo}`
      : `${revisionLabel(order.salesOrderNumber, next)} approved by ${actorName(actor)} from ${quotation!.quotationNumber} V${quotation!.versionNo}: ${reason}`,
  });
  return {
    amendmentId: amendment.id,
    salesOrderId: order.id,
    salesOrderNumber: order.salesOrderNumber,
    revisionId: revision.id,
    revNo: next,
    label: revisionLabel(order.salesOrderNumber, next),
    notice: { inquiryId: fresh.inquiryId, quotationNumber: quotation!.quotationNumber, quotationVersion: quotation!.versionNo, customerName: order.customerName, customerMasterId: order.customerMasterId },
  };
}

/** "Approve Sales Order Amendment" (action approve_sales_order_amendment). Everything is re-checked inside the transaction. */
export async function approveSalesOrderAmendment(amendmentId: string, body: { reason?: unknown }, actor: RequestActor): Promise<ApprovedAmendment> {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  if (actor.userType === 'customer') throw issue('UNAUTHORIZED', 'Only the quotation\'s Sales owner approves a Sales Order amendment.');
  const prisma = db();
  const reasonRaw = typeof body.reason === 'string' ? body.reason : '';
  const first = await prisma.salesOrderAmendment.findUnique({ where: { id: amendmentId }, select: { id: true, salesOrderId: true } });
  if (!first) throw issue('NOT_FOUND', 'That amendment was not found.');

  const done = await prisma.$transaction((tx) => approveInTx(tx, amendmentId, reasonRaw, actor));

  await notifyPlanningOfRevision(done);
  return { amendmentId: done.amendmentId, salesOrderId: done.salesOrderId, salesOrderNumber: done.salesOrderNumber, revisionId: done.revisionId, revNo: done.revNo, label: done.label };
}

/** Planning (view-only) is told after the commit; a failure never undoes the revision. */
export async function notifyPlanningOfRevision(done: ApprovalDone): Promise<void> {
  try {
    await notifyWorkflowTransition('SALES_ORDER_AMENDED_TO_PLANNING', {
      inquiryId: done.notice.inquiryId,
      customerName: done.notice.customerName,
      customerMasterId: done.notice.customerMasterId,
      quotationNumber: done.notice.quotationNumber,
      quotationVersion: done.notice.quotationVersion,
      salesOrderNumber: done.salesOrderNumber,
      salesOrderId: done.salesOrderId,
      salesOrderRevisionNo: done.revNo,
    });
  } catch (err) {
    console.warn('[sales-order-amendment] planning notice failed (revision kept)', err);
  }
}

/**
 * The VIP rule (owner answer O52, 23 Dec): when the customer accepts a revised VIP offer, the existing Sales Order is updated directly (as
 * it worked before revisions), with no Sales approval step and no second number. The next revision is still written (who, when, from which
 * version), by the same insert-only chain; it does not need a Sales owner. Returns null when the version already is the order's own.
 */
export async function applyRevisedVersionDirectly(
  tx: Tx,
  input: { orderId: string; toQuotationId: string; path: AmendmentPath; actor: { id?: string | null; name?: string | null; email?: string | null } }
): Promise<ApprovalDone | null> {
  const prepared = await prepareSalesOrderAmendment(tx, input);
  if (!prepared) return null;
  return approveInTx(tx, prepared.amendmentId, VIP_DIRECT_REASON, input.actor, { direct: true });
}

export const VIP_DIRECT_REASON = 'The customer accepted the revised VIP offer; the order follows it directly.';

/** Whether a revised version updates its order directly (a VIP inquiry) instead of preparing an amendment for the Sales owner. */
export function revisedVersionUpdatesOrderDirectly(inquiry: { commercialMetadata: unknown }): boolean {
  return getInquiryProcessCode({ commercialMetadata: inquiry.commercialMetadata as never }) === 'VIP_FAST_TRACK';
}

export { loadOrderForRevisions };
