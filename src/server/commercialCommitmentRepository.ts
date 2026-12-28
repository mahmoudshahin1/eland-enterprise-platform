/**
 * Phase 1 quote-to-cash domain services (Spec §10–13, §24–25).
 * No live D365 — integrationStatus stays NOT_SENT; adapters remain NOT_IMPLEMENTED.
 * Commercial approval is separate from Increment 12 pricing approval.
 */

import { quotationLineMoney } from '../domain/quotationLineMoney';
import { quotationFreightTotal } from '../domain/costing/quotationFreight';
import { freightCarryingOrders } from './salesOrderFreightCarrier';
import { loadFreightCoverage } from './freightCoverageLoader';
import { appendAudit } from '../platform/audit/auditLogService';
import { issue } from '../platform/errors/domainError';
import { alarmApprovalMatches, approvalRequiredLineSnapshot, asAlarmCodeArray, hasHardBlockAlarm, isPricingAlarmHardBlock, pricingAlarmLabel } from '../domain/pricingAlarms';
import { getPrisma } from './db';
import { assertNoOtherFamilyOrder, findFamilyLiveOrder } from './salesOrderRevisions/salesOrderFamily';
import { assertCustomerActiveForQuoting } from './customerCompanyStatus';
import { isDemoFallbackAllowed } from './demoMode';
import { assertCanAccessInquiryOwnership } from './rbac';
import type { RequestActor } from './auth';
import { V2_QUOTATION_WORKFLOW_CHANNEL } from '../domain/v2QuotationService';
import { commercialMetadataRecord } from '../domain/inquiryProcessResolver';
import { vipSalesReleaseAcceptsCalculatedPrice } from '../domain/vipCommercialRelease';
import {
  SalesPricingApprovalError,
  assertCanApproveSalesPricing,
  lockQuotationForApproval,
  sameSellingPrice,
  type SalesPricingQuotationFacts,
} from './salesPricingApproval';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import type { Prisma } from '@prisma/client';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { issuedOfferFreight, resolveInquiryCommercialTotals, salesQuotationTotals } from '../domain/inquiryGrandTotal';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { hasSalesTerms, quotationExtrasTotal, quotationTermsResult, readSalesTerms, withoutFreightEntry } from '../domain/salesTerms';
import { isOrdinaryQuotation } from '../domain/customerRequest';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { appendServerAudit } from './serverAudit';
import { assertSalesOfferOwnerOfInquiryDomain, assertSalesOfferOwnerOfInquiryDomainInTx } from './salesOfferOwnerGuard';
import { allocateSalesOrderNumber } from './salesOrderNumbering';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { allocateNextNumber, allocateNextNumberTx } from './numberSequenceService';
import { customerOwnershipKeys } from './customerScopeGuard';

type Actor = { id?: string; name?: string; email?: string; userType?: string };

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('CONFIGURATION_REQUIRED', 'DATABASE_URL is required for commercial commitment services.');
  return prisma;
}

function actorLabel(actor: Actor): string {
  return actor.name || actor.email || actor.id || 'user';
}

