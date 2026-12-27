/**
 * Portal lifecycle on top of the existing inquiry rows.
 * Does not change the InquiryStatus enum and does not drop data.
 * Open stays DRAFT. Not Submitted / Accepted are stored in commercialMetadata.
 * A new version is a new row that keeps the same display number.
 */

import { ATTACHMENT_SOURCE_MANUAL } from '../domain/inquiryLineAttachments';
import { quotationFreightTotal } from '../domain/costing/quotationFreight';
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { assertCustomerActiveForQuoting } from './customerCompanyStatus';
import type { RequestActor } from './auth';
import { assertCanAccessInquiryOwnership } from './rbac';
import { allocateNextNumberTx } from './numberSequenceService';
import { SALES_QUOTATION_RENUMBER_META_KEYS, inquiryNumberSequenceFor, isSalesQuotationRecord, versionStoredNumber } from '../domain/salesQuotationNumber';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { pendingCableOnLine, withoutLineNewCable } from '../domain/cableLibrary/lineNewCable';
import {
  commercialMetadataForCopy,
  displayInquiryNumber,
  inquiryCalculationFingerprint,
  inquiryCalculationIsStale,
  isInquirySentOrSubmitted,
  portalLifecycleFromInquiry,
  revisionDeadlineAtFrom,
  withPortalLifecycle,
} from '../domain/inquiryPortalLifecycle';
import { INQUIRY_LOCKED_LINE, decideCopyToNewVersion, type CopyToNewVersionMode } from '../domain/inquiryVersioning';
import { FLOW_LOCK_META_KEY, copyOnPathRefusedReason, isSentOnTechnicalOfficePath, readFlowLockMeta } from '../domain/quotationFlow';
import {
  buildInquiryVersionSnapshot,
  diffInquiryVersions,
  parseInquiryVersionSnapshot,
} from '../domain/inquiryVersionDiff';
import { appendServerAudit } from './serverAudit';
import { allocateSalesOrderNumber } from './salesOrderNumbering';
import { notifyWorkflowTransition } from './workflowNotificationService';
import { shouldEmitSalesHandoff, withSalesHandoffMarker } from '../domain/salesHandoff';
import { isQuotationIssued } from '../domain/v2QuotationService';
import { SALES_OUTCOME_CANCELLED_BY_CUSTOMER } from '../domain/salesWorkbench';
import { isCustomerRequestOnPath } from '../domain/customerRequest';
import { salesLineChangeRefusal } from '../domain/salesLineAccess';
import { offerAlreadyAnswered } from '../domain/customerDecisionOnBehalf';
import { getInquiryProcessCode } from '../domain/inquiryProcessCommands';
import { CREATED_BY_USER_ID_KEY, SALES_OWNER_CHANGE_KEY, latestSalesOwnerChange } from '../domain/quotationSalesOwner';
import { loadQuotationSalesOwners, type SalesOwnerFamilyRow } from './quotationSalesOwnerRepository';
import { KEPT_SALES_PRICE_TERMS_KEY } from '../domain/salesPriceTerms';


function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  return prisma;
}

function throwCode(message: string, code: string): never {
  throw Object.assign(new Error(message), { code });
}

function metadataOf(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

export async function loadInquiry(inquiryId: string) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!inquiry) throwCode(`Inquiry ${inquiryId} not found.`, 'NOT_FOUND');
  return inquiry;
}

function lineCreates(
  lines: Awaited<ReturnType<typeof loadInquiry>>['lines'],
  options?: { clearCosting?: boolean; dropNewCable?: boolean }
) {
  return lines.map((line) => {
    // Another quotation does not take a cable that is not in the master yet: the line is a custom cable again.
    const leaveCable = Boolean(options?.dropNewCable && pendingCableOnLine(line));
    return {
    lineNumber: line.lineNumber,
    materialNumber: leaveCable ? null : line.materialNumber,
    // R13-10A: a revised version keeps the cable version its line was priced with.
    cableVersionId: leaveCable ? null : line.cableVersionId,
    // What lets the line use a cable, or a BOM, that is not in the Cable Master yet.
    cableImportRowId: leaveCable ? null : line.cableImportRowId,
    customerCode: line.customerCode,
    itemCode: line.itemCode,
    cableDescription: line.cableDescription,
    description2: line.description2,
    requestedQuantity: line.requestedQuantity,
    quantityUom: line.quantityUom,
    requestedLengthMeters: line.requestedLengthMeters,
    cuttingLengthMeters: line.cuttingLengthMeters,
    // R13-7A: the Packing button of a cable goes with it to the new version (lagging travels in configurationPayload below).
    packingEnabled: line.packingEnabled,
    packingType: line.packingType,
    coilType: line.coilType,
    reelCode: line.reelCode,
    packingPlan: line.packingPlan === null ? Prisma.JsonNull : line.packingPlan,
    drumType: line.drumType,
    cableTolerancePercent: line.cableTolerancePercent,
    drumSchedule: line.drumSchedule === null ? Prisma.JsonNull : line.drumSchedule,
    configurationPayload:
      line.configurationPayload === null
        ? Prisma.JsonNull
        : options?.dropNewCable
          ? (withoutLineNewCable(line.configurationPayload) as Prisma.InputJsonValue)
          : line.configurationPayload,
    cableAuthorityStatus: leaveCable ? ('CONFIGURATION_REQUIRED' as const) : line.cableAuthorityStatus,
    technicalOfficeRequestId: line.technicalOfficeRequestId,
    costingReadinessStatus: options?.clearCosting ? 'NOT_READY' : line.costingReadinessStatus,
    costingRunId: options?.clearCosting ? null : line.costingRunId,
    costingCalculationId: options?.clearCosting ? null : line.costingCalculationId,
    materialCost: options?.clearCosting ? null : line.materialCost,
    materialCostCurrency: line.materialCostCurrency,
    status: 'DRAFT' as const,
    notes: line.notes,
    v2CurrentSnapshotId: line.v2CurrentSnapshotId,
    v2CurrentCuttingPlanId: line.v2CurrentCuttingPlanId,
    v2CurrentDrumPlanId: line.v2CurrentDrumPlanId,
    };
  });
}

function inquiryInclude() {
  return {
    lines: { orderBy: { lineNumber: 'asc' as const } },
    quotations: { where: { isCurrent: true } },
  };
}

/**
 * Calculate does not lock the version: the customer keeps editing it. When the cables, the drum cutting
 * or a priced header field changed after the last Calculate, the stored prices are out of date, so the
 * version goes back to Draft (OPEN, "recalculation required") until the customer recalculates. Every
 * screen reads the inquiry through getInquiryById, which settles this first, and "Approve & Send to
 * Sales" settles it again before it checks the calculation. Returns the metadata to show.
 */