function toNum(v: unknown): number {
  if (v == null) return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function isPricingApproved(status: string | null | undefined): boolean {
  return status === 'PRICING_APPROVED';
}

function isV2IssuedQuotation(quotation: {
  workflowChannel?: string | null;
  issuedAt?: Date | null;
}): boolean {
  return quotation.workflowChannel === V2_QUOTATION_WORKFLOW_CHANNEL && quotation.issuedAt != null;
}

function isCommitmentEligibleQuotation(quotation: {
  workflowChannel?: string | null;
  issuedAt?: Date | null;
  commercialApprovalStatus?: string | null;
  fulfillmentType?: string | null;
  commercialPricingStatus?: string | null;
}): { eligible: boolean; isV2Issued: boolean; commercialApproved: boolean } {
  const isV2Issued = isV2IssuedQuotation(quotation);
  const commercialApproved =
    quotation.commercialApprovalStatus === 'APPROVED' && Boolean(quotation.fulfillmentType);
  const pricingReady = isPricingApproved(quotation.commercialPricingStatus);
  const eligible = commercialApproved || (isV2Issued && pricingReady);
  return { eligible, isV2Issued, commercialApproved };
}

function buildLineageSnapshotFromQuotationLine(line: {
  lineageSnapshot?: unknown;
  v2ConfigurationSnapshotId?: string | null;
  v2ConfigurationSnapshotIdString?: string | null;
  v2CuttingLengthPlanId?: string | null;
  v2CuttingLengthPlanIdString?: string | null;
  v2DrumPlanId?: string | null;
  v2DrumPlanIdString?: string | null;
  v2DrumPlanVersionNo?: number | null;
  costingRunId?: string | null;
  costingCalculationId?: string | null;
  configurationId?: string | null;
  workflowChannel?: string | null;
}): object | undefined {
  if (line.lineageSnapshot && typeof line.lineageSnapshot === 'object') {
    return line.lineageSnapshot as object;
  }
  const pins = {
    workflowChannel: line.workflowChannel ?? null,
    v2ConfigurationSnapshotId: line.v2ConfigurationSnapshotId ?? line.v2ConfigurationSnapshotIdString ?? null,
    v2CuttingLengthPlanId: line.v2CuttingLengthPlanId ?? line.v2CuttingLengthPlanIdString ?? null,
    v2DrumPlanId: line.v2DrumPlanId ?? line.v2DrumPlanIdString ?? null,
    v2DrumPlanVersionNo: line.v2DrumPlanVersionNo ?? null,
    costingRunId: line.costingRunId ?? null,
    costingCalculationId: line.costingCalculationId ?? null,
    configurationId: line.configurationId ?? null,
  };
  const hasPin = Object.values(pins).some((v) => v != null && v !== '');
  return hasPin ? pins : undefined;
}

/** Commercially approved revisions are immutable; create a new revision to change commercial/tech content. */
export function assertCommercialQuotationMutable(quotation: {
  commercialApprovalStatus?: string | null;
  quotationNumber?: string;
  versionNo?: number;
}): void {
  if (quotation.commercialApprovalStatus === 'APPROVED') {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Commercially approved quotation ${quotation.quotationNumber || ''} V${quotation.versionNo ?? ''} is immutable. Create a new revision to change content.`
    );
  }
}

function releaseQtyError(opts: {
  committed: number;
  alreadyReleased: number;
  requested: number;
  remaining: number;
  uom: string;
  context: string;
}) {
  return issue(
    'BUSINESS_RULE_REQUIRED',
    `Over-release rejected on ${opts.context}: committed=${opts.committed} ${opts.uom}, alreadyReleased=${opts.alreadyReleased} ${opts.uom}, requested=${opts.requested} ${opts.uom}, remaining=${opts.remaining} ${opts.uom}.`
  );
}

async function writeAudit(entry: {
  actorId?: string;
  actorName?: string;
  entity: string;
  entityId: string;
  action: 'CREATE' | 'UPDATE' | 'APPROVE' | 'REJECT' | 'SUBMIT' | 'CANCEL';
  oldValue?: unknown;
  newValue?: unknown;
  message: string;
}) {
  appendAudit(entry);
  await appendServerAudit({
    actorId: entry.actorId,
    actorName: entry.actorName,
    entity: entry.entity,
    entityId: entry.entityId,
    action: entry.action,
    oldValue: entry.oldValue,
    newValue: entry.newValue,
    message: entry.message,
  });
}

export function mapQuotationLineToSoLine(
  line: {
    id: string;
    lineNumber: number;
    materialNumber: string | null;
    itemDescription: string;
    customerCableCode: string | null;
    quantity: unknown;
    quantityUom: string;
    sellingPrice: unknown;
    pricingSnapshot?: { unitSellingPrice?: unknown; finalSellingPrice?: unknown } | null;
    configurationId: string | null;
    engineeringRevision: string | null;
    bomVersion: string | null;
    technicalSpecificationId: string | null;
    lengthMeters: unknown;
    cuttingLengthMeters: unknown;
    numberOfCuts: number | null;
    drumType: string | null;
    drumSize: string | null;
    drumQuantity: unknown;
    drumLengthMeters: unknown;
    drumWeightKg: unknown;
    costingRunId: string | null;
    costingCalculationId: string | null;
    lineageSnapshot?: unknown;
    v2ConfigurationSnapshotId?: string | null;
    v2ConfigurationSnapshotIdString?: string | null;
    v2CuttingLengthPlanId?: string | null;
    v2CuttingLengthPlanIdString?: string | null;
    v2DrumPlanId?: string | null;
    v2DrumPlanIdString?: string | null;
    v2DrumPlanVersionNo?: number | null;
    workflowChannel?: string | null;
  },
  quantity: number
) {
  const { unitPrice, amount: lineAmount, share } = quotationLineMoney(line, quantity);
  const lineageSnapshot = buildLineageSnapshotFromQuotationLine(line);
  return {
    lineNumber: line.lineNumber,
    quotationLineId: line.id,
    materialNumber: line.materialNumber,
    itemCode: line.materialNumber,
    itemDescription: line.itemDescription,
    customerCableCode: line.customerCableCode,
    quantity,
    quantityUom: line.quantityUom,
    unitPrice,
    netPrice: unitPrice,
    lineAmount,
    configurationId: line.configurationId,
    engineeringRevision: line.engineeringRevision,
    bomVersion: line.bomVersion,
    technicalSpecificationId: line.technicalSpecificationId,
    lengthMeters: line.lengthMeters != null ? toNum(line.lengthMeters) * share : null,
    cuttingLengthMeters: line.cuttingLengthMeters != null ? toNum(line.cuttingLengthMeters) : null,
    numberOfCuts: line.numberOfCuts,
    drumType: line.drumType,
    drumSize: line.drumSize,
    drumQuantity: line.drumQuantity != null && share === 1 ? toNum(line.drumQuantity) : null,
    drumLengthMeters: line.drumLengthMeters != null ? toNum(line.drumLengthMeters) : null,
    drumWeightKg: line.drumWeightKg != null ? toNum(line.drumWeightKg) : null,
    costingRunId: line.costingRunId,
    costingCalculationId: line.costingCalculationId,
    ...(lineageSnapshot ? { lineageSnapshot } : {}),
  };
}

/**
 * The Sales pricing rule (D2) for a commercial approval that accepts the calculated price, as a 403 issue. `tx`: the
 * approval's transaction, so the re-check reads what it locked. Callers skip it for Eland (VIP): no query at all.
 */
async function assertSalesPricingRuleForCommercial(
  inquiryId: string,
  quotation: SalesPricingQuotationFacts,
  actor: RequestActor,
  tx?: Prisma.TransactionClient
) {
  try {
    await assertCanApproveSalesPricing(inquiryId, quotation, actor, tx);
  } catch (err) {
    if (err instanceof SalesPricingApprovalError) throw issue('FORBIDDEN', err.message);
    throw err;
  }
}

/**
 * Commercial approval of a quotation revision with fulfillment choice (Spec §8).
 * Does NOT change commercialPricingStatus — pricing approval remains Increment 12.
 */
export async function approveCommercialQuotation(
  quotationId: string,
  input: {
    fulfillmentType: 'DIRECT_ORDER' | 'SALES_AGREEMENT';
    billTo?: string;
    shipTo?: string;
    requestedDeliveryDate?: string;
    comment?: string;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  if (input.fulfillmentType !== 'DIRECT_ORDER' && input.fulfillmentType !== 'SALES_AGREEMENT') {
    throw issue('VALIDATION_FAILED', 'fulfillmentType must be DIRECT_ORDER or SALES_AGREEMENT.');
  }

  const current = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationId }, { quotationNumber: quotationId, isCurrent: true, supersededByQuotationId: null }],
    },
    orderBy: { versionNo: 'desc' },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!current) throw issue('NOT_FOUND', `Quotation ${quotationId} not found.`);

  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  await assertSalesQuotationPriced(current.id);

  if (current.commercialApprovalStatus === 'APPROVED') {
    throw issue('CONFLICT', `Quotation ${current.quotationNumber} V${current.versionNo} is already commercially approved.`);
  }
  const inquiry = await prisma.commercialInquiry.findUnique({
    where: { id: current.inquiryId },
    select: { id: true, inquiryNumber: true, customerMasterId: true, commercialMetadata: true },
  });
  const acceptCalculatedVipPrice = vipSalesReleaseAcceptsCalculatedPrice({
    commercialPricingStatus: current.commercialPricingStatus,
    inquiryMetadata: inquiry?.commercialMetadata,
  });
  if (!isPricingApproved(current.commercialPricingStatus) && !acceptCalculatedVipPrice) {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Commercial approval requires pricing approval first (current commercialPricingStatus=${current.commercialPricingStatus}).`
    );
  }
  if (!current.isCurrent) {
    throw issue('BUSINESS_RULE_REQUIRED', 'Only the current quotation revision can be commercially approved.');
  }
  // Accepting a calculated price approves the pricing: a Sales quotation keeps the Sales pricing rule. Eland (VIP) is
  // not covered, so it is not asked (decided on the inquiry loaded above, no extra query).
  const salesPricingRule = Boolean(inquiry && salesPricingApprovalApplies(inquiry));
  if (acceptCalculatedVipPrice && salesPricingRule) await assertSalesPricingRuleForCommercial(current.inquiryId, current, actor);

  const approvedAt = new Date();
  const approver = actorLabel(actor);
  // One transaction on the locked quotation row: a Price that lands between the checks above and these writes either
  // waits for the approval or is seen here, so the pricing rule is checked again on what is approved.
  const updated = await prisma.$transaction(async (tx) => {
    const locked = await lockQuotationForApproval(tx, current.id);
    if (!locked) throw issue('NOT_FOUND', `Quotation ${quotationId} not found.`);
    if (locked.commercialApprovalStatus === 'APPROVED') {
      throw issue('CONFLICT', `Quotation ${current.quotationNumber} V${current.versionNo} is already commercially approved.`);
    }
    if (!locked.isCurrent) {
      throw issue('BUSINESS_RULE_REQUIRED', 'Only the current quotation revision can be commercially approved.');
    }
    if (!sameSellingPrice(locked.sellingPrice, current.sellingPrice)) {
      throw issue('CONFLICT', 'The pricing changed while you were approving. Reload and check the new price.');
    }
    const acceptLocked = vipSalesReleaseAcceptsCalculatedPrice({
      commercialPricingStatus: locked.commercialPricingStatus,
      inquiryMetadata: inquiry?.commercialMetadata,
    });
    if (!isPricingApproved(locked.commercialPricingStatus) && !acceptLocked) {
      throw issue(
        'BUSINESS_RULE_REQUIRED',
        `Commercial approval requires pricing approval first (current commercialPricingStatus=${locked.commercialPricingStatus}).`
      );
    }
    if (acceptLocked) {
      if (salesPricingRule) await assertSalesPricingRuleForCommercial(locked.inquiryId, locked, actor, tx);
      await tx.commercialPricingSnapshot.updateMany({
        where: { quotationId: locked.id, pricingStatus: 'PRICING_CALCULATED' },
        data: {
          pricingStatus: 'PRICING_APPROVED',
          approvalRequired: false,
          approvedBy: approver,
          approvedAt,
        },
      });
      await tx.commercialQuotationLine.updateMany({
        where: { quotationId: locked.id, commercialStatus: 'PRICING_CALCULATED' },
        data: { commercialStatus: 'PRICING_APPROVED' },
      });
    }
    return tx.commercialQuotation.update({
      where: { id: locked.id },
      data: {
        commercialApprovalStatus: 'APPROVED',
        ...(acceptLocked
          ? {
              commercialPricingStatus: 'PRICING_APPROVED',
              quotationApprovedBy: approver,
              quotationApprovedAt: approvedAt,
            }
          : {}),
        fulfillmentType: input.fulfillmentType,
        commerciallyApprovedBy: approver,
        commerciallyApprovedAt: approvedAt,
        billTo: input.billTo ?? locked.billTo,
        shipTo: input.shipTo ?? locked.shipTo,
        requestedDeliveryDate: input.requestedDeliveryDate
          ? new Date(input.requestedDeliveryDate)
          : locked.requestedDeliveryDate,
        // Keep QuotationStatus OPEN/ACCEPTED semantics intact for Increment 11 — do not overload ACCEPTED.
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
  }, { timeout: 20_000 });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'CommercialQuotation',
    entityId: `${current.quotationNumber}-V${current.versionNo}`,
    action: 'APPROVE',
    oldValue: { commercialApprovalStatus: current.commercialApprovalStatus },
    newValue: {
      commercialApprovalStatus: 'APPROVED',
      fulfillmentType: input.fulfillmentType,
      comment: input.comment,
    },
    message: `Commercially approved ${current.quotationNumber} V${current.versionNo} as ${input.fulfillmentType}`,
  });

  if (inquiry && isV2InquiryMetadata(inquiry.commercialMetadata)) {
    const metadata = commercialMetadataRecord(inquiry.commercialMetadata);
    await prisma.commercialInquiry.update({
      where: { id: inquiry.id },
      data: {
        commercialMetadata: {
          ...metadata,
          commercialApprovalStatus: 'APPROVED',
          requestedFulfillmentType: input.fulfillmentType,
          productionStatus: 'RELEASED_TO_PRODUCTION',
          releasedToProductionAt: approvedAt.toISOString(),
        },
      },
    });
  }

  const fulfillmentLabel = input.fulfillmentType === 'DIRECT_ORDER' ? 'Direct Sales Order' : 'Sales Agreement';
  await notifyFulfillmentEvent({
    eventCode: 'QUOTATION_COMMERCIALLY_APPROVED',
    title: 'Contract approved and released to the Production Floor',
    message: `Sales approved quotation ${current.quotationNumber} V${current.versionNo} (${fulfillmentLabel}). Your order has been released to the Production Floor.`,
    inquiryId: current.inquiryId,
    inquiryNumber: inquiry?.inquiryNumber,
    customerMasterId: inquiry?.customerMasterId,
    notifyCustomer: true,
  });

  return updated;
}

async function notifyFulfillmentEvent(input: {
  eventCode: string;
  title: string;
  message: string;
  inquiryId?: string;
  inquiryNumber?: string;
  customerMasterId?: string | null;
  notifyCustomer?: boolean;
  record?: { entityType: 'EpcSalesOrder'; entityId: string };
}) {
  try {
    const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
    await notifyStandardWorkflowEvent({
      record: input.record,
      eventCode: input.eventCode,
      title: input.title,
      message: input.message,
      inquiryId: input.inquiryId,
      inquiryNumber: input.inquiryNumber,
      customerMasterId: input.customerMasterId,
      notifyCustomer: input.notifyCustomer,
      notifyRole: input.notifyCustomer ? undefined : 'SALES_MANAGER',
    });
  } catch {
    /* notifications never roll back commercial fulfillment */
  }
}

/** Create commercial commitment from a commercially approved quotation revision (Spec §11). */
export async function createCommitmentFromQuotation(
  quotationId: string,
  actor: RequestActor,
  options?: { fulfillmentType?: 'DIRECT_ORDER' | 'SALES_AGREEMENT' }
) {
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationId }, { quotationNumber: quotationId, isCurrent: true, supersededByQuotationId: null }],
    },
    orderBy: { versionNo: 'desc' },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
  });
  if (!quotation) throw issue('NOT_FOUND', `Quotation ${quotationId} not found.`);

  assertCanAccessInquiryOwnership(actor, quotation.customerId, quotation.customerMasterId);

  const { eligible, isV2Issued, commercialApproved } = isCommitmentEligibleQuotation(quotation);

  if (!eligible) {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      isV2Issued
        ? 'Commitment requires an issued V2 quotation with approved pricing.'
        : 'Commitment requires a commercially approved quotation with fulfillmentType, or an issued V2 quotation with approved pricing.'
    );
  }

  const fulfillmentType =
    quotation.fulfillmentType || options?.fulfillmentType || (isV2Issued ? 'DIRECT_ORDER' : undefined);
  if (!fulfillmentType) {
    throw issue('BUSINESS_RULE_REQUIRED', 'fulfillmentType is required.');
  }

  const existing = await prisma.commercialCommitment.findFirst({
    where: { quotationId: quotation.id, status: { in: ['ACTIVE', 'DRAFT', 'COMPLETED'] } },
  });
  if (existing) {
    throw issue('CONFLICT', `Commitment ${existing.commitmentNumber} already exists for this quotation revision.`);
  }

  const totalQty = quotation.lines.reduce((sum, l) => sum + toNum(l.quantity), 0);
  const cablesAmount = quotation.lines.reduce((sum, l) => {
    return sum + (quotationLineMoney(l).amount ?? 0);
  }, 0);
  // The offer's total: with the quotation's transport, insurance and VAT.
  const terms = await prisma.commercialInquiry.findUnique({ where: { id: quotation.inquiryId ?? '' }, select: { commercialMetadata: true } });
  const totalAmount = cablesAmount ? cablesAmount + (quotationExtrasTotal(cablesAmount, terms?.commercialMetadata, quotation.currency) ?? 0) : 0;
  const uom = quotation.lines[0]?.quantityUom || 'KM';
  const commitmentNumber = (await allocateNextNumber('COMMERCIAL_COMMITMENT', actor)).value;

  const commitment = await prisma.commercialCommitment.create({
    data: {
      commitmentNumber,
      quotationId: quotation.id,
      quotationNumber: quotation.quotationNumber,
      quotationVersionNo: quotation.versionNo,
      inquiryId: quotation.inquiryId,
      workflowChannel: quotation.workflowChannel,
      customerId: quotation.customerId,
      customerMasterId: quotation.customerMasterId,
      customerName: quotation.customerName,
      fulfillmentType,
      currency: quotation.currency,
      totalCommittedQuantity: totalQty,
      totalCommittedAmount: totalAmount || null,
      quantityUom: uom,
      orderedQuantity: 0,
      remainingQuantity: totalQty,
      expirationDate: quotation.validUntil,
      status: 'ACTIVE',
      createdBy: actorLabel(actor),
      approvedAt: quotation.commerciallyApprovedAt ?? quotation.issuedAt ?? new Date(),
    },
  });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'CommercialCommitment',
    entityId: commitment.commitmentNumber,
    action: 'CREATE',
    newValue: {
      commitmentNumber,
      quotationNumber: quotation.quotationNumber,
      versionNo: quotation.versionNo,
      inquiryId: quotation.inquiryId,
      workflowChannel: quotation.workflowChannel,
      fulfillmentType,
      totalCommittedQuantity: totalQty,
      v2Issued: isV2Issued,
      commercialApproved,
    },
    message: `Created commitment ${commitmentNumber} from ${quotation.quotationNumber} V${quotation.versionNo}`,
  });

  return commitment;
}

export async function getCommitmentById(idOrNumber: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const commitment = await prisma.commercialCommitment.findFirst({
    where: { OR: [{ id: idOrNumber }, { commitmentNumber: idOrNumber }] },
    include: {
      quotation: { include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } } },
      salesOrders: { include: { lines: { orderBy: { lineNumber: 'asc' } } }, orderBy: { createdAt: 'desc' } },
      salesAgreements: { include: { lines: { orderBy: { lineNumber: 'asc' } }, releases: true }, orderBy: { createdAt: 'desc' } },
    },
  });
  if (!commitment) throw issue('NOT_FOUND', `Commitment ${idOrNumber} not found.`);
  assertCanAccessInquiryOwnership(actor, commitment.customerId, commitment.customerMasterId);
  return commitment;
}

export async function listCommitments(
  actor: RequestActor,
  filter?: { customerIds?: string[]; customerMasterIds?: string[]; status?: string; inquiryId?: string }
) {
  const prisma = requirePrisma();
  const where: Record<string, unknown> = {};
  if (filter?.status) where.status = filter.status;
  if (filter?.inquiryId) {
    where.quotation = { inquiryId: filter.inquiryId };
  }
  // P4: a customer actor or customer filter with no key is denied (403); it never lists every commitment.
  const owned = customerOwnershipKeys(filter, { customerActor: actor.userType === 'customer' });
  if (owned) {
    const or: object[] = [];
    if (owned.customerIds.length) or.push({ customerId: { in: owned.customerIds } });
    if (owned.customerMasterIds.length) or.push({ customerMasterId: { in: owned.customerMasterIds } });
    where.OR = or;
  }
  return prisma.commercialCommitment.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { salesOrders: true, salesAgreements: true, quotation: { select: { inquiryId: true } } },
  });
}

/**
 * Create EPC Sales Order from DIRECT_ORDER commitment (Spec §12–13).
 * Copies frozen quotation snapshot; never re-runs costing.
 * Optional line quantities support multiple partial SOs per commitment.
 */