export async function settleStaleInquiryCalculation<
  T extends {
    id: string;
    status: string;
    isCurrent: boolean | null;
    commercialMetadata: Prisma.JsonValue | null;
    incoterms?: string | null;
    currency?: string | null;
    paymentTerms?: string | null;
    deliveryTerms?: string | null;
    lines: Parameters<typeof inquiryCalculationIsStale>[0]['lines'];
  },
>(inquiry: T): Promise<T> {
  if (!inquiryCalculationIsStale(inquiry)) return inquiry;
  const prisma = getPrisma();
  if (!prisma) return inquiry;
  const next = withPortalLifecycle(inquiry.commercialMetadata, 'OPEN', {
    commercialValueState: 'RECALCULATION_REQUIRED',
    calculatedLineFingerprint: null,
    calculatedSnapshot: null,
  });
  // Only a still-calculated, unsent draft moves; a concurrent Calculate or send wins.
  const moved = await prisma.commercialInquiry.updateMany({
    where: { id: inquiry.id, status: 'DRAFT', isCurrent: true, commercialMetadata: { equals: inquiry.commercialMetadata as Prisma.InputJsonValue } },
    data: { commercialMetadata: next as Prisma.InputJsonValue },
  });
  return moved.count === 1 ? { ...inquiry, commercialMetadata: next as Prisma.JsonValue } : inquiry;
}

export async function preparePortalCalculateTarget(inquiryId: string, actor: RequestActor) {
  const current = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  const lifecycle = portalLifecycleFromInquiry(current);
  if (lifecycle === 'ACCEPTED') {
    throwCode(INQUIRY_LOCKED_LINE, 'INVALID_STATE');
  }
  if (isInquirySentOrSubmitted(current) && String(current.status || '').toUpperCase() === 'DRAFT') {
    throwCode(
      `V${current.versionNo || 1} was approved and sent to Sales. Copy it to a new version to change anything.`,
      'INVALID_STATE'
    );
  }
  if (lifecycle === 'CANCELED' || current.status === 'CANCELLED') {
    throwCode('A canceled inquiry cannot be calculated.', 'INVALID_STATE');
  }
  if (current.isCurrent === false) {
    throwCode(
      `V${current.versionNo || 1} is an earlier version and is read-only. Open the current version, or copy this one to a new version.`,
      'INVALID_STATE'
    );
  }
  return {
    inquiryId: current.id,
    inquiryNumber: current.inquiryNumber,
    supersededInquiryId: null as string | null,
    fingerprint: inquiryCalculationFingerprint(current),
    acceptedAt: null as string | null,
  };
}