export async function createSalesOrderFromCommitment(
  commitmentId: string,
  input: {
    lines?: Array<{ quotationLineId: string; quantity: number }>;
    shipTo?: string;
    billTo?: string;
    requestedDeliveryDate?: string;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const commitment = await prisma.commercialCommitment.findFirst({
    where: { OR: [{ id: commitmentId }, { commitmentNumber: commitmentId }] },
    include: { quotation: { include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } } } },
  });
  if (!commitment) throw issue('NOT_FOUND', `Commitment ${commitmentId} not found.`);
  assertCanAccessInquiryOwnership(actor, commitment.customerId, commitment.customerMasterId);
  await assertSalesQuotationPriced(commitment.quotation.id);
  // B3: a Sales quotation's Sales Order is created by its Sales owner (or a Sales manager / administrator) only.
  await assertSalesOfferOwnerOfInquiryDomain(commitment.quotation.inquiryId, actor, 'CREATE_SALES_ORDER');
  // R13-10B: a later version never opens a second Sales Order for the inquiry family.
  await assertNoOtherFamilyOrder(prisma, { inquiryId: commitment.quotation.inquiryId, quotationId: commitment.quotation.id });

  if (commitment.status !== 'ACTIVE' && commitment.status !== 'COMPLETED') {
    throw issue('BUSINESS_RULE_REQUIRED', `Commitment ${commitment.commitmentNumber} is not ACTIVE.`);
  }
  if (commitment.fulfillmentType !== 'DIRECT_ORDER') {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Direct sales orders require fulfillmentType DIRECT_ORDER (got ${commitment.fulfillmentType}). Use agreement release instead.`
    );
  }

  const remaining = toNum(commitment.remainingQuantity);
  const committed = toNum(commitment.totalCommittedQuantity);
  const alreadyOrdered = toNum(commitment.orderedQuantity);

  // Idempotency: already fulfilled and caller asks for default/full plan → return existing SO.
  if (remaining <= 1e-9 && (!input.lines || input.lines.length === 0)) {
    const existing = await prisma.epcSalesOrder.findFirst({
      where: { commitmentId: commitment.id, agreementReleaseId: null },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { createdAt: 'asc' },
    });
    if (existing) return existing;
  }

  if (commitment.status !== 'ACTIVE') {
    throw issue('BUSINESS_RULE_REQUIRED', `Commitment ${commitment.commitmentNumber} is not ACTIVE.`);
  }

  const qLines = commitment.quotation.lines;
  const linePlan: Array<{ quotationLineId: string; quantity: number }> = input.lines?.length
    ? input.lines
    : qLines.map((l) => ({ quotationLineId: l.id, quantity: toNum(l.quantity) }));

  let orderQty = 0;
  const soLineCreates = [];
  for (const plan of linePlan) {
    if (!(plan.quantity > 0)) {
      throw issue('VALIDATION_FAILED', 'Sales order line quantity must be greater than zero.');
    }
    const qLine = qLines.find((l) => l.id === plan.quotationLineId);
    if (!qLine) throw issue('NOT_FOUND', `Quotation line ${plan.quotationLineId} not found on commitment quotation.`);
    orderQty += plan.quantity;
    soLineCreates.push(mapQuotationLineToSoLine(qLine, plan.quantity));
  }

  if (orderQty > remaining + 1e-9) {
    // Duplicate partial with identical line quantities → return matching SO if present.
    if (input.lines?.length) {
      const candidates = await prisma.epcSalesOrder.findMany({
        where: { commitmentId: commitment.id, agreementReleaseId: null },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
        orderBy: { createdAt: 'desc' },
      });
      const match = candidates.find((so) => {
        if (so.lines.length !== input.lines!.length) return false;
        return input.lines!.every((plan) =>
          so.lines.some(
            (l) => l.quotationLineId === plan.quotationLineId && Math.abs(toNum(l.quantity) - plan.quantity) < 1e-9
          )
        );
      });
      if (match) return match;
    }
    throw releaseQtyError({
      committed,
      alreadyReleased: alreadyOrdered,
      requested: orderQty,
      remaining,
      uom: commitment.quantityUom,
      context: `commitment ${commitment.commitmentNumber}`,
    });
  }

  const salesOrderNumber = await allocateSalesOrderNumber(actor);
  const result = await prisma.$transaction(async (tx) => {
    // B3: the Sales owner again, through this transaction (a Change owner that landed after the first check wins).
    await assertSalesOfferOwnerOfInquiryDomainInTx(tx, commitment.quotation.inquiryId, actor, 'CREATE_SALES_ORDER');
    const so = await tx.epcSalesOrder.create({
      data: {
        salesOrderNumber,
        commitmentId: commitment.id,
        quotationId: commitment.quotationId,
        inquiryId: commitment.quotation.inquiryId,
        orderOrigin: 'QUOTATION',
        orderFulfillmentMode: 'MTO',
        customerId: commitment.customerId,
        customerMasterId: commitment.customerMasterId,
        customerName: commitment.customerName,
        currency: commitment.currency,
        paymentTerms: commitment.quotation.paymentTerms,
        deliveryTerms: commitment.quotation.deliveryTerms,
        incoterms: commitment.quotation.incoterms,
        billTo: input.billTo ?? commitment.quotation.billTo,
        shipTo: input.shipTo ?? commitment.quotation.shipTo,
        requestedDeliveryDate: input.requestedDeliveryDate
          ? new Date(input.requestedDeliveryDate)
          : commitment.quotation.requestedDeliveryDate,
        status: 'CONFIRMED',
        integrationStatus: 'NOT_SENT',
        createdBy: actorLabel(actor),
        lines: { create: soLineCreates },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });

    const newOrdered = toNum(commitment.orderedQuantity) + orderQty;
    const newRemaining = toNum(commitment.totalCommittedQuantity) - newOrdered;
    await tx.commercialCommitment.update({
      where: { id: commitment.id },
      data: {
        orderedQuantity: newOrdered,
        remainingQuantity: newRemaining,
        status: newRemaining <= 1e-9 ? 'COMPLETED' : 'ACTIVE',
      },
    });

    return so;
  });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'EpcSalesOrder',
    entityId: salesOrderNumber,
    action: 'CREATE',
    newValue: { salesOrderNumber, commitmentNumber: commitment.commitmentNumber, orderQty },
    message: `Created EPC sales order ${salesOrderNumber} from commitment ${commitment.commitmentNumber}`,
  });

  return result;
}

export async function getSalesOrderById(idOrNumber: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const so = await prisma.epcSalesOrder.findFirst({
    where: { OR: [{ id: idOrNumber }, { salesOrderNumber: idOrNumber }] },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      commitment: true,
      quotation: true,
      agreementRelease: { include: { agreement: true } },
    },
  });
  if (!so) throw issue('NOT_FOUND', `Sales order ${idOrNumber} not found.`);
  assertCanAccessInquiryOwnership(actor, so.customerId, so.customerMasterId);
  return attachSalesOrderTraceRefs(prisma, so);
}

type TraceRefPrisma = {
  commercialInquiry: {
    findUnique(args: unknown): Promise<{ id: string; inquiryNumber: string; versionNo: number | null; commercialMetadata: unknown } | null>;
  };
  costingRun: { findMany(args: unknown): Promise<Array<{ id: string; costingRunNumber: string }>> };
  costingCalculation: { findMany(args: unknown): Promise<Array<{ id: string; calculationNumber: string }>> };
};

/**
 * Traceability read model: the sales order stores only ids for its inquiry and costing snapshot,
 * so resolve the readable references here (the inquiry's display number and version, the costing
 * run / calculation numbers). A lookup failure keeps the order readable without them.
 */
export async function attachSalesOrderTraceRefs<
  T extends {
    inquiryId?: string | null;
    id?: string;
    currency?: string | null;
    quotation?: { inquiryId?: string | null } | null;
    lines?: Array<{ costingRunId?: string | null; costingCalculationId?: string | null }>;
  },
>(
  prisma: unknown,
  so: T
): Promise<
  T & {
    /** The freight Costing entered for the whole quotation (null when none was): the order's document shows it beside its lines. */
    freightTotal: number | null;
    vat: { ratePercent: number; amount: number } | null;
    inquiry: { id: string; inquiryNumber: string; versionNo: number } | null;
    lines: Array<NonNullable<T['lines']>[number] & { costingRunNumber: string | null; costingCalculationNumber: string | null }>;
  }
> {
  const db = prisma as TraceRefPrisma;
  const lines = so.lines || [];
  const inquiryId = so.inquiryId || so.quotation?.inquiryId || null;
  const runIds = [...new Set(lines.map((l) => l.costingRunId).filter((v): v is string => Boolean(v)))];
  const calcIds = [...new Set(lines.map((l) => l.costingCalculationId).filter((v): v is string => Boolean(v)))];
  const [inquiryRow, runs, calcs] = await Promise.all([
    inquiryId
      ? db.commercialInquiry
          .findUnique({ where: { id: inquiryId }, select: { id: true, inquiryNumber: true, versionNo: true, commercialMetadata: true } })
          .catch(() => null)
      : Promise.resolve(null),
    runIds.length
      ? db.costingRun.findMany({ where: { id: { in: runIds } }, select: { id: true, costingRunNumber: true } }).catch((): Array<{ id: string; costingRunNumber: string }> => [])
      : Promise.resolve([]),
    calcIds.length
      ? db.costingCalculation.findMany({ where: { id: { in: calcIds } }, select: { id: true, calculationNumber: true } }).catch((): Array<{ id: string; calculationNumber: string }> => [])
      : Promise.resolve([]),
  ]);
  const runNumbers = new Map(runs.map((r) => [r.id, r.costingRunNumber]));
  const calcNumbers = new Map(calcs.map((c) => [c.id, c.calculationNumber]));
  // The document's totals are those of the order list: what is charged beside the lines, and the VAT of its own.
  // A client that reads only the references (no offers to read) has no totals to add.
  type Shown = { productsTotal: number | null; grandTotal: number | null; vat: { ratePercent: number; amount: number } | null };
  const [shown] = (prisma as { financialOfferSnapshot?: unknown }).financialOfferSnapshot
    ? ((await decorateSalesOrdersForDisplay(
        [{ customerReference: null, requestedDeliveryDate: null, ...so, inquiryId, quotationId: (so as { quotationId?: string | null }).quotationId ?? null, lines: lines as Array<{ lineAmount: unknown }> }],
        prisma as ReturnType<typeof requirePrisma>
      )) as unknown as Shown[])
    : [{ productsTotal: null, grandTotal: null, vat: null } as Shown];
  const beside = shown.grandTotal != null && shown.productsTotal != null ? Math.round((shown.grandTotal - shown.productsTotal - (shown.vat?.amount ?? 0)) * 100) / 100 : 0;
  return {
    ...so,
    freightTotal: beside > 0 ? beside : null,
    vat: shown.vat,
    inquiry: inquiryRow
      ? { id: inquiryRow.id, inquiryNumber: displayInquiryNumber(inquiryRow), versionNo: inquiryRow.versionNo || 1 }
      : null,
    lines: lines.map((line) => ({
      ...line,
      costingRunNumber: line.costingRunId ? runNumbers.get(line.costingRunId) ?? null : null,
      costingCalculationNumber: line.costingCalculationId ? calcNumbers.get(line.costingCalculationId) ?? null : null,
    })),
  };
}

export async function listSalesOrders(
  actor: RequestActor,
  filter?: { customerIds?: string[]; customerMasterIds?: string[]; commitmentId?: string }
) {
  const prisma = getPrisma();
  if (!prisma) {
    if (!isDemoFallbackAllowed()) {
      throw new Error('PostgreSQL is not configured or not reachable.');
    }
    return [];
  }
  const where: Record<string, unknown> = {};
  if (filter?.commitmentId) {
    where.AND = [
      {
        OR: [{ commitmentId: filter.commitmentId }, { commitment: { commitmentNumber: filter.commitmentId } }],
      },
    ];
  }
  // P4: a customer actor or customer filter with no key is denied (403); it never lists every order.
  const owned = customerOwnershipKeys(filter, { customerActor: actor.userType === 'customer' });
  if (owned) {
    const or: object[] = [];
    if (owned.customerIds.length) or.push({ customerId: { in: owned.customerIds } });
    if (owned.customerMasterIds.length) or.push({ customerMasterId: { in: owned.customerMasterIds } });
    where.AND = [...((where.AND as object[]) || []), { OR: or }];
  }
  const orders = await prisma.epcSalesOrder.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  return decorateSalesOrdersForDisplay(orders);
}

/**
 * Project, sales rep, delivery date and Grand Total are not columns on EpcSalesOrder.
 * They are derived from the linked inquiry (and its quotation) for the list response only.
 */
export function resolveOrderCustomerPoReference(
  orderCustomerReference: string | null | undefined,
  inquiryMetadata: Record<string, unknown>
): string | null {
  const explicitOrderRef = typeof orderCustomerReference === 'string' ? orderCustomerReference.trim() : '';
  if (explicitOrderRef) return explicitOrderRef;
  const poTender = typeof inquiryMetadata.customerPoTenderNo === 'string' ? inquiryMetadata.customerPoTenderNo.trim() : '';
  return poTender || null;
}

/**
 * The one total of a sales order: what My Orders, the order's document and Order release all show and check, with the
 * transport, insurance and VAT of its quotation (the offer's total), never the cables alone. By order id.
 */
export async function salesOrderTotals<T extends Parameters<typeof decorateSalesOrdersForDisplay>[0][number] & { id: string }>(orders: T[]): Promise<Map<string, number | null>> {
  const decorated = (await decorateSalesOrdersForDisplay(orders)) as unknown as Array<{ id: string; grandTotal: number | null }>;
  return new Map(decorated.map((o) => [o.id, o.grandTotal]));
}

async function decorateSalesOrdersForDisplay<
  T extends {
    inquiryId: string | null;
    quotationId: string | null;
    customerReference: string | null;
    requestedDeliveryDate: Date | null;
    lines: Array<{ lineAmount: unknown }>;
  },
>(orders: T[], client?: ReturnType<typeof requirePrisma>) {
  if (orders.length === 0) return orders;
  const prisma = client ?? requirePrisma();
  const quotationIds = [...new Set(orders.map((order) => order.quotationId).filter((id): id is string => Boolean(id)))];
  const quotations = quotationIds.length
    ? await prisma.commercialQuotation.findMany({
        where: { id: { in: quotationIds } },
        select: { id: true, inquiryId: true, quotationNumber: true, versionNo: true, commercialOfferSnapshot: true },
      })
    : [];
  const inquiryIdByQuotation = new Map(quotations.map((row) => [row.id, row.inquiryId]));
  const quotationById = new Map(quotations.map((row) => [row.id, row]));
  const inquiryIds = [
    ...new Set(
      orders
        .map((order) => order.inquiryId || (order.quotationId ? inquiryIdByQuotation.get(order.quotationId) : null))
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const inquiries = inquiryIds.length
    ? await prisma.commercialInquiry.findMany({
        where: { id: { in: inquiryIds } },
        select: {
          id: true,
          inquiryNumber: true,
          projectName: true,
          salesAgent: true,
          quotationOwner: true,
          requestedDeliveryDate: true,
          customerReference: true,
          commercialMetadata: true,
          incoterms: true,
        },
      })
    : [];
  const inquiryById = new Map(inquiries.map((row) => [row.id, row]));
  const carriers = await freightCarryingOrders(prisma, inquiries.filter((row) => quotationFreightTotal(row.commercialMetadata)).map((row) => row.id));
  // Freight already inside the cable prices (costed with the container study) is not estimated: from the current
  // offer, else from the order's quotation prices (the costing each price recorded).
  const offers = inquiryIds.length
    ? await prisma.financialOfferSnapshot.findMany({
        where: { inquiryId: { in: inquiryIds }, isCurrent: true },
        select: {
          inquiryId: true,
          shipmentTotal: true,
          warningsJson: true,
          shipmentLines: {
            select: { shipmentGroupId: true, shipmentCostSnapshotId: true, groupTotal: true, typeLines: { select: { containerQuantity: true } } },
          },
        },
      })
    : [];
  const offerByInquiry = new Map(offers.map((offer) => [offer.inquiryId, offer]));
  const quotationIdByInquiry = new Map<string, string>();
  for (const order of orders) {
    const id = order.inquiryId || (order.quotationId ? inquiryIdByQuotation.get(order.quotationId) : null);
    if (id && order.quotationId && !quotationIdByInquiry.has(id)) quotationIdByInquiry.set(id, order.quotationId);
  }
  const noOfferQuotationIds = inquiryIds.filter((id) => !offerByInquiry.has(id)).map((id) => quotationIdByInquiry.get(id)).filter((id): id is string => Boolean(id));
  const [pricedQuotationLines, inquiryLines] = noOfferQuotationIds.length
    ? await Promise.all([
        prisma.commercialQuotationLine.findMany({
          where: { quotationId: { in: noOfferQuotationIds } },
          select: { quotationId: true, inquiryLineId: true, pricingSnapshot: { select: { v2CostingCalculationId: true } } },
        }),
        prisma.commercialInquiryLine.findMany({ where: { inquiryId: { in: inquiryIds } }, select: { id: true, inquiryId: true } }),
      ])
    : [[], []];
  const freightCoverageByInquiry = await loadFreightCoverage(
    prisma,
    inquiryIds.map((id) => ({
      id,
      lineIds: inquiryLines.filter((line) => line.inquiryId === id).map((line) => line.id),
      pricedLines: pricedQuotationLines
        .filter((line) => line.quotationId === quotationIdByInquiry.get(id) && line.inquiryLineId)
        .map((line) => ({ inquiryLineId: line.inquiryLineId as string, pricedCalculationId: line.pricingSnapshot?.v2CostingCalculationId ?? null })),
      offer: offerByInquiry.get(id) ?? null,
    }))
  );
  return orders.map((order) => {
    const inquiryId = order.inquiryId || (order.quotationId ? inquiryIdByQuotation.get(order.quotationId) || null : null);
    const inquiry = inquiryId ? inquiryById.get(inquiryId) : undefined;
    const meta = commercialMetadataRecord(inquiry?.commercialMetadata);
    const products = order.lines.reduce((sum, line) => sum + toNum(line.lineAmount), 0);
    const destination = typeof meta.deliveryDestination === 'string' ? meta.deliveryDestination : null;
    const containerType = typeof meta.preferredContainerType === 'string' ? meta.preferredContainerType : null;
    // The container sea freight estimate belongs to the VIP offer only: any other order totals what it charges.
    const estimated =
      products > 0 && inquiry && canCalculateInquiry(inquiry)
        ? resolveInquiryCommercialTotals({
            productsTotal: products,
            containerType,
            destination,
            containerCount: Number(meta.preferredContainerCount) || 1,
            freightCoverage: inquiryId ? freightCoverageByInquiry.get(inquiryId) ?? null : null,
            incoterm: typeof meta.incoterms === 'string' && meta.incoterms ? meta.incoterms : inquiry.incoterms,
            // Once an offer is issued, the order charges its freight, never a new estimate.
            issuedFreight: issuedOfferFreight(order.quotationId ? quotationById.get(order.quotationId)?.commercialOfferSnapshot : null),
          })
        : { productsTotal: products, freightTotal: 0, grandTotal: products, freightIncludedInPrices: false };
    const quotation = order.quotationId ? quotationById.get(order.quotationId) : undefined;
    // An ordinary quotation: its offer's prices and the freight Costing entered, never the estimated container freight.
    const charged = carriers.has((order as { id?: string }).id ?? '') ? inquiry?.commercialMetadata : withoutFreightEntry(inquiry?.commercialMetadata);
    const currency = (order as { currency?: string | null }).currency;
    const totals = isOrdinaryQuotation(inquiry) ? salesQuotationTotals(estimated, charged, currency) : estimated;
    const vat = isOrdinaryQuotation(inquiry) && products > 0 && hasSalesTerms(readSalesTerms(charged)) ? quotationTermsResult([products], charged, currency).vat : null;
    return {
      ...order,
      inquiryId: order.inquiryId || inquiryId,
      /** Commercial offer the order was placed from; the PDF is served per inquiry (current offer). */
      commercialOffer:
        quotation && inquiryId
          ? { inquiryId, quotationNumber: quotation.quotationNumber, versionNo: quotation.versionNo }
          : null,
      projectName: inquiry?.projectName || '',
      inquiryNumber: inquiry?.inquiryNumber || null,
      salesAgent: inquiry?.salesAgent || inquiry?.quotationOwner || '',
      productsTotal: totals.productsTotal,
      freightTotal: totals.freightTotal,
      grandTotal: totals.grandTotal,
      /** The VAT inside the grand total; null when none was worked out. */
      vat: vat ? { ratePercent: vat.ratePercent, amount: vat.amount } : null,
      customerReference: resolveOrderCustomerPoReference(order.customerReference, meta),
      requestedDeliveryDate: order.requestedDeliveryDate || inquiry?.requestedDeliveryDate || null,
    };
  });
}

/**
 * Owner limit (24 December): on a quotation Sales made, no order, agreement or release while a cable has no price or no cost, and,
 * as at Issue, none while an alarm waits for a Sales manager's approval. An issued offer passed this at Issue.
 */
async function assertSalesQuotationPriced(quotationId: string): Promise<void> {
  const q = await requirePrisma().commercialQuotation.findUnique({
    where: { id: quotationId },
    select: { issuedAt: true, workflowChannel: true, pricingAlarmApprovedCodes: true, inquiry: { select: { id: true, commercialMetadata: true } }, lines: { select: { id: true, lineNumber: true, alarmCodes: true }, orderBy: { lineNumber: 'asc' } } },
  });
  if (!q || q.issuedAt || !q.inquiry || !salesPricingApprovalApplies(q.inquiry)) return;
  const blocked = q.lines.filter((l) => hasHardBlockAlarm(asAlarmCodeArray(l.alarmCodes)));
  if (blocked.length) {
    throw issue('BUSINESS_RULE_REQUIRED', `Fix line ${blocked.map((l) => l.lineNumber).join(', ')} first: ${blocked.flatMap((l) => asAlarmCodeArray(l.alarmCodes).filter(isPricingAlarmHardBlock)).filter((c, i, all) => all.indexOf(c) === i).map(pricingAlarmLabel).join(' ')}`);
  }
  const waiting = approvalRequiredLineSnapshot(q.lines);
  if (q.workflowChannel === V2_QUOTATION_WORKFLOW_CHANNEL && waiting.length && !alarmApprovalMatches(q.pricingAlarmApprovedCodes, waiting)) {
    throw issue('BUSINESS_RULE_REQUIRED', "The pricing has alarms that need a Sales manager's approval with a reason first.");
  }
}

/** Create sales agreement from SALES_AGREEMENT commitment (Spec §8.2 / §9). */
export async function createSalesAgreementFromCommitment(
  commitmentId: string,
  input: { validFrom?: string; validTo?: string },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const commitment = await prisma.commercialCommitment.findFirst({
    where: { OR: [{ id: commitmentId }, { commitmentNumber: commitmentId }] },
    include: { quotation: { include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } } }, salesAgreements: true },
  });
  if (!commitment) throw issue('NOT_FOUND', `Commitment ${commitmentId} not found.`);
  assertCanAccessInquiryOwnership(actor, commitment.customerId, commitment.customerMasterId);
  await assertSalesQuotationPriced(commitment.quotation.id);

  if (commitment.status !== 'ACTIVE') {
    throw issue('BUSINESS_RULE_REQUIRED', `Commitment ${commitment.commitmentNumber} is not ACTIVE.`);
  }
  if (commitment.fulfillmentType !== 'SALES_AGREEMENT') {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Sales agreement requires fulfillmentType SALES_AGREEMENT (got ${commitment.fulfillmentType}).`
    );
  }
  if (commitment.salesAgreements.some((a) => a.status === 'ACTIVE' || a.status === 'DRAFT')) {
    throw issue('CONFLICT', `An active sales agreement already exists for commitment ${commitment.commitmentNumber}.`);
  }

  const totalQty = toNum(commitment.totalCommittedQuantity);
  const agreementNumber = (await allocateNextNumber('SALES_AGREEMENT', actor)).value;
  const agreement = await prisma.salesAgreement.create({
    data: {
      agreementNumber,
      commitmentId: commitment.id,
      quotationId: commitment.quotationId,
      customerId: commitment.customerId,
      customerMasterId: commitment.customerMasterId,
      customerName: commitment.customerName,
      currency: commitment.currency,
      validFrom: input.validFrom ? new Date(input.validFrom) : new Date(),
      validTo: input.validTo ? new Date(input.validTo) : commitment.expirationDate,
      status: 'ACTIVE',
      totalCommittedQuantity: totalQty,
      totalReleasedQuantity: 0,
      remainingQuantity: totalQty,
      quantityUom: commitment.quantityUom,
      integrationStatus: 'NOT_SENT',
      createdBy: actorLabel(actor),
      lines: {
        create: commitment.quotation.lines.map((l) => {
          const qty = toNum(l.quantity);
          const lineageSnapshot = buildLineageSnapshotFromQuotationLine(l);
          return {
            lineNumber: l.lineNumber,
            quotationLineId: l.id,
            materialNumber: l.materialNumber,
            itemDescription: l.itemDescription,
            customerCableCode: l.customerCableCode,
            committedQuantity: qty,
            releasedQuantity: 0,
            remainingQuantity: qty,
            quantityUom: l.quantityUom,
            unitPrice: quotationLineMoney(l).unitPrice,
            configurationId: l.configurationId,
            engineeringRevision: l.engineeringRevision,
            bomVersion: l.bomVersion,
            technicalSpecificationId: l.technicalSpecificationId,
            lengthMeters: l.lengthMeters != null ? toNum(l.lengthMeters) : null,
            cuttingLengthMeters: l.cuttingLengthMeters != null ? toNum(l.cuttingLengthMeters) : null,
            numberOfCuts: l.numberOfCuts,
            drumType: l.drumType,
            costingRunId: l.costingRunId,
            costingCalculationId: l.costingCalculationId,
            ...(lineageSnapshot ? { lineageSnapshot } : {}),
          };
        }),
      },
    },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'SalesAgreement',
    entityId: agreementNumber,
    action: 'CREATE',
    newValue: { agreementNumber, commitmentNumber: commitment.commitmentNumber, totalQty },
    message: `Created sales agreement ${agreementNumber} from commitment ${commitment.commitmentNumber}`,
  });

  return agreement;
}

export async function getSalesAgreementById(idOrNumber: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const agreement = await prisma.salesAgreement.findFirst({
    where: { OR: [{ id: idOrNumber }, { agreementNumber: idOrNumber }] },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      releases: {
        orderBy: { createdAt: 'desc' },
        include: { lines: { orderBy: { lineNumber: 'asc' } }, salesOrder: true },
      },
      commitment: true,
      quotation: true,
    },
  });
  if (!agreement) throw issue('NOT_FOUND', `Sales agreement ${idOrNumber} not found.`);
  assertCanAccessInquiryOwnership(actor, agreement.customerId, agreement.customerMasterId);
  return agreement;
}

export async function listSalesAgreements(
  actor: RequestActor,
  filter?: { customerIds?: string[]; customerMasterIds?: string[]; commitmentId?: string }
) {
  const prisma = requirePrisma();
  const where: Record<string, unknown> = {};
  if (filter?.commitmentId) {
    where.OR = [{ commitmentId: filter.commitmentId }, { commitment: { commitmentNumber: filter.commitmentId } }];
  }
  // P4: a customer actor or customer filter with no key is denied (403); it never lists every agreement.
  const owned = customerOwnershipKeys(filter, { customerActor: actor.userType === 'customer' });
  if (owned) {
    const or: object[] = [];
    if (owned.customerIds.length) or.push({ customerId: { in: owned.customerIds } });
    if (owned.customerMasterIds.length) or.push({ customerMasterId: { in: owned.customerMasterIds } });
    where.AND = [{ OR: or }];
  }
  return prisma.salesAgreement.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, releases: true, quotation: { select: { inquiryId: true } } },
  });
}

/**
 * Release quantity from sales agreement → EPC Sales Order (Spec §24–25).
 * Validates released + previous <= committed at header and line level.
 */