export async function finishPortalCalculate(input: {
  inquiryId: string;
  supersededInquiryId: string | null;
  fingerprint: string;
  acceptedAt: string | null;
  completed: boolean;
}) {
  const prisma = requirePrisma();
  if (!input.completed) {
    const original = await prisma.commercialInquiry.findUnique({ where: { id: input.inquiryId } });
    return { inquiryId: input.inquiryId, inquiryNumber: original?.inquiryNumber || '' };
  }

  let current = await prisma.commercialInquiry.findUnique({
    where: { id: input.inquiryId },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  const nextLifecycle = 'NOT_SUBMITTED' as const;
  const quote = await prisma.commercialQuotation.findFirst({
    where: { inquiryId: input.inquiryId, isCurrent: true },
    select: { sellingPrice: true },
  });
  const calculatedAt = new Date().toISOString();
  const after = buildInquiryVersionSnapshot({
    incoterms: current?.incoterms,
    currency: current?.currency,
    paymentTerms: current?.paymentTerms,
    deliveryTerms: current?.deliveryTerms,
    commercialMetadata: current?.commercialMetadata,
    totalValue: quote?.sellingPrice != null ? Number(quote.sellingPrice) : '',
    lines: current?.lines || [],
  });
  const before = parseInquiryVersionSnapshot(metadataOf(current?.commercialMetadata).calculatedSnapshot);
  const changes = diffInquiryVersions(before, after);
  // The fingerprint is taken from the row as Calculate left it: Calculate itself fills blank metal prices and
  // creates drum schedules, and a fingerprint from before would read as "changed since Calculate" at once.
  const calculatedFingerprint = current
    ? inquiryCalculationFingerprint({ ...current, lines: current.lines })
    : input.fingerprint;
  const metadata = withPortalLifecycle(current?.commercialMetadata, nextLifecycle, {
    calculatedLineFingerprint: calculatedFingerprint,
    calculatedAt,
    calculatedSnapshot: after,
    ...(changes.length ? { versionChangeSummary: changes } : {}),
  });
  await prisma.commercialInquiry.update({
    where: { id: input.inquiryId },
    // Calculation never changes which version is current and never creates a version.
    data: { commercialMetadata: metadata as Prisma.InputJsonValue },
  });

  await appendServerAudit({
    actorName: 'System',
    entity: 'CommercialInquiry',
    entityId: current?.inquiryNumber || input.inquiryId,
    action: 'STATUS_CHANGE',
    message: `Calculated V${current?.versionNo || 1}`,
  });

  return { inquiryId: input.inquiryId, inquiryNumber: current?.inquiryNumber || '' };
}

export async function currentQuotation(inquiryId: string) {
  const prisma = requirePrisma();
  return prisma.commercialQuotation.findFirst({
    where: { inquiryId, isCurrent: true },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
    orderBy: { versionNo: 'desc' },
  });
}

export function salesOrderLineData(
  lines: NonNullable<Awaited<ReturnType<typeof currentQuotation>>>['lines']
) {
  return lines.map((line) => ({
    lineNumber: line.lineNumber,
    quotationLineId: line.id,
    materialNumber: line.materialNumber,
    itemDescription: line.itemDescription,
    customerCableCode: line.customerCableCode,
    quantity: line.quantity,
    quantityUom: line.quantityUom,
    unitPrice: line.pricingSnapshot?.unitSellingPrice ?? line.sellingPrice,
    lineAmount: line.pricingSnapshot?.finalSellingPrice ?? line.sellingPrice,
    lengthMeters: line.lengthMeters,
    cuttingLengthMeters: line.cuttingLengthMeters,
    drumType: line.drumType,
    drumQuantity: line.drumQuantity,
    costingRunId: line.costingRunId,
    costingCalculationId: line.costingCalculationId,
  }));
}


type PortalOrderStatus = 'DRAFT' | 'CONFIRMED';

/**
 * Prepares the Sales Order for an accepted quotation. The customer's approval creates it as DRAFT; Sales creates
 * (confirms) it from the inquiry, which is what releases the order and tells the customer.
 */
/** Fields required to stamp a portal Sales Order from an inquiry + quotation. */
export type PortalSalesOrderInquiry = {
  id: string;
  customerId: string;
  customerMasterId: string | null;
  customerName: string;
  customerReference: string | null;
  currency: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  incoterms: string | null;
};

export async function createPortalSalesOrder(
  db: Prisma.TransactionClient | ReturnType<typeof requirePrisma>,
  input: {
    current: PortalSalesOrderInquiry;
    quotation: NonNullable<Awaited<ReturnType<typeof currentQuotation>>>;
    createdBy: string;
    status: PortalOrderStatus;
    salesOrderNumber: string;
    /** Unique per quotation so concurrent ACCEPT cannot create two DRAFT orders. */
    idempotencyKey?: string | null;
  }
) {
  const { current, quotation } = input;
  return db.epcSalesOrder.create({
    data: {
      salesOrderNumber: input.salesOrderNumber,
      quotationId: quotation.id,
      inquiryId: current.id,
      orderOrigin: 'QUOTATION',
      orderFulfillmentMode: 'MTO',
      customerId: current.customerId,
      customerMasterId: current.customerMasterId,
      customerName: current.customerName,
      customerReference: current.customerReference,
      currency: current.currency,
      paymentTerms: current.paymentTerms,
      deliveryTerms: current.deliveryTerms,
      incoterms: current.incoterms,
      status: input.status,
      integrationStatus: 'NOT_SENT',
      createdBy: input.createdBy,
      idempotencyKey: input.idempotencyKey ?? null,
      lines: { create: salesOrderLineData(quotation.lines) },
    },
  });
}

/** Idempotency key for the DRAFT order prepared when the customer accepts a quotation. */
export function draftOrderIdempotencyKey(quotationId: string) {
  return `accept-draft:${quotationId}`;
}

/**
 * Race-safe DRAFT → CONFIRMED. Returns the confirmed row, or null when another caller already confirmed
 * (or the row is no longer DRAFT).
 */
export async function confirmDraftSalesOrder(
  db: Prisma.TransactionClient | ReturnType<typeof requirePrisma>,
  orderId: string
): Promise<{ id: string; salesOrderNumber: string } | null> {
  const updated = await db.epcSalesOrder.updateMany({
    where: { id: orderId, status: 'DRAFT' },
    data: { status: 'CONFIRMED' },
  });
  if (updated.count === 0) return null;
  const order = await db.epcSalesOrder.findUnique({
    where: { id: orderId },
    select: { id: true, salesOrderNumber: true },
  });
  return order;
}

export async function copyInquiryAsNew(inquiryId: string, actor: RequestActor) {
  const current = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  const prisma = requirePrisma();
  // A6: no new inquiry / quotation for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, current.customerMasterId);
  // "Copy as new" is a new record numbered by its type: a Sales quotation QUO…, a customer's inquiry INQ….
  const metadata = withPortalLifecycle(commercialMetadataForCopy(current.commercialMetadata), 'OPEN', {
    displayInquiryNumber: '',
    copiedFromInquiryId: current.id,
    copiedFromInquiryNumber: displayInquiryNumber(current),
    copiedFromVersion: current.versionNo || 1,
    // Owner rules match the creator by id (item 0); a new record starts without the old one's Change owner.
    [CREATED_BY_USER_ID_KEY]: actor.id ?? null,
    [SALES_OWNER_CHANGE_KEY]: null,
  });
  const created = await prisma.$transaction(async (tx) => {
    const inquiryNumber = (await allocateNextNumberTx(tx, inquiryNumberSequenceFor(metadata), new Date())).value;
    metadata.displayInquiryNumber = inquiryNumber;
    return tx.commercialInquiry.create({
      data: {
      inquiryNumber,
      customerId: current.customerId,
      customerMasterId: current.customerMasterId,
      customerName: current.customerName,
      contactPerson: current.contactPerson,
      customerReference: null,
      inquiryDate: new Date(),
      requestedDeliveryDate: current.requestedDeliveryDate,
      currency: current.currency,
      incoterms: current.incoterms,
      paymentTerms: current.paymentTerms,
      deliveryTerms: current.deliveryTerms,
      projectName: current.projectName,
      status: 'DRAFT',
      notes: current.notes,
      salesAgent: current.salesAgent,
      quotationOwner: actor.name || actor.email || current.quotationOwner,
      commercialMetadata: metadata as Prisma.InputJsonValue,
      inquiryGroupKey: inquiryNumber,
      versionNo: 1,
      isCurrent: true,
      createdBy: actor.name || actor.email || 'user',
      modifiedBy: actor.name || actor.email || 'user',
      // A copy is another quotation: the new cable the Technical Office built on the original line stays bound
      // to that line, so the copied line does not inherit its record.
      // An ordinary quotation Sales copies as a new one starts without cables: the Technical Office adds them from its request (salesLineAccess.ts).
      lines: { create: salesLineChangeRefusal(actor, current) ? [] : lineCreates(current.lines, { clearCosting: true, dropNewCable: true }) },
      },
      include: inquiryInclude(),
    });
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: created.inquiryNumber,
    action: 'INQUIRY_COPIED',
    newValue: {
      copiedFromInquiryId: current.id,
      copiedFromInquiryNumber: displayInquiryNumber(current),
      copiedFromVersion: current.versionNo || 1,
    },
    message: `Copied ${displayInquiryNumber(current)} V${current.versionNo || 1} as ${created.inquiryNumber}`,
  });
  return created;
}

function familyGroupKey(row: { inquiryGroupKey?: string | null; inquiryNumber: string }) {
  // Never the customer reference: it is free text that unrelated inquiries can share.
  return row.inquiryGroupKey || row.inquiryNumber;
}

function isUniqueViolation(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { code?: string }).code === 'P2002');
}


const NEW_VERSION_CONFLICT_MESSAGE =
  'Another version of this inquiry is still a draft. Only one draft can exist at a time: finish that draft first.';

/**
 * Whether the actor is a Sales owner of the quotation (rules in src/domain/quotationSalesOwner.ts): the owner a
 * Sales manager set with Change owner; else the Sales user assigned to it, a Sales representative who sent a
 * version, or the Sales user who created the first version; else the Sales user who made the first staff version.
 * Matched by user id; an older version without a stored creator id is matched by the creator's name.
 */
export async function isQuotationSalesOwner(
  tx: Prisma.TransactionClient,
  family: SalesOwnerFamilyRow[],
  actor: RequestActor
): Promise<boolean> {
  if (!actor.id) return false;
  const owners = await loadQuotationSalesOwners(tx, family);
  return owners.ownerUserIds.includes(actor.id);
}