export async function createAgreementRelease(
  agreementId: string,
  input: {
    lines: Array<{ agreementLineId: string; quantity: number }>;
    requestedDeliveryDate?: string;
    shipTo?: string;
    notes?: string;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  if (!input.lines?.length) {
    throw issue('VALIDATION_FAILED', 'Agreement release requires at least one line with quantity.');
  }

  const agreement = await prisma.salesAgreement.findFirst({
    where: { OR: [{ id: agreementId }, { agreementNumber: agreementId }] },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      commitment: { include: { quotation: { include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } } } } },
    },
  });
  if (!agreement) throw issue('NOT_FOUND', `Sales agreement ${agreementId} not found.`);
  assertCanAccessInquiryOwnership(actor, agreement.customerId, agreement.customerMasterId);
  // B3: a release creates a Sales Order of the agreement's quotation: its Sales owner (or a Sales manager) only.
  await assertSalesOfferOwnerOfInquiryDomain(agreement.commitment.quotation.inquiryId, actor, 'CREATE_SALES_ORDER');

  if (agreement.status !== 'ACTIVE' && agreement.status !== 'COMPLETED') {
    throw issue('BUSINESS_RULE_REQUIRED', `Sales agreement ${agreement.agreementNumber} is not ACTIVE.`);
  }

  let releaseQty = 0;
  const lineUpdates: Array<{
    id: string;
    quantity: number;
    remaining: number;
    released: number;
    aLine: (typeof agreement.lines)[number];
  }> = [];
  const soLineCreates = [];
  let overReleaseContext: {
    committed: number;
    alreadyReleased: number;
    requested: number;
    remaining: number;
    uom: string;
    context: string;
  } | null = null;

  for (const plan of input.lines) {
    if (!(plan.quantity > 0)) {
      throw issue('VALIDATION_FAILED', 'Release line quantity must be greater than zero.');
    }
    const aLine = agreement.lines.find((l) => l.id === plan.agreementLineId);
    if (!aLine) throw issue('NOT_FOUND', `Agreement line ${plan.agreementLineId} not found.`);
    const remaining = toNum(aLine.remainingQuantity);
    const alreadyReleased = toNum(aLine.releasedQuantity);
    const committed = toNum(aLine.committedQuantity);
    if (plan.quantity > remaining + 1e-9) {
      overReleaseContext = {
        committed,
        alreadyReleased,
        requested: plan.quantity,
        remaining,
        uom: aLine.quantityUom,
        context: `agreement line ${aLine.lineNumber}`,
      };
      break;
    }
    releaseQty += plan.quantity;
    lineUpdates.push({
      id: aLine.id,
      quantity: plan.quantity,
      remaining: remaining - plan.quantity,
      released: alreadyReleased + plan.quantity,
      aLine,
    });

    const qLine = agreement.commitment.quotation.lines.find((l) => l.id === aLine.quotationLineId);
    if (qLine) {
      soLineCreates.push(mapQuotationLineToSoLine(qLine, plan.quantity));
    } else {
      const unitPrice = aLine.unitPrice != null ? toNum(aLine.unitPrice) : null;
      const lineageSnapshot = buildLineageSnapshotFromQuotationLine(aLine);
      soLineCreates.push({
        lineNumber: aLine.lineNumber,
        quotationLineId: aLine.quotationLineId,
        materialNumber: aLine.materialNumber,
        itemCode: aLine.materialNumber,
        itemDescription: aLine.itemDescription,
        customerCableCode: aLine.customerCableCode,
        quantity: plan.quantity,
        quantityUom: aLine.quantityUom,
        unitPrice,
        netPrice: unitPrice,
        lineAmount: unitPrice != null ? unitPrice * plan.quantity : null,
        configurationId: aLine.configurationId,
        engineeringRevision: aLine.engineeringRevision,
        bomVersion: aLine.bomVersion,
        technicalSpecificationId: aLine.technicalSpecificationId,
        // The released part's own metres.
        lengthMeters: aLine.lengthMeters != null ? toNum(aLine.lengthMeters) * (committed > 0 ? plan.quantity / committed : 1) : null,
        cuttingLengthMeters: aLine.cuttingLengthMeters != null ? toNum(aLine.cuttingLengthMeters) : null,
        numberOfCuts: aLine.numberOfCuts,
        drumType: aLine.drumType,
        drumSize: null,
        drumQuantity: null,
        drumLengthMeters: null,
        drumWeightKg: null,
        costingRunId: aLine.costingRunId,
        costingCalculationId: aLine.costingCalculationId,
        ...(lineageSnapshot ? { lineageSnapshot } : {}),
      });
    }
  }

  const headerRemaining = toNum(agreement.remainingQuantity);
  const headerCommitted = toNum(agreement.totalCommittedQuantity);
  const headerReleased = toNum(agreement.totalReleasedQuantity);

  if (overReleaseContext || releaseQty > headerRemaining + 1e-9) {
    // Idempotency: identical release already posted → return it.
    const prior = await prisma.agreementRelease.findMany({
      where: { agreementId: agreement.id },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, salesOrder: { include: { lines: { orderBy: { lineNumber: 'asc' } } } } },
      orderBy: { createdAt: 'desc' },
    });
    const match = prior.find((rel) => {
      if (rel.lines.length !== input.lines.length) return false;
      return input.lines.every((plan) =>
        rel.lines.some(
          (l) => l.agreementLineId === plan.agreementLineId && Math.abs(toNum(l.quantity) - plan.quantity) < 1e-9
        )
      );
    });
    if (match?.salesOrder) {
      return { release: match, salesOrder: match.salesOrder };
    }
    throw releaseQtyError(
      overReleaseContext || {
        committed: headerCommitted,
        alreadyReleased: headerReleased,
        requested: releaseQty,
        remaining: headerRemaining,
        uom: agreement.quantityUom,
        context: `agreement ${agreement.agreementNumber}`,
      }
    );
  }

  const salesOrderNumber = await allocateSalesOrderNumber(actor);
  const commitment = agreement.commitment;

  const releaseLineCreates = lineUpdates.map((u) => ({
    agreementLineId: u.aLine.id,
    lineNumber: u.aLine.lineNumber,
    quotationLineId: u.aLine.quotationLineId,
    materialNumber: u.aLine.materialNumber,
    itemDescription: u.aLine.itemDescription,
    quantity: u.quantity,
    quantityUom: u.aLine.quantityUom,
    unitPrice: u.aLine.unitPrice != null ? toNum(u.aLine.unitPrice) : null,
  }));

  const result = await prisma.$transaction(async (tx) => {
    // B3: the Sales owner again, through this transaction (a Change owner that landed after the first check wins).
    await assertSalesOfferOwnerOfInquiryDomainInTx(tx, agreement.commitment.quotation.inquiryId, actor, 'CREATE_SALES_ORDER');
    const allocatedReleaseNumber = (await allocateNextNumberTx(tx, 'AGREEMENT_RELEASE')).value;
    const release = await tx.agreementRelease.create({
      data: {
        releaseNumber: allocatedReleaseNumber,
        agreementId: agreement.id,
        status: 'CONFIRMED',
        requestedDeliveryDate: input.requestedDeliveryDate ? new Date(input.requestedDeliveryDate) : null,
        shipTo: input.shipTo ?? null,
        totalReleasedQuantity: releaseQty,
        quantityUom: agreement.quantityUom,
        notes: input.notes ?? null,
        createdBy: actorLabel(actor),
        lines: { create: releaseLineCreates },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });

    const so = await tx.epcSalesOrder.create({
      data: {
        salesOrderNumber,
        commitmentId: commitment.id,
        quotationId: commitment.quotationId,
        inquiryId: commitment.quotation.inquiryId,
        agreementReleaseId: release.id,
        orderOrigin: 'AGREEMENT_RELEASE',
        orderFulfillmentMode: 'MTO',
        customerId: agreement.customerId,
        customerMasterId: agreement.customerMasterId,
        customerName: agreement.customerName,
        currency: agreement.currency,
        paymentTerms: commitment.quotation.paymentTerms,
        deliveryTerms: commitment.quotation.deliveryTerms,
        incoterms: commitment.quotation.incoterms,
        billTo: commitment.quotation.billTo,
        shipTo: input.shipTo ?? commitment.quotation.shipTo,
        requestedDeliveryDate: input.requestedDeliveryDate
          ? new Date(input.requestedDeliveryDate)
          : commitment.quotation.requestedDeliveryDate,
        status: 'CONFIRMED',
        integrationStatus: 'NOT_SENT',
        createdBy: actorLabel(actor),
        lines: { create: soLineCreates },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });

    for (const u of lineUpdates) {
      await tx.salesAgreementLine.update({
        where: { id: u.id },
        data: { releasedQuantity: u.released, remainingQuantity: u.remaining },
      });
    }

    const newReleased = toNum(agreement.totalReleasedQuantity) + releaseQty;
    const newRemaining = toNum(agreement.totalCommittedQuantity) - newReleased;
    await tx.salesAgreement.update({
      where: { id: agreement.id },
      data: {
        totalReleasedQuantity: newReleased,
        remainingQuantity: newRemaining,
        status: newRemaining <= 1e-9 ? 'COMPLETED' : 'ACTIVE',
      },
    });

    const newOrdered = toNum(commitment.orderedQuantity) + releaseQty;
    const commitmentRemaining = toNum(commitment.totalCommittedQuantity) - newOrdered;
    await tx.commercialCommitment.update({
      where: { id: commitment.id },
      data: {
        orderedQuantity: newOrdered,
        remainingQuantity: commitmentRemaining,
        status: commitmentRemaining <= 1e-9 ? 'COMPLETED' : 'ACTIVE',
      },
    });

    return { release, salesOrder: so };
  });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'AgreementRelease',
    entityId: result.release.releaseNumber,
    action: 'CREATE',
    newValue: {
      releaseNumber: result.release.releaseNumber,
      agreementNumber: agreement.agreementNumber,
      salesOrderNumber,
      releaseQty,
    },
    message: `Released ${releaseQty} ${agreement.quantityUom} from ${agreement.agreementNumber} → ${salesOrderNumber}`,
  });

  await notifyFulfillmentEvent({
    eventCode: 'AGREEMENT_RELEASED',
    title: `Order released: ${salesOrderNumber}`,
    message: `Released ${releaseQty} ${agreement.quantityUom} from ${agreement.agreementNumber}.`,
    record: result.salesOrder?.id ? { entityType: 'EpcSalesOrder', entityId: result.salesOrder.id } : undefined,
  });

  return result;
}

/** Spec naming alias — release from sales agreement. */
export const createReleaseFromSalesAgreement = createAgreementRelease;

/**
 * Convenience: approved DIRECT_ORDER quotation → commitment (if needed) → EPC sales order.
 * Atomic when creating a new commitment + order together.
 */