/**
 * Copy to new version: the only way an inquiry version is created.
 * Clones the source version (current or an older one) into a new Draft row in the same inquiry
 * (same inquiryGroupKey). The source row is not changed; the previous current row only stops
 * being current. Refused with INVALID_STATE (HTTP 409) while another version is still Draft.
 * Race-safe: every row of the inquiry is locked inside the transaction, and the partial unique
 * index commercial_inquiry_one_working_version_per_group backs it up in the database.
 */
export async function copyInquiryToNewVersion(
  inquiryId: string,
  actor: RequestActor,
  options: { mode: CopyToNewVersionMode; reason?: string; numbering?: 'DISPLAY_SUFFIX' | 'ALLOCATE' }
) {
  const trimmed = String(options.reason || '').trim();
  if (options.mode === 'PORTAL' && !trimmed) throwCode('A revision reason is required.', 'VALIDATION_FAILED');
  const source = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, source.customerId, source.customerMasterId);
  const prisma = requirePrisma();
  // A6: no new inquiry / quotation version for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, source.customerMasterId);
  const group = familyGroupKey(source);
  let previousCurrent: { id: string; versionNo: number | null } | null = null;
  let created;
  try {
    created = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${source.id} OR "inquiryGroupKey" = ${group} ORDER BY id FOR UPDATE`;
      const locked = await tx.commercialInquiry.findUnique({
        where: { id: source.id },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      });
      if (!locked) throwCode(`Inquiry ${inquiryId} not found.`, 'NOT_FOUND');
      // Only this customer's rows: another customer's inquiry that shares an old key is not a version.
      const family = await tx.commercialInquiry.findMany({
        where: { OR: [{ inquiryGroupKey: group, customerId: locked.customerId }, { id: locked.id }] },
      });
      // Technical Office path (owner decisions, 17 Dec): only the Sales owner or a Sales manager copies it,
      // and every version keeps the quotation's first number. Who may copy is answered before anything else.
      const onTechnicalOfficePath = family.some((row) => isSentOnTechnicalOfficePath(row));
      if (onTechnicalOfficePath && options.mode === 'STAFF') {
        const refused = copyOnPathRefusedReason(actor, await isQuotationSalesOwner(tx, family, actor));
        if (refused) throwCode(refused, 'UNAUTHORIZED');
      }
      const order = await tx.epcSalesOrder.findFirst({
        where: { inquiryId: { in: family.map((row) => row.id) }, status: { not: 'CANCELLED' } },
        orderBy: { createdAt: 'desc' },
      });
      const salesOrderSent = Boolean(order && order.integrationStatus !== 'NOT_SENT');
      const decision = decideCopyToNewVersion({
        source: locked,
        family,
        mode: options.mode,
        vip: canCalculateInquiry(locked),
        salesOrderSent,
        sentOnPath: isSentOnTechnicalOfficePath,
      });
      if (decision.ok === false) throwCode(decision.reason, 'INVALID_STATE');
      const nextVersion = decision.nextVersionNo;
      const display = displayInquiryNumber(locked);
      // On the path, and for every Sales quotation (item 6: a quotation from the start, so no new number is
      // used), the number is stored as "<first number>-V<n>", so a search by the quotation number finds every version.
      const keepsFirstNumber = onTechnicalOfficePath || isSalesQuotationRecord(locked.commercialMetadata);
      const inquiryNumber =
        options.numbering === 'ALLOCATE' && !keepsFirstNumber
          ? (await allocateNextNumberTx(tx, 'INQ_COMMERCIAL', new Date())).value
          : versionStoredNumber(display, nextVersion);
      const openedAt = new Date().toISOString();
      const current = family.find((row) => row.isCurrent === true) || null;
      previousCurrent = current ? { id: current.id, versionNo: current.versionNo } : null;
      // Owner decision (16 Dec): once the customer pressed Approve & Send to Sales, the header is fixed.
      // A customer's new version after that changes the cable lines only.
      // Both rules belong to the VIP journey (Approve & Send to Sales); Standard inquiries keep their own flow.
      const vipJourney = canCalculateInquiry(locked);
      const headerLocked =
        options.mode === 'PORTAL' &&
        vipJourney &&
        (isInquirySentOrSubmitted(locked) || metadataOf(locked.commercialMetadata).headerLocked === true);
      const metadata = withPortalLifecycle(locked.commercialMetadata, 'OPEN', {
        displayInquiryNumber: display,
        // A copy starts without the margin and discount Sales entered.
        [KEPT_SALES_PRICE_TERMS_KEY]: null,
        calculatedLineFingerprint: null,
        calculatedSnapshot: null,
        calculatedAt: null,
        acceptedAt: null,
        revisionDeadlineAt: null,
        sourceQuotationId: null,
        sourceQuotationNumber: null,
        sourceQuotationVersion: null,
        releasedSalesOrderId: null,
        releasedAgreementId: null,
        requestedFulfillmentType: null,
        productionStatus: null,
        releasedToProductionAt: null,
        supersededByVersion: null,
        supersededByInquiryId: null,
        supersededAt: null,
        cancelReason: null,
        canceledAt: null,
        canceledBy: null,
        cancelNote: null,
        cancelRequest: null,
        submittedToSales: null,
        submittedToSalesAt: null,
        revisionReason: trimmed || null,
        revisionOpenedAt: openedAt,
        revisionOpenedBy: actor.name || actor.email || 'user',
        revisionBaseSalesOrderId: order?.id ?? null,
        revisionOfInquiryId: locked.id,
        copiedFromVersionNo: locked.versionNo || 1,
        previousCurrentInquiryId: current?.id ?? null,
        headerLocked: headerLocked || null,
        salesRequestCancelledByCustomer: null,
        // Owner rules match the creator by id (item 0); the copied version's creator does not carry over.
        [CREATED_BY_USER_ID_KEY]: actor.id ?? null,
        // A manager's Change owner belongs to the quotation, not to one version: the newest one on any version
        // carries over, also when an older version is copied, so the lists agree with the send rules.
        [SALES_OWNER_CHANGE_KEY]: latestSalesOwnerChange(family) ?? null,
        // The earlier version's path lock does not carry over; a lock for this version is written below.
        [FLOW_LOCK_META_KEY]: null,
        // Item 6: the new version was never known by an old INQ number and was not renumbered.
        ...Object.fromEntries(SALES_QUOTATION_RENUMBER_META_KEYS.map((key) => [key, null])),
      });
      await tx.commercialInquiry.updateMany({
        where: { id: { in: family.filter((row) => row.isCurrent).map((row) => row.id) } },
        data: { isCurrent: false },
      });
      // The request Sales holds for the replaced version closes as "Cancelled by the customer", with the
      // customer's reason. Sales sees the new version only after the customer approves and sends it again.
      if (options.mode === 'PORTAL' && vipJourney && current && current.salesReceivedAt) {
        const currentMeta = metadataOf(current.commercialMetadata);
        await tx.commercialInquiry.update({
          where: { id: current.id },
          data: {
            salesOutcome: SALES_OUTCOME_CANCELLED_BY_CUSTOMER,
            salesOutcomeReason: trimmed,
            salesClosedAt: new Date(openedAt),
            commercialMetadata: {
              ...currentMeta,
              salesRequestCancelledByCustomer: {
                at: openedAt,
                by: actor.name || actor.email || 'customer',
                reason: trimmed,
                replacedByVersion: nextVersion,
                previousSalesOutcome: current.salesOutcome ?? null,
                previousSalesOutcomeReason: current.salesOutcomeReason ?? null,
                previousSalesClosedAt: current.salesClosedAt ? current.salesClosedAt.toISOString() : null,
              },
            } as Prisma.InputJsonValue,
          },
        });
      }
      const made = await tx.commercialInquiry.create({
        data: {
          inquiryNumber,
          customerId: locked.customerId,
          customerMasterId: locked.customerMasterId,
          customerName: locked.customerName,
          contactPerson: locked.contactPerson,
          customerReference: locked.customerReference,
          inquiryDate: locked.inquiryDate,
          requestedDeliveryDate: locked.requestedDeliveryDate,
          currency: locked.currency,
          incoterms: locked.incoterms,
          paymentTerms: locked.paymentTerms,
          deliveryTerms: locked.deliveryTerms,
          projectName: locked.projectName,
          marketRegion: locked.marketRegion,
          priority: locked.priority,
          status: 'DRAFT',
          notes: locked.notes,
          salesAgent: locked.salesAgent,
          quotationOwner: locked.quotationOwner || actor.name || actor.email,
          commercialMetadata: metadata as Prisma.InputJsonValue,
          inquiryGroupKey: group,
          versionNo: nextVersion,
          isCurrent: true,
          supersedesInquiryId: locked.id,
          createdBy: actor.name || actor.email || locked.createdBy,
          modifiedBy: actor.name || actor.email || locked.modifiedBy,
          lines: { create: lineCreates(locked.lines) },
        },
        include: inquiryInclude(),
      });
      // An ordinary quotation or request may be the customer's files only, so its files go with it to the new version, with who sees each
      // one: an internal file of the Technical Office or Costing goes along and stays internal. An Eland (VIP) inquiry copies as before.
      if (!vipJourney) {
        const files = await tx.commercialInquiryAttachment.findMany({ where: { inquiryId: locked.id }, orderBy: { createdAt: 'asc' } });
        for (const { id: _id, inquiryId: _inquiryId, ...file } of files) {
          await tx.commercialInquiryAttachment.create({ data: { ...file, inquiryId: made.id } });
        }
        await copyEngineersLineFiles(tx, locked.lines, made.lines);
      }
      // Technical Office path: a new version of a quotation that was sent stays on the path. It starts with
      // Sales (editable, not sent), and it is not submitted or priced until the Technical Office releases it.
      if (onTechnicalOfficePath || (options.mode === 'STAFF' && isCustomerRequestOnPath(locked))) {
        const lock = { inquiryId: made.id, stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, sentOnce: false };
        return tx.commercialInquiry.update({
          where: { id: made.id },
          data: { commercialMetadata: { ...(metadata as Record<string, unknown>), [FLOW_LOCK_META_KEY]: lock } as Prisma.InputJsonValue },
          include: inquiryInclude(),
        });
      }
      return made;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throwCode(NEW_VERSION_CONFLICT_MESSAGE, 'INVALID_STATE');
    throw err;
  }
  const sourceVersion = source.versionNo || 1;
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: created.inquiryNumber,
    action: 'REVISION_CREATED',
    newValue: {
      reason: trimmed || null,
      mode: options.mode,
      previousInquiryId: source.id,
      previousVersion: sourceVersion,
      previousCurrentInquiryId: (previousCurrent as { id: string } | null)?.id ?? null,
      versionNo: created.versionNo,
    },
    message: `Copied V${sourceVersion} to new version V${created.versionNo}${trimmed ? `: ${trimmed}` : ''}`,
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: source.inquiryNumber,
    action: 'COPIED_TO_NEW_VERSION',
    newValue: { newInquiryId: created.id, newInquiryNumber: created.inquiryNumber, versionNo: created.versionNo },
    message: `V${sourceVersion} copied to new version V${created.versionNo}. V${sourceVersion} is unchanged.`,
  });
  const replaced = previousCurrent as { id: string } | null;
  if (replaced) {
    // Technical Office path: the replaced version leaves the path and whoever had it is told. The new
    // version already exists, so a failure here is logged and does not fail the copy.
    try {
      const { closeQuotationFlowForNewVersion } = await import('./quotationFlowService');
      await closeQuotationFlowForNewVersion(replaced.id, { id: created.id, versionNo: created.versionNo || 1 }, actor);
    } catch (err) {
      console.error('[quotation-flow] could not close the replaced version on the Technical Office path', { inquiryId: replaced.id, err });
    }
  }
  return created;
}

/**
 * The files people put on a line (its TDS, with its pages in a combined PDF, its design file and its sheet) go to the same line of the new
 * version while it is the same cable. Not the ones the system attaches: it attaches them again for the version that is current then.
 */
async function copyEngineersLineFiles(
  tx: Prisma.TransactionClient,
  from: ReadonlyArray<{ id: string; lineNumber: number; materialNumber: string | null }>,
  to: ReadonlyArray<{ id: string; lineNumber: number; materialNumber: string | null }>
) {
  const target = new Map(to.map((l) => [l.lineNumber, l]));
  const files = await tx.commercialInquiryLineAttachment.findMany({ where: { inquiryLineId: { in: from.map((l) => l.id) }, source: ATTACHMENT_SOURCE_MANUAL }, orderBy: { createdAt: 'asc' } });
  for (const { id: _id, inquiryLineId, createdAt: _createdAt, updatedAt: _updatedAt, ...file } of files) {
    const old = from.find((l) => l.id === inquiryLineId)!;
    const line = target.get(old.lineNumber);
    if (line && line.materialNumber === old.materialNumber) await tx.commercialInquiryLineAttachment.create({ data: { ...file, inquiryLineId: line.id } });
  }
}

export async function createPortalRevision(inquiryId: string, reason: string, actor: RequestActor) {
  return copyInquiryToNewVersion(inquiryId, actor, { mode: 'PORTAL', reason, numbering: 'DISPLAY_SUFFIX' });
}

export async function discardPortalRevision(inquiryId: string, actor: RequestActor) {
  const current = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  if (!current.supersedesInquiryId || (current.versionNo || 1) <= 1) {
    throwCode('Only a draft revision can be discarded.', 'INVALID_STATE');
  }
  const lifecycle = portalLifecycleFromInquiry(current);
  if (lifecycle !== 'OPEN' && lifecycle !== 'NOT_SUBMITTED') {
    throwCode('An approved revision cannot be discarded.', 'INVALID_STATE');
  }
  if (metadataOf(current.commercialMetadata).submittedToSales === true) {
    throwCode('This version was approved and sent to Sales, so it can no longer be discarded. Cancel it instead.', 'INVALID_STATE');
  }
  // Technical Office path: the version this one replaced already left the path when it was copied, so
  // bringing it back would leave a current version that no box shows and its last engineer could still
  // change. A version on the path is sent (or kept) instead of discarded.
  if (readFlowLockMeta(current.commercialMetadata, current.id)) {
    throwCode(
      'This version is on the Technical Office path, so it cannot be discarded: the earlier version already left the path. Send this version to the Technical Office instead.',
      'INVALID_STATE'
    );
  }
  const prisma = requirePrisma();
  const discardedAt = new Date().toISOString();
  // A copy taken from an older version restores the version that was current before the copy.
  const previousCurrentId = metadataOf(current.commercialMetadata).previousCurrentInquiryId;
  const restoreId =
    typeof previousCurrentId === 'string' && previousCurrentId ? previousCurrentId : current.supersedesInquiryId!;
  await prisma.$transaction(async (tx) => {
    await tx.commercialInquiry.update({
      where: { id: current.id },
      data: {
        isCurrent: false,
        status: 'CANCELLED',
        commercialMetadata: withPortalLifecycle(current.commercialMetadata, 'CANCELED', {
          cancelReason: 'DISCARDED',
          canceledAt: discardedAt,
        }) as Prisma.InputJsonValue,
      },
    });
    await tx.commercialQuotation.updateMany({
      where: { inquiryId: current.id, status: { notIn: ['ACCEPTED', 'SUPERSEDED'] } },
      data: { status: 'CANCELLED', isCurrent: false },
    });
    const restored = await tx.commercialInquiry.findUnique({ where: { id: restoreId } });
    if (!restored || restored.status === 'CANCELLED') {
      // A cancelled version never comes back as the current one.
      throwCode('The version before this one was cancelled, so this version cannot be discarded. Cancel it instead.', 'INVALID_STATE');
    }
    const restoredMeta = metadataOf(restored?.commercialMetadata);
    const cancelled = restoredMeta.salesRequestCancelledByCustomer;
    const cancelledRecord =
      cancelled && typeof cancelled === 'object' ? (cancelled as Record<string, unknown>) : null;
    await tx.commercialInquiry.update({
      where: { id: restoreId },
      data: {
        isCurrent: true,
        // Discarding the new version reopens the request Sales held, as it was.
        ...(cancelledRecord && restored?.salesOutcome === SALES_OUTCOME_CANCELLED_BY_CUSTOMER
          ? {
              salesOutcome: (cancelledRecord.previousSalesOutcome as string | null) ?? null,
              salesOutcomeReason: (cancelledRecord.previousSalesOutcomeReason as string | null) ?? null,
              salesClosedAt:
                typeof cancelledRecord.previousSalesClosedAt === 'string'
                  ? new Date(cancelledRecord.previousSalesClosedAt)
                  : null,
              commercialMetadata: { ...restoredMeta, salesRequestCancelledByCustomer: null } as Prisma.InputJsonValue,
            }
          : {}),
      },
    });
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: current.inquiryNumber,
    action: 'REVISION_DISCARDED',
    newValue: { restoredInquiryId: restoreId },
    message: `Discarded V${current.versionNo || 1}`,
  });
  return loadInquiry(restoreId);
}

/**
 * An ordinary customer's offer is answered once, by the customer on the portal or by Sales (owner decision, 26 Dec). Approve on the
 * portal takes the answer first, so an answer Sales records at the same moment is told so, and the other way round. Returns how to give
 * it back when the approval then fails. Null: nothing to take (a VIP inquiry, or a version the checks below refuse in their own words).
 */
async function takeOrdinaryAnswer(inquiryId: string, actor: RequestActor): Promise<(() => Promise<unknown>) | null> {
  const current = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  if (getInquiryProcessCode(current) === 'VIP_FAST_TRACK' || portalLifecycleFromInquiry(current) !== 'NOT_SUBMITTED') return null;
  const quotation = await currentQuotation(current.id);
  if (!quotation || quotation.status === 'ACCEPTED' || !isQuotationIssued(quotation)) return null;
  const { commercialQuotation } = requirePrisma();
  const before = { customerDecision: quotation.customerDecision, customerDecisionAt: quotation.customerDecisionAt, customerDecisionBy: quotation.customerDecisionBy };
  const { count } = await commercialQuotation.updateMany({
    where: { id: quotation.id, OR: [{ customerDecision: null }, { customerDecision: 'CLARIFICATION' }] },
    data: { customerDecision: 'ACCEPT', customerDecisionAt: new Date(), customerDecisionBy: actor.name || actor.email || actor.id || 'customer' },
  });
  if (count === 0) {
    const now = await commercialQuotation.findUnique({ where: { id: quotation.id }, select: { customerDecision: true } });
    throwCode(offerAlreadyAnswered(now?.customerDecision), 'INVALID_STATE');
  }
  return () => commercialQuotation.update({ where: { id: quotation.id }, data: before });
}

export async function acceptPortalInquiry(
  inquiryId: string,
  actor: RequestActor,
  fulfillmentType: 'DIRECT_ORDER' | 'SALES_AGREEMENT' = 'DIRECT_ORDER'
) {
  // The customer's own answer. Sales records an ordinary customer's reply in customerReplyOnBehalfService, which keeps who, when and which PO.
  if (actor.userType !== 'customer') throwCode("Only the customer approves here. Record an ordinary customer's reply on the quotation.", 'UNAUTHORIZED');
  const giveBack = await takeOrdinaryAnswer(inquiryId, actor);
  try {
    return await acceptIssuedOffer(inquiryId, actor, fulfillmentType);
  } catch (err) {
    await giveBack?.();
    throw err;
  }
}

async function acceptIssuedOffer(inquiryId: string, actor: RequestActor, fulfillmentType: 'DIRECT_ORDER' | 'SALES_AGREEMENT') {
  const current = await loadInquiry(inquiryId);
  assertCanAccessInquiryOwnership(actor, current.customerId, current.customerMasterId);
  if (portalLifecycleFromInquiry(current) === 'CANCELED' || current.status === 'CANCELLED') {
    throwCode('A canceled inquiry cannot be approved.', 'INVALID_STATE');
  }
  if (portalLifecycleFromInquiry(current) === 'ACCEPTED') {
    throwCode('This inquiry version is already approved.', 'INVALID_STATE');
  }
  const quotation = await currentQuotation(current.id);
  if (!quotation) throwCode('Calculate the inquiry before approval.', 'INVALID_STATE');
  if (quotation.status === 'ACCEPTED') {
    throwCode('This quotation version is already approved.', 'INVALID_STATE');
  }
  // SA-1: accept only after a real issue. issueV2Quotation already requires line
  // pricingStatus PRICING_APPROVED before ISSUE (v2QuotationService.ts:251-252 via
  // v2QuotationRepository.ts:1040-1047), so an issued quotation implies pricing approval.
  // Still require commercialPricingStatus === PRICING_APPROVED so an unpriced draft cannot slip through.
  if (!isQuotationIssued(quotation)) {
    throwCode('Issue the quotation before the customer can approve.', 'INVALID_STATE');
  }
  if (quotation.commercialPricingStatus !== 'PRICING_APPROVED') {
    throwCode('Pricing must be approved before the customer can approve.', 'INVALID_STATE');
  }
  if (
    quotation.commercialApprovalStatus === 'APPROVED' &&
    quotation.fulfillmentType &&
    quotation.fulfillmentType !== fulfillmentType
  ) {
    throwCode(`This quotation is already approved as ${quotation.fulfillmentType}.`, 'INVALID_STATE');
  }

  if (current.supersedesInquiryId && fulfillmentType === 'SALES_AGREEMENT') {
    throwCode('A released sales agreement cannot be revised. Copy the inquiry instead.', 'INVALID_STATE');
  }

  const prisma = requirePrisma();
  const acceptedAt = new Date().toISOString();
  let releasedAgreementId: string | null = null;
  let amendmentToAnnounce: { prepared: import("./salesOrderRevisions/salesOrderAmendmentService").PreparedAmendment; inquiryId: string } | null = null;
  let revisionToAnnounce: import("./salesOrderRevisions/salesOrderAmendmentService").ApprovalDone | null = null;
  let directOrderId: string | null = null;
  if (fulfillmentType === 'SALES_AGREEMENT') {
    const { approveCommercialQuotation, createSalesAgreementFromApprovedQuotation } = await import(
      './commercialCommitmentRepository'
    );
    if (quotation.commercialApprovalStatus !== 'APPROVED') {
      try {
        await approveCommercialQuotation(quotation.id, { fulfillmentType: 'SALES_AGREEMENT' }, actor);
      } catch (err) {
        const code = (err as { code?: string }).code;
        const priced =
          Number(quotation.sellingPrice) > 0 ||
          quotation.lines.some((line) => Number(line.sellingPrice) > 0);
        if (code !== 'BUSINESS_RULE_REQUIRED' || !priced) throw err;
        await prisma.commercialQuotation.update({
          where: { id: quotation.id },
          data: {
            commercialApprovalStatus: 'APPROVED',
            commercialPricingStatus: 'PRICING_APPROVED',
            fulfillmentType: 'SALES_AGREEMENT',
            commerciallyApprovedAt: new Date(),
            commerciallyApprovedBy: actor.name || actor.email || 'user',
          },
        });
      }
    }
    const agreement = await createSalesAgreementFromApprovedQuotation(quotation.id, {}, actor);
    releasedAgreementId = agreement.id;
  } else if (current.supersedesInquiryId) {
    const baseId = metadataOf(current.commercialMetadata).revisionBaseSalesOrderId;
    if (typeof baseId !== 'string' || !baseId) {
      throwCode('The sales order captured for this revision is no longer available.', 'INVALID_STATE');
    }
    const existing = await prisma.epcSalesOrder.findUnique({ where: { id: baseId } });
    if (!existing || existing.status === 'CANCELLED' || existing.integrationStatus !== 'NOT_SENT') {
      throwCode('The sales order can no longer be updated, so this revision cannot be approved.', 'INVALID_STATE');
    }
    // R13-10B (D5): the customer's acceptance of a revised version never changes the order (no relink, no deleted lines, no new number). It
    // prepares a Sales Order Amendment for the quotation's Sales owner, who approves it (a new revision) or leaves it for a newer version.
    const { prepareSalesOrderAmendment, revisedVersionUpdatesOrderDirectly } = await import('./salesOrderRevisions/salesOrderAmendmentService');
    if (revisedVersionUpdatesOrderDirectly(current)) {
      // VIP (owner answer O52): the order follows the accepted revised offer directly: same number, no Sales approval step, no Sales owner
      // needed. It is written in the same transaction that marks the version accepted (below), so the two stand or fall together.
      directOrderId = existing.id;
    } else {
      const prepared = await prisma.$transaction((tx) => prepareSalesOrderAmendment(tx, { orderId: existing.id, toQuotationId: quotation.id, path: 'A', actor }));
      // The owner is told after the acceptance itself has committed (below), never before.
      if (prepared) amendmentToAnnounce = { prepared, inquiryId: current.id };
    }
  } else {
    // R13-10B: a first acceptance opens the draft order. When the family already has a live order made from another version on an internal
    // path, the accepted version amends that order: never a second Sales Order number.
    const { findFamilyLiveOrder } = await import('./salesOrderRevisions/salesOrderFamily');
    const familyOrder = await findFamilyLiveOrder(prisma, current.id);
    if (familyOrder && familyOrder.quotationId !== quotation.id) {
      const { prepareSalesOrderAmendment, revisedVersionUpdatesOrderDirectly } = await import('./salesOrderRevisions/salesOrderAmendmentService');
      const live = await prisma.epcSalesOrder.findUnique({ where: { id: familyOrder.id }, select: { id: true, status: true, integrationStatus: true } });
      if (!live || live.status === 'CANCELLED' || live.integrationStatus !== 'NOT_SENT') {
        throwCode('The sales order can no longer be updated, so this version cannot be approved.', 'INVALID_STATE');
      }
      if (revisedVersionUpdatesOrderDirectly(current)) {
        directOrderId = live.id;
      } else {
        const prepared = await prisma.$transaction((tx) => prepareSalesOrderAmendment(tx, { orderId: live.id, toQuotationId: quotation.id, path: 'A', actor }));
        if (prepared) amendmentToAnnounce = { prepared, inquiryId: current.id };
      }
    } else if (!familyOrder) {
      await createPortalSalesOrder(prisma, {
        current,
        quotation,
        createdBy: actor.name || actor.email || 'user',
        status: 'DRAFT',
        salesOrderNumber: await allocateSalesOrderNumber(actor),
        idempotencyKey: draftOrderIdempotencyKey(quotation.id),
      });
    }
  }

  // The version this one replaced as current. When the copy was taken from an older version, that is
  // the version that was current at the time (stored on the copy), not the copy's source.
  const storedPrevious = metadataOf(current.commercialMetadata).previousCurrentInquiryId;
  const previousInquiryId =
    typeof storedPrevious === 'string' && storedPrevious ? storedPrevious : current.supersedesInquiryId;
  const previousQuotation = previousInquiryId
    ? await prisma.commercialQuotation.findFirst({
        where: { inquiryId: previousInquiryId, status: 'ACCEPTED', supersededByQuotationId: null },
        orderBy: { versionNo: 'desc' },
      })
    : null;

  await prisma.$transaction(async (tx) => {
    await tx.commercialQuotation.update({
      where: { id: quotation.id },
      data: {
        status: 'ACCEPTED',
        fulfillmentType,
        inquirySnapshot: {
          inquiryId: current.id,
          inquiryNumber: current.inquiryNumber,
          versionNo: current.versionNo,
          acceptedAt,
        } as Prisma.InputJsonValue,
      },
    });
    if (previousQuotation) {
      await tx.commercialQuotation.update({
        where: { id: previousQuotation.id },
        data: { status: 'SUPERSEDED', supersededByQuotationId: quotation.id },
      });
    }
    if (directOrderId) {
      const { applyRevisedVersionDirectly } = await import('./salesOrderRevisions/salesOrderAmendmentService');
      revisionToAnnounce = await applyRevisedVersionDirectly(tx, { orderId: directOrderId, toQuotationId: quotation.id, path: 'A', actor });
    }
    if (previousInquiryId) {
      const previous = await tx.commercialInquiry.findUnique({ where: { id: previousInquiryId } });
      if (previous) {
        await tx.commercialInquiry.update({
          where: { id: previous.id },
          data: {
            commercialMetadata: withPortalLifecycle(previous.commercialMetadata, 'ACCEPTED', {
              supersededByVersion: current.versionNo,
              supersededByInquiryId: current.id,
              supersededAt: acceptedAt,
            }) as Prisma.InputJsonValue,
          },
        });
      }
    }
  });

  const metadata = withPortalLifecycle(current.commercialMetadata, 'ACCEPTED', {
    acceptedAt,
    revisionDeadlineAt: revisionDeadlineAtFrom(acceptedAt),
    requestedFulfillmentType: fulfillmentType,
    sourceQuotationId: quotation.id,
    sourceQuotationNumber: quotation.quotationNumber,
    sourceQuotationVersion: quotation.versionNo,
    ...(releasedAgreementId ? { releasedAgreementId } : {}),
  });
  const announceToSales = shouldEmitSalesHandoff(current.commercialMetadata, current.versionNo || 1);
  const approved = await prisma.commercialInquiry.update({
    where: { id: current.id },
    data: {
      commercialMetadata: (announceToSales ? withSalesHandoffMarker(metadata, current.versionNo || 1) : metadata) as Prisma.InputJsonValue,
      modifiedBy: actor.name || actor.email || current.modifiedBy,
    },
    include: inquiryInclude(),
  });
  if (amendmentToAnnounce) {
    const { notifyOwnersOfAmendment } = await import('./salesOrderRevisions/salesOrderAmendmentService');
    await notifyOwnersOfAmendment(amendmentToAnnounce.prepared, amendmentToAnnounce.inquiryId);
  }
  if (revisionToAnnounce) {
    const { notifyPlanningOfRevision } = await import('./salesOrderRevisions/salesOrderAmendmentService');
    await notifyPlanningOfRevision(revisionToAnnounce);
  }
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: current.inquiryNumber,
    action: 'INQUIRY_APPROVED',
    newValue: { acceptedAt, quotationNumber: quotation.quotationNumber, quotationVersion: quotation.versionNo },
    message: `Approved V${current.versionNo || 1}`,
  });
  if (previousQuotation) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialQuotation',
      entityId: `${previousQuotation.quotationNumber}-V${previousQuotation.versionNo}`,
      action: 'QUOTATION_SUPERSEDED',
      newValue: { supersededByQuotationId: quotation.id, nextVersion: quotation.versionNo },
      message: `Superseded ${previousQuotation.quotationNumber} V${previousQuotation.versionNo} with V${quotation.versionNo}`,
    });
  }
  if (announceToSales) {
    const total = Number(quotation.sellingPrice) + (quotationFreightTotal(current.commercialMetadata, current.currency) ?? 0);
    // After the commit; never throws and never rolls the approval back.
    await notifyWorkflowTransition('CUSTOMER_ACCEPTED_TO_SALES', {
      inquiryId: current.id,
      inquiryNumber: displayInquiryNumber(current),
      inquiryVersion: current.versionNo || 1,
      customerName: current.customerName,
      customerMasterId: current.customerMasterId,
      quotationNumber: quotation.quotationNumber,
      quotationVersion: quotation.versionNo,
      fulfillmentLabel: fulfillmentType === 'SALES_AGREEMENT' ? 'Sales Agreement' : 'Direct Sales Order',
      grandTotalLabel: Number.isFinite(total) && total > 0
        ? `${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${current.currency || ''}`.trim()
        : null,
    });
  }
  return approved;
}

export async function markInquiryCanceledMetadata(
  inquiryId: string,
  actor?: { name?: string | null; email?: string | null }
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findUnique({ where: { id: inquiryId } });
  if (!inquiry) return;
  const existing = metadataOf(inquiry.commercialMetadata);
  if (existing.cancelReason === 'SUPERSEDED') return;
  const canceledAt = new Date().toISOString();
  await prisma.commercialInquiry.update({
    where: { id: inquiry.id },
    data: {
      commercialMetadata: withPortalLifecycle(inquiry.commercialMetadata, 'CANCELED', {
        cancelReason: 'USER',
        canceledAt,
        canceledBy: actor?.name || actor?.email || null,
      }) as Prisma.InputJsonValue,
    },
  });
  await appendServerAudit({
    actorId: null,
    actorName: actor?.name || actor?.email || 'User',
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'CANCELED',
    message: `Canceled V${inquiry.versionNo || 1} by user`,
  });
}