export async function createSalesOrderFromApprovedQuotation(
  quotationRevisionId: string,
  input: {
    lines?: Array<{ quotationLineId: string; quantity: number }>;
    shipTo?: string;
    billTo?: string;
    requestedDeliveryDate?: string;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationRevisionId }, { quotationNumber: quotationRevisionId, isCurrent: true, supersededByQuotationId: null }],
    },
    orderBy: { versionNo: 'desc' },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!quotation) throw issue('NOT_FOUND', `Quotation ${quotationRevisionId} not found.`);
  assertCanAccessInquiryOwnership(actor, quotation.customerId, quotation.customerMasterId);
  await assertSalesQuotationPriced(quotation.id);
  // B3: before the commitment is made, so a refused Sales Order leaves nothing behind.
  await assertSalesOfferOwnerOfInquiryDomain(quotation.inquiryId, actor, 'CREATE_SALES_ORDER');

  const { eligible, isV2Issued } = isCommitmentEligibleQuotation(quotation);
  if (!eligible) {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      'Sales order requires a commercially approved quotation revision or an issued V2 quotation with approved pricing.'
    );
  }

  const fulfillmentType =
    quotation.fulfillmentType || (isV2Issued ? 'DIRECT_ORDER' : null);
  if (fulfillmentType !== 'DIRECT_ORDER') {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Sales order from quotation requires fulfillmentType DIRECT_ORDER (got ${fulfillmentType || 'unset'}).`
    );
  }

  // R13-10B (D5): a later version released while an order already exists for the family opens NO new order and no new number: it prepares a
  // Sales Order Amendment for the quotation's Sales owner to approve (the next revision of the same order).
  const familyOrder = await findOrderToAmend(quotation);
  if (!familyOrder) {
    // The order of this very version (an amendment approved earlier, or a second release): the idempotent answer, never a second order.
    const own = await findFamilyLiveOrder(prisma, quotation.inquiryId);
    if (own && own.quotationId === quotation.id) return prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: own.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  }
  if (familyOrder) {
    const { prepareSalesOrderAmendment, notifyOwnersOfAmendment, applyRevisedVersionDirectly, notifyPlanningOfRevision, revisedVersionUpdatesOrderDirectly } = await import('./salesOrderRevisions/salesOrderAmendmentService');
    const revisedInquiry = await prisma.commercialInquiry.findUnique({ where: { id: quotation.inquiryId }, select: { commercialMetadata: true } });
    if (revisedInquiry && revisedVersionUpdatesOrderDirectly(revisedInquiry)) {
      // VIP (owner answer O52): the existing order follows the released revised offer directly; no approval step, no second number.
      const done = await prisma.$transaction((tx) => applyRevisedVersionDirectly(tx, { orderId: familyOrder.id, toQuotationId: quotation.id, path: 'B', actor }));
      if (done) await notifyPlanningOfRevision(done);
      return prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: familyOrder.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
    }
    const prepared = await prisma.$transaction((tx) => prepareSalesOrderAmendment(tx, { orderId: familyOrder.id, toQuotationId: quotation.id, path: 'B', actor }));
    if (prepared) await notifyOwnersOfAmendment(prepared, quotation.inquiryId);
    const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: familyOrder.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
    return { ...order, amendment: prepared ? { id: prepared.amendmentId, alreadyPending: prepared.alreadyPending } : null };
  }

  let commitment = await prisma.commercialCommitment.findFirst({
    where: { quotationId: quotation.id, status: { in: ['ACTIVE', 'COMPLETED', 'DRAFT'] } },
  });
  if (!commitment) {
    commitment = await createCommitmentFromQuotation(quotation.id, actor);
  }
  const created = await createSalesOrderFromCommitment(commitment.id, input, actor);
  await supersedeEarlierSalesOrders(quotation, created.id, actor);
  // R13-3 (rule 11): Planning (view-only) is told of every new Sales Order. A failure never undoes the order.
  try {
    const inquiry = await prisma.commercialInquiry.findUnique({
      where: { id: quotation.inquiryId },
      select: { id: true, inquiryNumber: true, versionNo: true, customerName: true, customerMasterId: true, commercialMetadata: true },
    });
    const order = {
      inquiryId: quotation.inquiryId,
      inquiryNumber: inquiry?.inquiryNumber ?? null,
      inquiryVersion: inquiry?.versionNo ?? null,
      customerName: inquiry?.customerName ?? null,
      customerMasterId: inquiry?.customerMasterId ?? null,
      quotationNumber: quotation.quotationNumber,
      quotationVersion: quotation.versionNo,
      salesOrderNumber: created.salesOrderNumber,
      salesOrderId: created.id,
    };
    await notifyWorkflowTransition('SALES_ORDER_CREATED_TO_PLANNING', order);
    // An ordinary quotation: the Technical Office that prepared it is told too (24 Dec).
    if (isOrdinaryQuotation(inquiry)) await notifyWorkflowTransition('SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE', order);
  } catch (err) {
    console.warn('[sales-order] order notices failed (order kept)', err);
  }
  return created;
}

/**
 * R13-10B: the order an approved later quotation version would amend: the newest not cancelled, not superseded order made from an EARLIER
 * version of the same quotation, when this version has no order of its own yet (a second release of the same version is the idempotent create).
 */
async function findOrderToAmend(quotation: { id: string; quotationNumber: string; versionNo: number; inquiryId: string }) {
  // The family is the inquiry's versions (their shared group key), not the quotation number (a revised version can change it).
  const family = await findFamilyLiveOrder(requirePrisma(), quotation.inquiryId);
  if (!family || family.quotationId === quotation.id) return null;
  return { id: family.id, salesOrderNumber: family.salesOrderNumber };
}

/**
 * A sales order created from a later quotation version (V2) supersedes the order(s) created from earlier
 * versions of the same quotation: they are marked SUPERSEDED and the new order becomes revision N+1.
 * Nothing is deleted; the superseded order stays readable for the version comparison.
 */
async function supersedeEarlierSalesOrders(
  quotation: { id: string; quotationNumber: string; versionNo: number },
  newOrderId: string,
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const earlierQuotations = await prisma.commercialQuotation.findMany({
    where: { quotationNumber: quotation.quotationNumber, versionNo: { lt: quotation.versionNo } },
    select: { id: true },
  });
  if (earlierQuotations.length === 0) return;
  const earlierOrders = await prisma.epcSalesOrder.findMany({
    where: {
      quotationId: { in: earlierQuotations.map((q) => q.id) },
      id: { not: newOrderId },
      status: { notIn: ['SUPERSEDED', 'CANCELLED'] },
    },
    orderBy: { revisionNo: 'desc' },
  });
  if (earlierOrders.length === 0) return;
  await prisma.$transaction([
    ...earlierOrders.map((order) =>
      prisma.epcSalesOrder.update({ where: { id: order.id }, data: { status: 'SUPERSEDED' } })
    ),
    prisma.epcSalesOrder.update({
      where: { id: newOrderId },
      data: { revisionNo: earlierOrders[0].revisionNo + 1, supersedesSalesOrderId: earlierOrders[0].id },
    }),
  ]);
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'EpcSalesOrder',
    entityId: newOrderId,
    action: 'SUPERSEDE_PREVIOUS_ORDER',
    newValue: { supersededOrderIds: earlierOrders.map((o) => o.id), quotationVersionNo: quotation.versionNo },
    message: `Sales order revised from quotation ${quotation.quotationNumber} V${quotation.versionNo}`,
  });
}

/**
 * Convenience: approved SALES_AGREEMENT quotation → commitment (if needed) → sales agreement.
 */
export async function createSalesAgreementFromApprovedQuotation(
  quotationRevisionId: string,
  input: { validFrom?: string; validTo?: string },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationRevisionId }, { quotationNumber: quotationRevisionId, isCurrent: true, supersededByQuotationId: null }],
    },
    orderBy: { versionNo: 'desc' },
  });
  if (!quotation) throw issue('NOT_FOUND', `Quotation ${quotationRevisionId} not found.`);
  assertCanAccessInquiryOwnership(actor, quotation.customerId, quotation.customerMasterId);

  await assertSalesQuotationPriced(quotation.id);
  const { eligible, isV2Issued } = isCommitmentEligibleQuotation(quotation);
  if (!eligible) {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      'Sales agreement requires a commercially approved quotation revision or an issued V2 quotation with approved pricing.'
    );
  }

  const fulfillmentType =
    quotation.fulfillmentType || (isV2Issued ? 'SALES_AGREEMENT' : null);
  if (fulfillmentType !== 'SALES_AGREEMENT') {
    throw issue(
      'BUSINESS_RULE_REQUIRED',
      `Sales agreement from quotation requires fulfillmentType SALES_AGREEMENT (got ${fulfillmentType || 'unset'}).`
    );
  }

  let commitment = await prisma.commercialCommitment.findFirst({
    where: { quotationId: quotation.id, status: { in: ['ACTIVE', 'COMPLETED', 'DRAFT'] } },
  });
  if (!commitment) {
    commitment = await createCommitmentFromQuotation(quotation.id, actor);
  }

  const existingAgreement = await prisma.salesAgreement.findFirst({
    where: { commitmentId: commitment.id, status: { in: ['ACTIVE', 'DRAFT', 'COMPLETED'] } },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, releases: true },
  });
  if (existingAgreement) return existingAgreement;

  return createSalesAgreementFromCommitment(commitment.id, input, actor);
}

/**
 * Approve a quotation and release the chosen fulfillment path together.
 * If the release fails, the approval row and inquiry metadata are restored.
 * A quotation that is already approved is released without approving it again.
 */
export async function approveAndReleaseQuotation(
  quotationId: string,
  input: {
    fulfillmentType: 'DIRECT_ORDER' | 'SALES_AGREEMENT';
    billTo?: string;
    shipTo?: string;
    requestedDeliveryDate?: string;
    comment?: string;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const current = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationId }, { quotationNumber: quotationId, isCurrent: true, supersededByQuotationId: null }],
    },
    orderBy: { versionNo: 'desc' },
  });
  if (!current) throw issue('NOT_FOUND', `Quotation ${quotationId} not found.`);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  await assertSalesQuotationPriced(current.id);
  // B3: a release as a direct order creates the Sales Order: checked before anything is approved.
  if (input.fulfillmentType === 'DIRECT_ORDER') await assertSalesOfferOwnerOfInquiryDomain(current.inquiryId, actor, 'CREATE_SALES_ORDER');
  if (current.commercialApprovalStatus === 'APPROVED' && current.fulfillmentType && current.fulfillmentType !== input.fulfillmentType) {
    throw issue('CONFLICT', `Quotation ${current.quotationNumber} is already approved as ${current.fulfillmentType}. The fulfillment path is locked.`);
  }

  const inquiryBefore = await prisma.commercialInquiry.findUnique({
    where: { id: current.inquiryId },
    select: { commercialMetadata: true },
  });
  const quotationBefore = {
    commercialApprovalStatus: current.commercialApprovalStatus,
    commercialPricingStatus: current.commercialPricingStatus,
    fulfillmentType: current.fulfillmentType,
    commerciallyApprovedBy: current.commerciallyApprovedBy,
    commerciallyApprovedAt: current.commerciallyApprovedAt,
    quotationApprovedBy: current.quotationApprovedBy,
    quotationApprovedAt: current.quotationApprovedAt,
  };

  const quotation =
    current.commercialApprovalStatus === 'APPROVED'
      ? current
      : await approveCommercialQuotation(current.id, input, actor);

  try {
    const released =
      input.fulfillmentType === 'DIRECT_ORDER'
        ? {
            salesOrder: await createSalesOrderFromApprovedQuotation(
              current.id,
              {
                billTo: input.billTo,
                shipTo: input.shipTo,
                requestedDeliveryDate: input.requestedDeliveryDate,
              },
              actor
            ),
            agreement: null,
          }
        : {
            salesOrder: null,
            agreement: await createSalesAgreementFromApprovedQuotation(current.id, {}, actor),
          };
    const metadata = commercialMetadataRecord(inquiryBefore?.commercialMetadata);
    await prisma.commercialInquiry.update({
      where: { id: current.inquiryId },
      data: {
        commercialMetadata: {
          ...metadata,
          commercialApprovalStatus: 'APPROVED',
          requestedFulfillmentType: input.fulfillmentType,
          productionStatus: 'RELEASED_TO_PRODUCTION',
          releasedToProductionAt: new Date().toISOString(),
          releasedSalesOrderId: released.salesOrder && 'id' in released.salesOrder ? released.salesOrder.id : null,
          releasedAgreementId: released.agreement && 'id' in released.agreement ? released.agreement.id : null,
        },
      },
    });
    return { quotation, ...released };
  } catch (err) {
    if (current.commercialApprovalStatus !== 'APPROVED') {
      await prisma.commercialQuotation.update({
        where: { id: current.id },
        data: quotationBefore,
      }).catch(() => null);
      if (inquiryBefore) {
        await prisma.commercialInquiry.update({
          where: { id: current.inquiryId },
          data: { commercialMetadata: inquiryBefore.commercialMetadata ?? {} },
        }).catch(() => null);
      }
    }
    throw err;
  }
}

function isMtsEligiblePolicy(policy: string | null | undefined): boolean {
  return policy === 'MTS' || policy === 'MTO_MTS';
}

export type DirectMtsSalesOrderLineInput = {
  materialNumber: string;
  quantity: number;
  quantityUom?: string;
  unitPrice?: number;
  discountPercent?: number;
  itemDescription?: string;
  customerCableCode?: string;
  itemCode?: string;
  lengthMeters?: number;
  cuttingLengthMeters?: number;
  numberOfCuts?: number;
  drumType?: string;
  drumSize?: string;
  drumQuantity?: number;
  drumLengthMeters?: number;
  drumWeightKg?: number;
  availableStockQuantity?: number;
  configurationId?: string;
  engineeringRevision?: string;
  bomVersion?: string;
  technicalSpecificationId?: string;
};

/**
 * Direct MTS Sales Order — no quotation, no Commercial Commitment.
 * Order Origin = DIRECT_MTS, Order Fulfillment Mode = MTS.
 * Cable must be MTS-eligible (CableFulfillmentPolicy MTS or MTO_MTS).
 */
export async function createDirectMtsSalesOrder(
  input: {
    customerId: string;
    customerMasterId?: string | null;
    customerName?: string;
    customerReference?: string;
    currency?: string;
    paymentTerms?: string;
    deliveryTerms?: string;
    incoterms?: string;
    billTo?: string;
    shipTo?: string;
    requestedDeliveryDate?: string;
    idempotencyKey?: string;
    lines: DirectMtsSalesOrderLineInput[];
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();

  if (actor.userType === 'customer') {
    throw issue('UNAUTHORIZED', 'Customer users cannot create direct MTS sales orders.');
  }

  if (!input.customerId?.trim()) {
    throw issue('VALIDATION_FAILED', 'customerId is required for Direct MTS sales orders.');
  }
  if (!input.lines?.length) {
    throw issue('VALIDATION_FAILED', 'Direct MTS sales orders require at least one line.');
  }

  assertCanAccessInquiryOwnership(actor, input.customerId, input.customerMasterId);

  const idempotencyKey = input.idempotencyKey?.trim() || null;
  if (idempotencyKey) {
    const existing = await prisma.epcSalesOrder.findUnique({
      where: { idempotencyKey },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    if (existing) {
      if (existing.orderOrigin !== 'DIRECT_MTS') {
        throw issue('CONFLICT', `Idempotency key ${idempotencyKey} is already used by a non-Direct-MTS sales order.`);
      }
      assertCanAccessInquiryOwnership(actor, existing.customerId, existing.customerMasterId);
      return existing;
    }
  }

  let customerName = input.customerName?.trim() || '';
  let customerMasterId = input.customerMasterId ?? null;
  let currency = input.currency || 'USD';
  let paymentTerms = input.paymentTerms ?? null;
  let deliveryTerms = input.deliveryTerms ?? null;
  let incoterms = input.incoterms ?? null;

  if (customerMasterId) {
    const master = await prisma.customer.findUnique({ where: { id: customerMasterId } });
    if (!master) throw issue('NOT_FOUND', `Customer master ${customerMasterId} not found.`);
    if (!customerName) customerName = master.name;
    currency = input.currency || master.defaultCurrency || currency;
    paymentTerms = input.paymentTerms ?? master.paymentTerms ?? null;
    deliveryTerms = input.deliveryTerms ?? master.deliveryTerms ?? null;
    incoterms = input.incoterms ?? master.defaultIncoterm ?? null;
  } else {
    const byCode = await prisma.customer.findUnique({ where: { code: input.customerId } });
    if (byCode) {
      customerMasterId = byCode.id;
      if (!customerName) customerName = byCode.name;
      currency = input.currency || byCode.defaultCurrency || currency;
      paymentTerms = input.paymentTerms ?? byCode.paymentTerms ?? null;
      deliveryTerms = input.deliveryTerms ?? byCode.deliveryTerms ?? null;
      incoterms = input.incoterms ?? byCode.defaultIncoterm ?? null;
    }
  }
  if (!customerName) customerName = input.customerId;
  // A6: no new direct order for an INACTIVE company (the same refusal as a new quotation).
  await assertCustomerActiveForQuoting(prisma, customerMasterId);

  const materialNumbers = [...new Set(input.lines.map((l) => String(l.materialNumber || '').trim()).filter(Boolean))];
  if (materialNumbers.length !== input.lines.length) {
    throw issue('VALIDATION_FAILED', 'Each Direct MTS line requires a materialNumber.');
  }

  const cables = await prisma.cableMaster.findMany({
    where: { materialNumber: { in: materialNumbers } },
  });
  const cableByMat = new Map(cables.map((c) => [c.materialNumber, c]));

  const soLineCreates = [];
  for (let i = 0; i < input.lines.length; i++) {
    const plan = input.lines[i];
    const materialNumber = String(plan.materialNumber).trim();
    if (!(plan.quantity > 0)) {
      throw issue('VALIDATION_FAILED', 'Direct MTS line quantity must be greater than zero.');
    }
    const cable = cableByMat.get(materialNumber);
    if (!cable) {
      throw issue('NOT_FOUND', `Cable ${materialNumber} not found in Cable Master.`);
    }
    if (cable.status !== 'ACTIVE') {
      throw issue('BUSINESS_RULE_REQUIRED', `Cable ${materialNumber} is not ACTIVE.`);
    }
    if (!isMtsEligiblePolicy(cable.fulfillmentPolicy)) {
      throw issue(
        'BUSINESS_RULE_REQUIRED',
        `Cable ${materialNumber} has fulfillment policy ${cable.fulfillmentPolicy} (MTO only). Direct MTS sales orders are not allowed. Use Quotation → Commercial Approval → Sales Order.`
      );
    }

    const unitPrice = plan.unitPrice != null ? Number(plan.unitPrice) : null;
    const discountPercent = plan.discountPercent != null ? Number(plan.discountPercent) : null;
    const netPrice =
      unitPrice != null
        ? discountPercent != null
          ? unitPrice * (1 - discountPercent / 100)
          : unitPrice
        : null;
    const lineAmount = netPrice != null ? netPrice * plan.quantity : null;

    soLineCreates.push({
      lineNumber: i + 1,
      quotationLineId: null,
      materialNumber,
      itemCode: plan.itemCode ?? cable.itemCode ?? materialNumber,
      itemDescription: plan.itemDescription?.trim() || cable.description,
      customerCableCode: plan.customerCableCode ?? cable.customerCode ?? null,
      quantity: plan.quantity,
      quantityUom: plan.quantityUom || cable.uom || 'KM',
      unitPrice,
      discountPercent,
      netPrice,
      lineAmount,
      configurationId: plan.configurationId ?? null,
      engineeringRevision: plan.engineeringRevision ?? null,
      bomVersion: plan.bomVersion ?? null,
      technicalSpecificationId: plan.technicalSpecificationId ?? null,
      lengthMeters: plan.lengthMeters != null ? plan.lengthMeters : null,
      cuttingLengthMeters: plan.cuttingLengthMeters != null ? plan.cuttingLengthMeters : null,
      numberOfCuts: plan.numberOfCuts ?? null,
      drumType: plan.drumType ?? null,
      drumSize: plan.drumSize ?? null,
      drumQuantity: plan.drumQuantity != null ? plan.drumQuantity : null,
      drumLengthMeters: plan.drumLengthMeters != null ? plan.drumLengthMeters : null,
      drumWeightKg: plan.drumWeightKg != null ? plan.drumWeightKg : null,
      availableStockQuantity: plan.availableStockQuantity != null ? plan.availableStockQuantity : null,
      costingRunId: null,
      costingCalculationId: null,
    });
  }

  // Fingerprint idempotency when no explicit key: same customer + reference + line set.
  if (!idempotencyKey && input.customerReference?.trim()) {
    const candidates = await prisma.epcSalesOrder.findMany({
      where: {
        orderOrigin: 'DIRECT_MTS',
        customerId: input.customerId,
        customerReference: input.customerReference.trim(),
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    const match = candidates.find((so) => {
      if (so.lines.length !== soLineCreates.length) return false;
      return soLineCreates.every((plan) =>
        so.lines.some(
          (l) =>
            l.materialNumber === plan.materialNumber &&
            Math.abs(toNum(l.quantity) - toNum(plan.quantity)) < 1e-9 &&
            Math.abs(toNum(l.cuttingLengthMeters) - toNum(plan.cuttingLengthMeters)) < 1e-9 &&
            (l.drumType || null) === (plan.drumType || null)
        )
      );
    });
    if (match) return match;
  }

  const salesOrderNumber = await allocateSalesOrderNumber(actor);
  const result = await prisma.$transaction(async (tx) => {
    return tx.epcSalesOrder.create({
      data: {
        salesOrderNumber,
        commitmentId: null,
        quotationId: null,
        inquiryId: null,
        agreementReleaseId: null,
        orderOrigin: 'DIRECT_MTS',
        orderFulfillmentMode: 'MTS',
        customerId: input.customerId,
        customerMasterId,
        customerName,
        customerReference: input.customerReference?.trim() || null,
        currency,
        paymentTerms,
        deliveryTerms,
        incoterms,
        billTo: input.billTo ?? null,
        shipTo: input.shipTo ?? null,
        requestedDeliveryDate: input.requestedDeliveryDate ? new Date(input.requestedDeliveryDate) : null,
        status: 'CONFIRMED',
        integrationStatus: 'NOT_SENT',
        idempotencyKey,
        createdBy: actorLabel(actor),
        lines: { create: soLineCreates },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
  });

  await writeAudit({
    actorId: actor.id,
    actorName: actorLabel(actor),
    entity: 'EpcSalesOrder',
    entityId: salesOrderNumber,
    action: 'CREATE',
    newValue: {
      salesOrderNumber,
      orderOrigin: 'DIRECT_MTS',
      orderFulfillmentMode: 'MTS',
      customerId: input.customerId,
      lineCount: soLineCreates.length,
      idempotencyKey,
    },
    message: `Created Direct MTS sales order ${salesOrderNumber} (no Commercial Commitment)`,
  });

  return result;
}

export async function getAgreementReleaseById(idOrNumber: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const release = await prisma.agreementRelease.findFirst({
    where: { OR: [{ id: idOrNumber }, { releaseNumber: idOrNumber }] },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      salesOrder: { include: { lines: { orderBy: { lineNumber: 'asc' } } } },
      agreement: true,
    },
  });
  if (!release) throw issue('NOT_FOUND', `Agreement release ${idOrNumber} not found.`);
  assertCanAccessInquiryOwnership(actor, release.agreement.customerId, release.agreement.customerMasterId);
  return release;
}

export async function listAgreementReleases(
  agreementId: string,
  actor: RequestActor
) {
  const agreement = await getSalesAgreementById(agreementId, actor);
  const prisma = requirePrisma();
  return prisma.agreementRelease.findMany({
    where: { agreementId: agreement.id },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, salesOrder: true },
    orderBy: { createdAt: 'desc' },
  });
}
