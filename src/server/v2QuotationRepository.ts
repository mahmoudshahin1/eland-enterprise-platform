/**
 * V2 quotation persistence — create, price, approve, issue, revise (Task 05F).
 */

import { assertNotCostedPerDrum } from './multipliedCosting';
import { withRejectedPriceWarning } from './costing/rejectedPriceNotices';
import { costingEngineOf, freightForPrice, priceWithFreightOnTop, salesPriceCostBase } from '../domain/costing/salesPriceCostBase';
import { pricingSnapshotFreightAtCostData } from './v2QuotationFreightAtCost';
import { pricedCostingCalculationId } from '../domain/costing/costSheetFreightPolicy';
import {
  offerDrumsText,
  offerLineToleranceLabel,
  offerToleranceClauseText,
  withSavedDrumTolerance,
  offerTolerancesDiffer,
  withOfferLineTolerance,
  type OfferToleranceLine,
} from '../domain/commercialOfferDocument';
import { applyTermsToOfferDocument } from '../domain/offerSalesTerms';
import { stampQuotationVat } from './costing/vatRateStore';
import { commercialOfferTemplateFor } from '../domain/commercialOfferTemplate';
import { attachMissingLineTds } from './lineTdsAttachment';
import { approvedTdsVersionNotes, attachApprovedLineTds } from './approvedLineTds';
import { issueMissingUploadedTds } from './urgentRelease';
import { NO_TERMS, keptTermsData, parseSalesPriceTerms, storedTerms, termsForLine, type SalesPriceTerms } from '../domain/salesPriceTerms';
import { visibleLineAttachments } from './lineAttachmentVisibility';
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { ACTIVE_COMPANY_LINK, assertCustomerActiveForQuoting } from './customerCompanyStatus';
import { loadFreightCoverage } from './freightCoverageLoader';
import { quotationFreightTotal } from '../domain/costing/quotationFreight';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { salesQuotationOfferIdentity } from './salesQuotationOfferNumber';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import {
  CUSTOMER_REPLY_ON_BEHALF_KEY,
  customerReplySummary,
  offerAlreadyAnswered,
  onBehalfDecidedBy,
  type CustomerDecisionActorKind,
  type CustomerReplyRecord,
} from '../domain/customerDecisionOnBehalf';
import { allocateNextNumber, allocateNextNumberTx } from './numberSequenceService';
import { loadV2InquiryScoped } from './v2InquiryConfigurationRepository';
import { getV2DrumPlanHandoff } from './v2DrumPlanRepository';
import { loadImportedCableCalculationEvidence } from './importedCableCalculationEvidence';
import { assertCanAccessInquiryOwnership, assertCanApproveQuotation, assertCanIssueQuotation, assertCanManageQuotations } from './rbac';
import { assertV2StatusTransition, isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { resolveInquiryFreight, seaFreightExcluded, vipFreightBasis } from '../domain/inquiryGrandTotal';
import type { QuotationReadinessOptions } from '../domain/v2QuotationService';
import {
  buildIssuedCommercialOfferDocument,
  conductorWeightsFromCostingOutput,
  offerDocumentShipmentTotal,
  extractConductorWeightFromDescription,
  resolveAuthoritativeOfferTotals,
  resolveOfferIncotermAndDestination,
} from '../domain/commercialOfferDocument';
import { parseInquiryDrumSchedule } from '../domain/inquiryDrumSchedule';
import { offerLineDrumCount, offerLineQuantity } from '../domain/orderLengthPlan';
import { buildQuotationIssuedEmail, quotationPortalLink, runEmailWithoutRollback } from '../domain/quotationIssuedEmail';
import { attachShippingFacts } from '../domain/customerShippingCost';
import { formatDateOnlyUtc } from '../domain/shippingCostCanonical';
import { insertFrozenQuotationShippingSnapshot, shippingFactsToFreezeOnIssue } from './customerShippingCostRepository';
import { enqueueEmail } from './emailOutboxService';
import { resolveNotificationEmailRecipients } from './email/notificationRecipients';
import { isLineAwaitingTechnicalOffice } from '../domain/customCableWorkflow';import { loadDecision5SignOff } from './decision5SignOff';
import {
  buildInquiryHeaderSnapshot,
  buildLineageSnapshot,
  buildTechnicalOfferSnapshot,
  buildTechnicalSummarySnapshot,
  calculateValidUntil,
  evaluateQuotationReadiness,
  getDefaultQuotationValidityDays,
  isQuotationIssued,
  resolveQuotationVersionIdentity,
  type V2LineReadinessInput,
  V2_QUOTATION_WORKFLOW_CHANNEL,
} from '../domain/v2QuotationService';
import { calculateCommercialSellingPrice } from '../domain/commercialPricingEngine';
import {
  alarmApprovalMatches,
  approvalRequiredAlarms,
  approvalRequiredLineSnapshot,
  asAlarmCodeArray,
  hasHardBlockAlarm,
  isPricingAlarmHardBlock,
  mergeAlarmCodes,
  pricingAlarmLabel,
} from '../domain/pricingAlarms';
import { loadPricingResolutionContext, toStoredPricingRule } from './commercialPricingRepository';
import { V2_COSTING_WORKFLOW_CHANNEL } from '../domain/v2CostingRequestService';
import { evaluateMissingSnapshotForCalculation } from '../domain/importedCableCalculationAuthority';
import { linesUsingPendingCable } from './cableLibrary/quotationCableUse';
import { lineNewCablePending } from '../domain/cableLibrary/lineNewCable';
import type { InquiryLineAttachmentSummary } from '../domain/inquiryLineAttachments';
import type { VipCalculateSnapshot } from '../domain/vipOptionalComponents';
import { SALES_OUTCOME_CANCELLED_BY_CUSTOMER } from '../domain/salesWorkbench';
import { assertVersionPriceable } from './inquiryVersionGuard';
import { flowCostingDone, readFlowLockMeta } from '../domain/quotationFlow';
import {
  assertCanApproveSalesPricing,
  salesPricingApprovalFor,
  lockQuotationForApproval,
  lockQuotationForSalesIssue,
  lockQuotationForSalesPrice,
  notifySalesPricingApproved,
  notifySalesPricingWaiting,
  sameSellingPrice,
  withSalesPricedBy,
} from './salesPricingApproval';
import { assertSalesOfferOwner } from './salesOfferOwnerGuard';
import {
  approvalClearedOnReprice,
  alarmNeedsManager,
  readSalesPricedBy,
  salesPriceNeedsManager,
  pricingStartsWaitingForApproval,
  salesPriceRefusal,
  salesPricingApprovalApplies,
} from '../domain/salesPricingApproval';
import {
  draftQuotationPlaceholderNumber,
  internalOfferNumberLabel,
  isDraftQuotationPlaceholder,
  realQuotationNumber,
} from '../domain/quotationDraftNumber';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

/** Audit entity id of a quotation: number and version, or the row id while the draft has no number. */
function quotationAuditId(quotation: { id: string; quotationNumber: string; versionNo: number }, versionNo = quotation.versionNo): string {
  const real = realQuotationNumber(quotation);
  return real ? `${real}-V${versionNo}` : quotation.id;
}

/** How internal messages name a quotation (never the draft placeholder). */
function quotationLogRef(quotation: { quotationNumber: string; issuedAt?: Date | null }): string {
  return internalOfferNumberLabel(quotation);
}

function throwCode(message: string, code: string): never {
  const err = new Error(message);
  (err as Error & { code: string }).code = code;
  throw err;
}

/** A copied line material cost is not a CostingRun. Refuse quotation create when the line claims one. */
function assertAuthoritativeCostingWhenClaimed(
  line: { lineNumber: number; costingRunId?: string | null; costingCalculationId?: string | null; materialCost?: unknown },
  readinessLine: V2LineReadinessInput
) {
  const copiedCost = line.materialCost == null ? 0 : Number(line.materialCost);
  const claimsLineage =
    Boolean(line.costingRunId) ||
    Boolean(line.costingCalculationId) ||
    (Number.isFinite(copiedCost) && copiedCost > 0);
  if (!claimsLineage) return;
  const gate = evaluateQuotationReadiness([readinessLine], 'PRICE', { vipCatalogFastPath: true, allowPartialQuotation: true });
  const lineage = gate.blockingReasons.filter(
    (reason) =>
      reason.includes('costing calculation') || reason.includes('material cost must be greater than zero')
  );
  if (lineage.length) throwCode(lineage.join('; '), 'QUOTATION_NOT_READY');
}

async function loadLineReadinessInputs(
  inquiryId: string,
  actor: RequestActor
): Promise<{ inquiry: Awaited<ReturnType<typeof loadV2InquiryScoped>>; lines: V2LineReadinessInput[] }> {
  const loaded = await loadV2InquiryScoped(inquiryId, actor);
  // Lines still with the Technical Office are not quoted yet; they join a later version.
  const inquiry = { ...loaded, lines: loaded.lines.filter((line) => !isLineAwaitingTechnicalOffice(line)) };
  const prisma = requirePrisma();
  const lines: V2LineReadinessInput[] = [];
  const pendingHere = await linesUsingPendingCable(prisma, inquiry.id, inquiry.lines);

  for (const line of inquiry.lines) {
    const snapshot = line.v2CurrentSnapshotId
      ? await prisma.v2ConfigurationSnapshot.findUnique({ where: { id: line.v2CurrentSnapshotId } })
      : null;
    const cuttingPlan = line.v2CurrentCuttingPlanId
      ? await prisma.v2CuttingLengthPlan.findUnique({ where: { id: line.v2CurrentCuttingPlanId } })
      : null;
    const drumPlan = line.v2CurrentDrumPlanId
      ? await prisma.v2DrumPlan.findUnique({ where: { id: line.v2CurrentDrumPlanId } })
      : null;

    let handoff = null;
    if (drumPlan?.lifecycleStatus === 'CONFIRMED' && line.v2CurrentDrumPlanId) {
      try {
        handoff = await getV2DrumPlanHandoff(inquiry.id, line.id, line.v2CurrentDrumPlanId, actor);
      } catch {
        handoff = null;
      }
    }

    const calculation = await prisma.costingCalculation.findFirst({
      where: { inquiryLineId: line.id, workflowChannel: V2_COSTING_WORKFLOW_CHANNEL },
      orderBy: { createdAt: 'desc' },
    });
    const run = line.costingRunId
      ? await prisma.costingRun.findUnique({ where: { id: line.costingRunId } })
      : null;
    // The calculation saved with the run (same Costing step) tells which engine costed it.
    const runCalculation =
      run && line.costingCalculationId
        ? calculation?.id === line.costingCalculationId
          ? calculation
          : await prisma.costingCalculation.findUnique({ where: { id: line.costingCalculationId }, select: { id: true, outputSnapshot: true } })
        : null;

    const quotationLine = await prisma.commercialQuotationLine.findFirst({
      where: { inquiryLineId: line.id, quotation: { inquiryId: inquiry.id, isCurrent: true, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL } },
      include: { pricingSnapshot: true },
    });

    lines.push({
      lineId: line.id,
      lineNumber: line.lineNumber,
      lineStatus: line.status,
      inquiryLineCostingCalculationId: line.costingCalculationId ?? null,
      materialNumber: line.materialNumber,
      importedCable: { ...(await loadImportedCableCalculationEvidence(line.materialNumber)), ...(pendingHere.has(line.id) ? { usableOnThisQuotation: true } : {}) },
      pendingNewCableMaterialNumber: pendingHere.has(line.id) ? null : lineNewCablePending(line.configurationPayload)?.materialNumber ?? null,
      configurationSnapshot: snapshot
        ? {
            id: snapshot.id,
            snapshotId: snapshot.snapshotId,
            versionNo: snapshot.versionNo,
            validationStatus: snapshot.validationStatus,
            engineeringStatus: snapshot.engineeringStatus,
            bomGovernanceBlocked: snapshot.bomGovernanceBlocked,
            unresolvedBomConflictCount: snapshot.unresolvedBomConflictCount,
            cableMaterialNumber: snapshot.cableMaterialNumber,
            summaryDescription: snapshot.summaryDescription,
            selections: snapshot.selections,
            estimatedDiameterMm: snapshot.estimatedDiameterMm != null ? Number(snapshot.estimatedDiameterMm) : null,
            estimatedWeightKgKm: snapshot.estimatedWeightKgKm != null ? Number(snapshot.estimatedWeightKgKm) : null,
          }
        : null,
      cuttingPlan: cuttingPlan
        ? {
            id: cuttingPlan.id,
            planId: cuttingPlan.planId,
            versionNo: cuttingPlan.versionNo,
            nominalLengthM: cuttingPlan.nominalLengthM != null ? Number(cuttingPlan.nominalLengthM) : null,
          }
        : null,
      drumPlan: drumPlan
        ? {
            id: drumPlan.id,
            planId: drumPlan.planId,
            versionNo: drumPlan.versionNo,
            lifecycleStatus: drumPlan.lifecycleStatus,
            validationStatus: drumPlan.validationStatus,
          }
        : null,
      handoff,
      commercialCuttingLengthM: confirmedCommercialSelection(line).length,
      commercialDrumCode: confirmedCommercialSelection(line).drum,
      costingCalculation: calculation
        ? {
            id: calculation.id,
            calculationNumber: calculation.calculationNumber,
            status: calculation.status,
            workflowChannel: calculation.workflowChannel,
          }
        : null,
      costingRun: run
        ? {
            id: run.id,
            materialCost: run.materialCost,
            manufacturingCost: run.manufacturingCost,
            costingEngine: costingEngineOf(runCalculation?.outputSnapshot),
            costingOutputSnapshot: runCalculation?.outputSnapshot ?? null,
            currency: run.currency,
            costingCalculationId: runCalculation?.id ?? null,
          }
        : null,
      pricingSnapshot: quotationLine?.pricingSnapshot
        ? {
            id: quotationLine.pricingSnapshot.id,
            pricingStatus: quotationLine.pricingSnapshot.pricingStatus,
            finalSellingPrice: quotationLine.pricingSnapshot.finalSellingPrice,
          }
        : null,
      attachments: visibleLineAttachments(actor, line.attachments || []).map((a) => ({
        ...a,
        createdAt: a.createdAt instanceof Date ? a.createdAt.toISOString() : String(a.createdAt),
      })) as InquiryLineAttachmentSummary[],
    });
  }

  return { inquiry, lines };
}

function confirmedCommercialSelection(line: {
  cuttingLengthMeters?: unknown;
  requestedLengthMeters?: unknown;
  drumType?: string | null;
  drumSchedule?: unknown;
}): { length: number | null; drum: string | null } {
  const schedule =
    line.drumSchedule && typeof line.drumSchedule === 'object'
      ? (line.drumSchedule as { rows?: Array<{ drumCode?: string; cuttingLengthM?: number }> })
      : null;
  const row = schedule?.rows?.find(
    (item) => String(item.drumCode || '').trim() && Number(item.cuttingLengthM) > 0
  );
  const candidates = [
    line.cuttingLengthMeters != null ? Number(line.cuttingLengthMeters) : null,
    row?.cuttingLengthM != null ? Number(row.cuttingLengthM) : null,
    line.requestedLengthMeters != null ? Number(line.requestedLengthMeters) : null,
  ];
  const length = candidates.find((value) => value != null && Number.isFinite(value) && value > 0) ?? null;
  const drum = String(line.drumType || row?.drumCode || '').trim() || null;
  return { length, drum };
}

function vipQuotationReadinessOptions(
  inquiry: { commercialMetadata?: unknown },
  decision5Signed: boolean
): QuotationReadinessOptions {
  return {
    decision5Signed,
    vipCatalogFastPath: canCalculateInquiry(inquiry),
  };
}

const VIP_ISSUE_STATUS_LADDER = ['DRAFT', 'SUBMITTED', 'ENGINEERING_REVIEW', 'READY_FOR_COMMERCIAL'] as const;

async function advanceVipInquiryToReadyForCommercial<S extends string>(
  tx: Prisma.TransactionClient,
  inquiry: { id: string; status: S; commercialMetadata?: unknown }
): Promise<S> {
  if (!canCalculateInquiry(inquiry)) return inquiry.status;
  return advanceInquiryAlongIssueLadder(tx, inquiry);
}

/**
 * A version the Technical Office released on the quotation path and Costing finished (Costing done): its path lock
 * says RELEASED and the path left Costing. Released alone is also true while Costing still works on it.
 */
function costingDoneOnTechnicalOfficePath(inquiry: { id: string; commercialMetadata?: unknown }): boolean {
  return flowCostingDone(readFlowLockMeta(inquiry.commercialMetadata, inquiry.id));
}

async function advanceInquiryAlongIssueLadder<S extends string>(
  tx: Prisma.TransactionClient,
  inquiry: { id: string; status: S }
): Promise<S> {
  let status: string = inquiry.status;
  while (status !== 'READY_FOR_COMMERCIAL' && status !== 'QUOTED') {
    const index = VIP_ISSUE_STATUS_LADDER.indexOf(status as (typeof VIP_ISSUE_STATUS_LADDER)[number]);
    if (index < 0 || index >= VIP_ISSUE_STATUS_LADDER.length - 1) break;
    const next = VIP_ISSUE_STATUS_LADDER[index + 1];
    assertV2StatusTransition(status as never, next);
    await tx.commercialInquiry.update({
      where: { id: inquiry.id },
      data: { status: next },
    });
    status = next;
  }
  // Every step is a status of the same enum as the one it started from.
  return status as S;
}

export async function getV2QuotationReadiness(
  inquiryId: string,
  actor: RequestActor,
  stage: 'CREATE_DRAFT' | 'PRICE' | 'READY_FOR_APPROVAL' | 'APPROVE' | 'ISSUE' = 'ISSUE'
) {
  const { inquiry, lines } = await loadLineReadinessInputs(inquiryId, actor);
  const decision5Signed = stage === 'ISSUE' ? (await loadDecision5SignOff()).signed : false;
  return withRejectedPriceWarning(evaluateQuotationReadiness(lines, stage, vipQuotationReadinessOptions(inquiry, decision5Signed)), lines, actor);
}

export async function getV2CurrentQuotation(inquiryId: string, actor: RequestActor) {
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findFirst({
    where: { inquiryId: inquiry.id, isCurrent: true, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } }, inquiry: true },
    orderBy: { versionNo: 'desc' },
  });
  return quotation;
}

/**
 * Item 6: a quotation takes its inquiry version's number (inquiry V3 -> quotation V3). The quotation
 * number of the version it was copied from is kept when that (number, version) pair is free;
 * otherwise a new number is allocated. Issued quotations are never renumbered.
 */
export async function resolveV2QuotationNumberForInquiryVersion(
  inquiry: { versionNo: number; supersedesInquiryId: string | null; inquiryNumber?: string; commercialMetadata?: unknown },
  actor: RequestActor,
  quotationIdentity?: { quotationNumber: string; versionNo: number; supersedesQuotationId: string }
): Promise<{ value: string; versionNo: number; supersedesQuotationId: string | null }> {
  const prisma = requirePrisma();
  const previousQuotation = quotationIdentity
    ? { id: quotationIdentity.supersedesQuotationId, quotationNumber: quotationIdentity.quotationNumber }
    : await findPreviousVersionQuotation(prisma, inquiry.supersedesInquiryId);
  const identity = await continuedQuotationIdentity(prisma, inquiry.versionNo, previousQuotation);
  const supersedesQuotationId = previousQuotation?.id ?? null;
  if (identity.reuseNumber) return { value: identity.reuseNumber, versionNo: identity.versionNo, supersedesQuotationId };
  // Item 6: a Sales quotation's offer carries the quotation's own number (salesQuotationOfferNumber.ts).
  const salesOffer =
    inquiry.inquiryNumber !== undefined
      ? await salesQuotationOfferIdentity(prisma, { inquiryNumber: inquiry.inquiryNumber, versionNo: inquiry.versionNo, commercialMetadata: inquiry.commercialMetadata })
      : null;
  if (salesOffer) return { value: salesOffer.quotationNumber, versionNo: salesOffer.versionNo, supersedesQuotationId };
  const value = (await allocateNextNumber('QUO_COMMERCIAL', actor)).value;
  return { value, versionNo: identity.versionNo, supersedesQuotationId };
}

type QuotationReader = Pick<Prisma.TransactionClient, 'commercialQuotation'>;

/** The quotation of the version this inquiry version was copied from (the current one first). */
async function findPreviousVersionQuotation(db: QuotationReader, supersedesInquiryId: string | null) {
  if (!supersedesInquiryId) return null;
  return db.commercialQuotation.findFirst({
    where: { inquiryId: supersedesInquiryId, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL },
    orderBy: [{ isCurrent: 'desc' }, { versionNo: 'desc' }],
    select: { id: true, quotationNumber: true },
  });
}

/**
 * Item 6 identity: the inquiry version's number, and the previous version's quotation number when that
 * (number, version) pair is free. A previous draft that never got a real number has nothing to continue.
 */
async function continuedQuotationIdentity(
  db: QuotationReader,
  inquiryVersionNo: number | null | undefined,
  previousQuotation: { quotationNumber: string } | null
) {
  const previousNumber = realQuotationNumber(previousQuotation);
  const takenVersionNos = previousNumber
    ? (
        await db.commercialQuotation.findMany({
          where: { quotationNumber: previousNumber },
          select: { versionNo: true },
        })
      ).map((row) => row.versionNo)
    : [];
  return resolveQuotationVersionIdentity({
    inquiryVersionNo,
    previousQuotationNumber: previousNumber,
    takenVersionNos,
  });
}

/**
 * VIP draft offer: Calculate makes the draft quotation without a real number. It carries the placeholder
 * DRAFT-<inquiry id> (unique per inquiry row) and the inquiry version, and links the previous version's quotation.
 */
async function draftQuotationIdentityForInquiry(inquiry: {
  id: string;
  versionNo: number;
  supersedesInquiryId: string | null;
}): Promise<{ value: string; versionNo: number; supersedesQuotationId: string | null }> {
  const previous = await findPreviousVersionQuotation(requirePrisma(), inquiry.supersedesInquiryId);
  return {
    value: draftQuotationPlaceholderNumber(inquiry.id),
    versionNo: resolveQuotationVersionIdentity({ inquiryVersionNo: inquiry.versionNo }).versionNo,
    supersedesQuotationId: previous?.id ?? null,
  };
}

/**
 * "Approve & Send to Sales" on a VIP inquiry reserves the real quotation number on its current draft
 * quotation: the earlier version's number when this version continues one, otherwise the next
 * QUO_COMMERCIAL number. Runs inside the caller's transaction (the hand-off write) and is idempotent:
 * a quotation that already has a real number is returned unchanged.
 */
export async function reserveVipQuotationNumberTx(
  tx: Prisma.TransactionClient,
  inquiry: { id: string; versionNo: number; supersedesInquiryId: string | null }
): Promise<{ quotationId: string; quotationNumber: string; versionNo: number; reserved: boolean } | null> {
  const current = await tx.commercialQuotation.findFirst({
    where: { inquiryId: inquiry.id, isCurrent: true, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL },
    orderBy: { versionNo: 'desc' },
    select: { id: true },
  });
  if (!current) return null;
  // Serialise two hand-offs of the same draft: the second reads the number the first reserved.
  await tx.$queryRaw`SELECT id FROM "CommercialQuotation" WHERE id = ${current.id} FOR UPDATE`;
  const quotation = await tx.commercialQuotation.findUnique({
    where: { id: current.id },
    select: { id: true, quotationNumber: true, versionNo: true, issuedAt: true },
  });
  if (!quotation) return null;
  if (!isDraftQuotationPlaceholder(quotation.quotationNumber)) {
    return { quotationId: quotation.id, quotationNumber: quotation.quotationNumber, versionNo: quotation.versionNo, reserved: false };
  }
  const previous = await findPreviousVersionQuotation(tx, inquiry.supersedesInquiryId);
  const identity = await continuedQuotationIdentity(tx, inquiry.versionNo ?? quotation.versionNo, previous);
  const quotationNumber = identity.reuseNumber ?? (await allocateNextNumberTx(tx, 'QUO_COMMERCIAL')).value;
  const updated = await tx.commercialQuotation.update({
    where: { id: quotation.id },
    data: { quotationNumber, versionNo: identity.versionNo },
    select: { id: true, quotationNumber: true, versionNo: true },
  });
  await tx.commercialPricingSnapshot.updateMany({
    where: { quotationId: quotation.id },
    data: { quotationNumber, versionNo: identity.versionNo },
  });
  return { quotationId: updated.id, quotationNumber: updated.quotationNumber, versionNo: updated.versionNo, reserved: true };
}

export async function createV2QuotationDraft(
  inquiryId: string,
  actor: RequestActor,
  options?: {
    validityDays?: number;
    vipOrchestratorBypassRbac?: boolean;
    quotationIdentity?: { quotationNumber: string; versionNo: number; supersedesQuotationId: string };
    /** VIP Calculate: the draft carries a placeholder; the real number is reserved at "Approve & Send to Sales". */
    draftPlaceholderNumber?: boolean;
  }
) {
  if (!options?.vipOrchestratorBypassRbac) {
    assertCanManageQuotations(actor);
  }
  const { inquiry, lines } = await loadLineReadinessInputs(inquiryId, actor);
  if (!isV2InquiryMetadata(inquiry.commercialMetadata)) {
    throwCode('Inquiry is not a V2 configuration workflow.', 'INVALID_STATE');
  }
  // B3: on a Sales quotation only its Sales owner (or a Sales manager / administrator) creates the offer draft. The
  // automatic VIP / Standard flows call with their bypass and are not asked.
  if (!options?.vipOrchestratorBypassRbac) await assertSalesOfferOwner(inquiry, actor, 'CREATE_DRAFT');
  // A6: no new quotation (offer draft) for an INACTIVE company.
  await assertCustomerActiveForQuoting(requirePrisma(), inquiry.customerMasterId);
  assertSalesRequestNotCancelledByCustomer(inquiry);
  assertVersionPriceable(inquiry);

  const readiness = evaluateQuotationReadiness(lines, 'CREATE_DRAFT');
  if (!readiness.ready) {
    throwCode(readiness.blockingReasons.join('; '), 'QUOTATION_NOT_READY');
  }

  const existing = await getV2CurrentQuotation(inquiry.id, actor);
  if (existing && !isQuotationIssued(existing)) {
    throwCode(
      `Draft quotation ${quotationLogRef(existing)} V${existing.versionNo} already exists.`,
      'CONFLICT'
    );
  }

  const prisma = requirePrisma();
  let allocated = options?.draftPlaceholderNumber
    ? await draftQuotationIdentityForInquiry(inquiry)
    : await resolveV2QuotationNumberForInquiryVersion(inquiry, actor, options?.quotationIdentity);
  const validityDays = options?.validityDays ?? getDefaultQuotationValidityDays();
  const validUntil = calculateValidUntil(new Date(), validityDays);

  let totalMaterialCost = 0;
  const lineCreates: Array<Record<string, unknown>> = [];

  for (const line of inquiry.lines) {
    const readinessLine = lines.find((l) => l.lineId === line.id);
    if (!readinessLine?.configurationSnapshot) {
      const snapshotGate = evaluateMissingSnapshotForCalculation({
        lineNumber: line.lineNumber,
        importedCable: readinessLine?.importedCable || {
          materialNumber: line.materialNumber,
          bomLineCount: 0,
          unresolvedBomConflictCount: 0,
        },
      });
      if (snapshotGate.status === 'BLOCK') {
        throwCode(snapshotGate.message, snapshotGate.code);
      }
    }

    const cfg = readinessLine!.configurationSnapshot;
    let handoff = readinessLine!.handoff;
    if (!handoff && line.v2CurrentDrumPlanId) {
      handoff = await getV2DrumPlanHandoff(inquiry.id, line.id, line.v2CurrentDrumPlanId, actor).catch(() => null);
    }

    const plannedLength =
      handoff?.totalPlannedLengthM ?? Number(line.requestedLengthMeters) ?? 1000;
    assertAuthoritativeCostingWhenClaimed(line, readinessLine!);
    const matCost = Number(readinessLine!.costingRun?.materialCost ?? 0);
    totalMaterialCost += matCost;

    lineCreates.push({
      lineNumber: line.lineNumber,
      inquiryLineId: line.id,
      materialNumber: cfg?.cableMaterialNumber || line.materialNumber,
      itemDescription: line.cableDescription,
      ...offerLineQuantity(plannedLength),
      lengthMeters: plannedLength,
      plannedLengthM: handoff ? handoff.totalPlannedLengthM : null,
      customerCableCode: line.customerCode,
      cuttingLengthMeters:
        readinessLine!.cuttingPlan?.nominalLengthM ??
        handoff?.lines?.[0]?.cuttingLengthM ??
        line.cuttingLengthMeters,
      numberOfCuts: handoff?.lines?.length ?? null,
      drumCount: handoff?.lines?.length ?? null,
      drumType: line.drumType || confirmedCommercialSelection(line).drum || handoff?.lines?.[0]?.drumCode || null,
      drumQuantity: line.requestedQuantity != null ? Number(line.requestedQuantity) : 1,
      drumLengthMeters: confirmedCommercialSelection(line).length ?? (line.cuttingLengthMeters != null ? Number(line.cuttingLengthMeters) : null),
      costingRunId: line.costingRunId,
      costingCalculationId: readinessLine!.costingCalculation?.id ?? line.costingCalculationId,
      materialCost: matCost > 0 ? matCost : null,
      materialCostCurrency: line.materialCostCurrency || inquiry.currency,
      commercialStatus: matCost > 0 ? 'MATERIAL_COST_AVAILABLE' : 'MATERIAL_COST_NOT_READY',
      workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
      v2ConfigurationSnapshotId: cfg?.id ?? null,
      v2ConfigurationSnapshotIdString: cfg?.snapshotId ?? null,
      v2CuttingLengthPlanId: readinessLine!.cuttingPlan?.id,
      v2CuttingLengthPlanIdString: readinessLine!.cuttingPlan?.planId,
      v2DrumPlanId: handoff?.drumPlanId ?? line.v2CurrentDrumPlanId,
      v2DrumPlanVersionNo: handoff?.drumPlanVersionNo,
      v2DrumPlanIdString: handoff?.drumPlanIdString,
      technicalSummarySnapshot: asJson(
        handoff && cfg
          ? buildTechnicalSummarySnapshot({
              configurationSnapshot: cfg,
              handoff,
              cuttingPlan: readinessLine!.cuttingPlan,
            })
          : {
              cableMaterialNumber: cfg?.cableMaterialNumber || line.materialNumber,
              configurationSnapshotId: cfg?.id ?? null,
              configurationSnapshotIdString: cfg?.snapshotId ?? null,
              engineeringAuthority: cfg ? 'V2_CONFIGURATION_SNAPSHOT' : 'IMPORTED_CABLE_MASTER',
            }
      ),
      drumPlanLinesSnapshot: handoff?.lines ? asJson(handoff.lines) : undefined,
      lineageSnapshot:
        handoff && readinessLine!.costingCalculation && readinessLine!.costingRun
          ? asJson(
              buildLineageSnapshot({
                configurationSnapshot: cfg,
                cuttingPlan: readinessLine!.cuttingPlan,
                handoff,
                costingCalculation: readinessLine!.costingCalculation!,
                costingRun: readinessLine!.costingRun!,
              })
            )
          : undefined,
      notes: line.notes,
      ...keptTermsData(inquiry.commercialMetadata, line.id),
    });
  }

  const createDraft = () => prisma.$transaction(async (tx) => {
    // A Sales quotation sent back to Costing at the same moment gets no draft: the path is read again under its lock.
    if (salesPricingApprovalApplies(inquiry)) {
      await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
      const now = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { commercialMetadata: true } });
      assertVersionPriceable({ ...inquiry, commercialMetadata: now.commercialMetadata });
    }
    return tx.commercialQuotation.create({
    data: {
      quotationNumber: allocated.value,
      inquiryId: inquiry.id,
      customerId: inquiry.customerId,
      customerMasterId: inquiry.customerMasterId,
      customerName: inquiry.customerName,
      contactPerson: inquiry.contactPerson,
      versionNo: allocated.versionNo,
      isCurrent: true,
      supersedesQuotationId: allocated.supersedesQuotationId ?? undefined,
      // Pre-issue V2 quotations stay OPEN until issued (SUBMITTED) or decided (ACCEPTED / REJECTED).
      status: 'OPEN',
      workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
      currency: inquiry.currency,
      incoterms: inquiry.incoterms,
      paymentTerms: inquiry.paymentTerms,
      deliveryTerms: inquiry.deliveryTerms,
      validUntil,
      validityDays,
      inquiryVersionNo: inquiry.versionNo,
      inquirySnapshot: asJson(buildInquiryHeaderSnapshot(inquiry)),
      materialCostTotal: totalMaterialCost,
      ...keptTermsData(inquiry.commercialMetadata),
      commercialPricingStatus: 'NOT_CONFIGURED',
      technicalOfferStatus: 'NOT_READY',
      commercialOfferStatus: 'NOT_READY',
      quotationOwner: actor.name || actor.email || 'Sales',
      createdBy: actor.name || actor.email || 'user',
      lines: { create: lineCreates as Prisma.CommercialQuotationLineCreateWithoutQuotationInput[] },
    },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, inquiry: true },
    });
  }, { timeout: 20_000 });
  const isUniqueClash = (err: unknown) => (err as { code?: string })?.code === 'P2002';
  const quotation = await createDraft()
    .catch(async (err: unknown) => {
      // Item 6: two versions of one Sales quotation priced at once read the same free offer version under the
      // quotation's number. The one that lost takes the next free version, once.
      if (!isUniqueClash(err) || options?.draftPlaceholderNumber || !isSalesQuotationRecord(inquiry.commercialMetadata)) throw err;
      // A draft this inquiry version got meanwhile is the conflict below, not a reason to make a second one.
      const draftNow = await prisma.commercialQuotation.findFirst({
        where: { inquiryId: inquiry.id, isCurrent: true, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL, issuedAt: null },
        select: { id: true },
      });
      if (draftNow) throw err;
      allocated = await resolveV2QuotationNumberForInquiryVersion(inquiry, actor, options?.quotationIdentity);
      return createDraft();
    })
    .catch((err: unknown) => {
      // Two drafts for the same inquiry version at once: the (quotationNumber, versionNo) key refuses the second.
      if (isUniqueClash(err)) {
        throwCode('A quotation for this inquiry version was just created. Reload to see it.', 'CONFLICT');
      }
      throw err;
    });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: 'CREATE',
    newValue: {
      workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
      inquiryNumber: inquiry.inquiryNumber,
      lineCount: lineCreates.length,
    },
    message: `Created V2 quotation draft ${quotationLogRef(quotation)} from ${inquiry.inquiryNumber}`,
  });

  return quotation;
}

/**
 * The margin and discount this Price uses: the ones just sent (checked), else the ones saved on the quotation. Only a
 * quotation Sales made takes them; an Eland (VIP) quotation is priced by its pricing rules alone.
 */
function salesTermsToPriceWith(
  quotation: { salesMarginPercent?: unknown; salesDiscountPercent?: unknown; lines: Array<{ id: string; lineNumber: number; salesMarginPercent?: unknown; salesDiscountPercent?: unknown }> },
  salesPrice: boolean,
  sent: unknown
): SalesPriceTerms {
  if (!salesPrice) {
    if (sent !== undefined) throwCode('Margin and discount are entered on quotations Sales made only.', 'VALIDATION_FAILED');
    return { ...NO_TERMS, lines: [] };
  }
  if (sent === undefined) return { ...storedTerms(quotation), lines: quotation.lines.map((l) => ({ lineId: l.id, ...storedTerms(l) })) };
  const parsed = parseSalesPriceTerms(sent, quotation.lines);
  if ('error' in parsed) throwCode(parsed.error, 'VALIDATION_FAILED');
  return parsed.terms;
}

export async function persistV2QuotationPricing(
  inquiryId: string,
  actor: RequestActor,
  options?: {
    requestedDiscountPercentage?: number;
    /** The margin and discount Sales entered, as sent (checked here); replaces what was saved. Left out: the saved ones stay. */
    terms?: unknown;
    vipOrchestratorBypassRbac?: boolean;
    vipCalculateSnapshot?: VipCalculateSnapshot;
  }
) {
  if (!options?.vipOrchestratorBypassRbac) {
    assertCanManageQuotations(actor);
  }
  const quotation = await getV2CurrentQuotation(inquiryId, actor);
  if (!quotation) throwCode('No V2 quotation found for inquiry.', 'NOT_FOUND');
  if (isQuotationIssued(quotation)) {
    throwCode('Issued quotations are immutable.', 'BUSINESS_RULE_REQUIRED');
  }

  const { lines: readinessLines, inquiry } = await loadLineReadinessInputs(inquiryId, actor);
  // B3: on a Sales quotation only its Sales owner (or a Sales manager / administrator) prices it (Price and Price
  // again). The automatic VIP / Standard flows call with their bypass and are not asked.
  if (!options?.vipOrchestratorBypassRbac) await assertSalesOfferOwner(inquiry, actor, 'PRICE');
  // Sales quotation: a commercially approved offer is never priced again (as the legacy Price), and every write
  // waits for one locked write phase. Eland (VIP) keeps its Price as it was.
  const salesPrice = salesPricingApprovalApplies(inquiry);
  const frozen = salesPrice ? salesPriceRefusal(quotation) : null;
  if (frozen) throwCode(frozen.message, frozen.code);
  const terms = salesTermsToPriceWith(quotation, salesPrice, options?.terms);
  assertSalesRequestNotCancelledByCustomer(inquiry);
  // Technical Office path: priced only once released and costed (Costing done), as Create draft, Approve and Issue.
  assertVersionPriceable(inquiry);
  const readiness = evaluateQuotationReadiness(readinessLines, 'PRICE', {
    ...vipQuotationReadinessOptions(inquiry, false),
    allowPartialQuotation: true,
  });
  if (!readiness.ready) {
    throwCode(readiness.blockingReasons.join('; '), 'QUOTATION_NOT_READY');
  }

  const prisma = requirePrisma();
  const pricingRules = await prisma.commercialPricingRule.findMany({
    where: { isCurrent: true, workflowStatus: 'APPROVED' },
  });
  const storedRules = pricingRules.map(toStoredPricingRule);

  let totalSelling = 0;
  let totalMaterialCost = 0;
  let hasApprovalRequired = false;
  // Owner decision 24 Dec: a Sales price within the limits, with no alarm a manager decides on, is issued by Sales itself.
  // The automatic flows' own Price (their bypass) keeps waiting for a manager.
  let withinLimits = salesPrice && !options?.vipOrchestratorBypassRbac;
  // Sales quotation: a new price clears the earlier approval. Eland (VIP) keeps it, as before.
  const repriceClears = approvalClearedOnReprice(inquiry);
  // Sales quotation: the writes run later, in the locked write phase. Eland (VIP) writes as it prices, as before.
  const deferredWrites: Array<(db: Prisma.TransactionClient) => Promise<unknown>> = [];
  const write = async (run: (db: Prisma.TransactionClient) => Promise<unknown>) => {
    if (salesPrice) deferredWrites.push(run);
    else await run(prisma);
  };

  for (const line of quotation.lines) {
    const readinessLine = readinessLines.find((r) => r.lineId === line.inquiryLineId);
    const freshCost = readinessLine?.costingRun?.materialCost != null
      ? Number(readinessLine.costingRun.materialCost)
      : Number(line.materialCost ?? 0);
    const matCost = freshCost > 0 ? freshCost : Number(line.materialCost ?? 0);
    const pricedFromRun = Boolean(readinessLine?.costingRun || line.costingRunId);
    if (matCost <= 0 && !pricedFromRun) {
      throwCode(`Line ${line.lineNumber} has no material cost.`, 'PRICE_NOT_READY');
    }
    totalMaterialCost += matCost > 0 ? matCost : 0;
    // Owner decision (OneFlow): the price is built on materials + drums with the overheads when the CostSheet engine
    // costed the line (the run's manufacturingCost); other runs keep their material cost as the base. The snapshot and
    // the line keep recording the material cost, as before. Freight that costing included goes on top of the price
    // after the margin and the discount (OneFlow: grand price = price + ship); the financial offer adds nothing for
    // that shipment group, so the offer carries it once.
    const runBase = readinessLine?.costingRun ? salesPriceCostBase(readinessLine.costingRun, quotation.currency) : null;
    const costBase = runBase?.basis === 'COSTSHEET_COST' ? runBase.cost : matCost;
    // The costing calculation this price used (the run's own when priced from a run): the financial offer reads it to
    // know which shipment groups' freight is already in the price.
    // Without a run: the calculation the line's material cost came from (the inquiry line's own), else none.
    const pricedCalculationId = pricedCostingCalculationId({
      pricedFromRun: Boolean(readinessLine?.costingRun),
      runCostingCalculationId: readinessLine?.costingRun?.costingCalculationId,
      lineCostingCalculationId: readinessLine?.inquiryLineCostingCalculationId,
    });

    const customerId = quotation.customerMasterId || quotation.customerId;
    const context = await loadPricingResolutionContext(customerId, line.materialNumber);
    const ownTerms = terms.lines.find((t) => t.lineId === line.id) ?? NO_TERMS;
    const lineTerms = termsForLine(terms, ownTerms);
    const priced = calculateCommercialSellingPrice(
      {
        materialCost: costBase,
        currency: quotation.currency,
        materialNumber: line.materialNumber || undefined,
        customerId,
        customerGroupId: context.customerGroupId,
        cableFamily: context.cableFamily,
        pricingDate: new Date(),
        // The length is the line's total over every drum; the price per km is over those metres.
        quantity: 1,
        lengthMeters: Number(line.plannedLengthM ?? line.lengthMeters),
        // A Sales quotation takes the saved margin and discount only, so the screen always shows what the price used.
        requestedDiscountPercentage: salesPrice ? lineTerms.discountPercent ?? undefined : options?.requestedDiscountPercentage,
        enteredMarginPercentage: lineTerms.marginPercent,
        exactCurrency: !salesPrice,
      },
      { approvedPricingRules: storedRules }
    );
    // Freight the costing included goes on top; its insurance part is worked out on this final price (OneFlow).
    const freight = runBase?.basis === 'COSTSHEET_COST' && priced.success ? freightForPrice(runBase, priced.finalSellingPriceExact || priced.finalSellingPrice) : 0;
    // The amount it added is recorded (freightAtCost) for the Sales offer's "Incl. freight at cost".
    const { result, freightAtCost } = priced.success ? priceWithFreightOnTop(priced, freight) : { result: priced, freightAtCost: null };

    if (!result.success || result.finalSellingPrice == null || result.baseSellingPrice == null) {
      throwCode(
        `Pricing blocked for line ${line.lineNumber}: ${result.blockingReasons.join('; ')}`,
        result.errorCode || 'PRICING_NOT_CONFIGURED'
      );
    }
    if (result.approvalRequired) hasApprovalRequired = true;
    totalSelling += result.finalSellingPrice;

    const inqLine = line.inquiryLineId
      ? await prisma.commercialInquiryLine.findUnique({
          where: { id: line.inquiryLineId },
          select: { drumType: true, cuttingLengthMeters: true, requestedQuantity: true, alarmCodes: true },
        })
      : null;
    // D12: this line's cost-side alarms (Costing done, src/domain/pricingAlarms.ts) merged with the engine's own
    // price-side alarms (ZERO_MATERIAL_COST, ZERO_SELLING_PRICE, FALLBACK_0PCT_MARGIN) from this Price.
    const lineAlarmCodes = mergeAlarmCodes(asAlarmCodeArray(inqLine?.alarmCodes), result.alarms);
    if (result.approvalRequired || alarmNeedsManager(lineAlarmCodes)) withinLimits = false;

    await write((db) => db.commercialPricingSnapshot.upsert({
      where: { quotationLineId: line.id },
      create: {
        quotationId: quotation.id,
        quotationLineId: line.id,
        quotationNumber: quotation.quotationNumber,
        versionNo: quotation.versionNo,
        materialNumber: line.materialNumber || 'UNMAPPED',
        costingRunId: readinessLine?.costingRun?.id || line.costingRunId,
        v2CostingCalculationId: pricedCalculationId,
        drumPlanId: readinessLine?.handoff?.drumPlanId ?? line.v2DrumPlanId,
        materialCost: matCost,
        currency: result.currency,
        pricingRuleId: result.pricingRuleId || null,
        pricingRuleRevision: result.pricingRuleRevision || 1,
        pricingRuleType: result.pricingRuleType || 'GROSS_MARGIN',
        pricingRuleScope: result.pricingRuleScope as never,
        percentageValue: result.percentageValueExact || result.percentageValue || 0,
        resolutionReason: result.resolutionReason || null,
        baseSellingPrice: result.baseSellingPriceExact || result.baseSellingPrice,
        discountPercentage: result.discountPercentage || 0,
        discountAmount: result.discountAmount || 0,
        finalSellingPrice: result.finalSellingPriceExact || result.finalSellingPrice,
        unitSellingPrice: result.unitSellingPrice ?? result.finalSellingPrice,
        pricingStatus: result.approvalRequired ? 'PRICING_APPROVAL_REQUIRED' : 'PRICING_CALCULATED',
        approvalRequired: result.approvalRequired,
        approvalReason: result.approvalReason,
        alarmCodes: lineAlarmCodes as unknown as Prisma.InputJsonValue,
        ...pricingSnapshotFreightAtCostData(freightAtCost),
      },
      update: {
        materialCost: matCost,
        costingRunId: readinessLine?.costingRun?.id || line.costingRunId,
        v2CostingCalculationId: pricedCalculationId,
        drumPlanId: readinessLine?.handoff?.drumPlanId ?? line.v2DrumPlanId,
        pricingRuleId: result.pricingRuleId || null,
        pricingRuleRevision: result.pricingRuleRevision || 1,
        pricingRuleType: result.pricingRuleType || 'GROSS_MARGIN',
        pricingRuleScope: result.pricingRuleScope as never,
        percentageValue: result.percentageValueExact || result.percentageValue || 0,
        resolutionReason: result.resolutionReason || null,
        baseSellingPrice: result.baseSellingPriceExact || result.baseSellingPrice,
        discountPercentage: result.discountPercentage || 0,
        discountAmount: result.discountAmount || 0,
        finalSellingPrice: result.finalSellingPriceExact || result.finalSellingPrice,
        unitSellingPrice: result.unitSellingPrice ?? result.finalSellingPrice,
        pricingStatus: result.approvalRequired ? 'PRICING_APPROVAL_REQUIRED' : 'PRICING_CALCULATED',
        approvalRequired: result.approvalRequired,
        approvalReason: result.approvalReason,
        alarmCodes: lineAlarmCodes as unknown as Prisma.InputJsonValue,
        ...pricingSnapshotFreightAtCostData(freightAtCost),
        ...repriceClears.lineSnapshot,
      },
    }));

    await write((db) => db.commercialQuotationLine.update({
      where: { id: line.id },
      data: {
        materialCost: matCost,
        costingRunId: readinessLine?.costingRun?.id || line.costingRunId,
        costingCalculationId: readinessLine?.costingCalculation?.id || line.costingCalculationId,
        sellingPrice: result.finalSellingPrice,
        commercialStatus: result.approvalRequired ? 'PRICING_APPROVAL_REQUIRED' : 'PRICING_CALCULATED',
        ...offerLineQuantity(line.plannedLengthM ?? line.lengthMeters),
        alarmCodes: lineAlarmCodes as unknown as Prisma.InputJsonValue,
        ...(options?.terms !== undefined && salesPrice ? { salesMarginPercent: ownTerms.marginPercent, salesDiscountPercent: ownTerms.discountPercent } : {}),
        ...(inqLine?.drumType ? { drumType: inqLine.drumType } : {}),
        ...(inqLine?.cuttingLengthMeters ? { cuttingLengthMeters: inqLine.cuttingLengthMeters } : {}),
        ...(inqLine?.requestedQuantity ? { drumQuantity: inqLine.requestedQuantity } : {}),
      },
    }));
  }

  /** The header write; `source` is the row whose commercialOfferSnapshot it extends (the locked one for Sales). */
  const writeHeader = async (db: Prisma.TransactionClient, source: { commercialOfferSnapshot: Prisma.JsonValue | null }) => {
    // A Sales quotation records who priced it: that person does not approve the pricing (owner decision 18 Dec).
    const pricedBySnapshot = options?.vipCalculateSnapshot ? null : withSalesPricedBy(inquiry, source.commercialOfferSnapshot, actor, new Date(), withinLimits);
    // The VAT rate this price is made with stays on the quotation.
    if (salesPrice) await stampQuotationVat(db, inquiry.id);
    const updated = await db.commercialQuotation.update({
      where: { id: quotation.id },
      data: {
        ...(pricedBySnapshot ? { commercialOfferSnapshot: asJson(pricedBySnapshot) } : {}),
        currency: inquiry.currency,
        incoterms: inquiry.incoterms,
        paymentTerms: inquiry.paymentTerms,
        deliveryTerms: inquiry.deliveryTerms,
        inquiryVersionNo: inquiry.versionNo,
        inquirySnapshot: asJson(buildInquiryHeaderSnapshot(inquiry)),
        sellingPrice: totalSelling,
        materialCostTotal: totalMaterialCost,
        commercialPricingStatus: hasApprovalRequired ? 'PRICING_APPROVAL_REQUIRED' : 'PRICING_CALCULATED',
        commercialOfferStatus: 'READY',
        ...(options?.terms !== undefined && salesPrice ? { salesMarginPercent: terms.marginPercent, salesDiscountPercent: terms.discountPercent } : {}),
        // Sales quotation: a new price is a new pricing, approved again before Issue. Eland (VIP) keeps its approval.
        ...repriceClears.quotation,
        // The reason written for the earlier price's alarms goes too: the new price is approved with its own.
        ...(salesPrice ? { pricingAlarmApprovalReason: null, pricingAlarmApprovedCodes: Prisma.DbNull } : {}),
        ...(options?.vipCalculateSnapshot
          ? {
              commercialOfferSnapshot: asJson({
                ...(typeof source.commercialOfferSnapshot === 'object' && source.commercialOfferSnapshot
                  ? (source.commercialOfferSnapshot as Record<string, unknown>)
                  : {}),
                vipCalculateSnapshot: options.vipCalculateSnapshot,
                optionalComponents: options.vipCalculateSnapshot.optionalComponents,
                optionalWarnings: options.vipCalculateSnapshot.warnings,
              }),
            }
          : {}),
      },
      include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
    });
    return { updated, pricedBySnapshot };
  };

  // Sales quotation: one transaction on the locked row. An approval, a commercial approval or an Issue that committed
  // while this Price computed wins (409), so a Price never lands on a price that was approved meanwhile.
  const { updated, pricedBySnapshot } = salesPrice
    ? await prisma.$transaction(async (tx) => {
        // B3: the Sales owner again, through this transaction (a Change owner meanwhile wins); not for the VIP bypass.
        const locked = await lockQuotationForSalesPrice(tx, quotation, options?.vipOrchestratorBypassRbac ? null : { inquiry, actor });
        for (const run of deferredWrites) await run(tx);
        return writeHeader(tx, locked);
      }, { timeout: 20_000 })
    : await writeHeader(prisma, quotation);

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: 'PRICE',
    newValue: { sellingPrice: totalSelling, commercialPricingStatus: updated.commercialPricingStatus },
    message: `Priced V2 quotation ${quotationLogRef(quotation)}`,
  });

  // Within the limits: the price is confirmed now and the offer can be issued. When something else is still missing (the
  // technical offer) the price stays and Sales confirms it on the Approve pricing step.
  if (withinLimits) {
    try {
      return await approveV2Quotation(inquiryId, actor);
    } catch (err) {
      console.warn('[sales-pricing] price saved, not confirmed yet', (err as Error).message);
      return updated;
    }
  }

  // The region's Sales managers hear once, when the offer starts waiting for them, not on every re-price.
  const startsWaiting =
    pricingStartsWaitingForApproval(quotation.commercialPricingStatus, updated.commercialPricingStatus) || Boolean(readSalesPricedBy(quotation.commercialOfferSnapshot)?.withinLimits);
  if (pricedBySnapshot && startsWaiting) {
    await notifySalesPricingWaiting({
      inquiryId: inquiry.id,
      label: `${inquiry.inquiryNumber} V${inquiry.versionNo ?? 1}`,
      customerName: inquiry.customerName,
      actor,
    });
  }

  return updated;
}

/** A version the customer replaced is closed for Sales: no pricing approval or issue on it. */
function assertSalesRequestNotCancelledByCustomer(inquiry: { salesOutcome?: string | null }) {
  if (inquiry.salesOutcome === SALES_OUTCOME_CANCELLED_BY_CUSTOMER) {
    throwCode(
      'The customer cancelled this request and made a new version. Sales gets the new version when the customer approves and sends it.',
      'CONFLICT'
    );
  }
}

/** Why this person's role does not approve quotations, or null when it does. */
function approvalRoleRefusal(actor: RequestActor): unknown {
  try {
    assertCanApproveQuotation(actor);
    return null;
  } catch (err) {
    return err;
  }
}

export async function approveV2Quotation(
  inquiryId: string,
  actor: RequestActor,
  options?: { alarmApprovalReason?: string }
) {
  // Within the limits (Sales quotation) whoever may price the offer confirms it, without the role that approves.
  const roleRefusal = approvalRoleRefusal(actor);
  if (roleRefusal && actor.userType === 'customer') throw roleRefusal;
  const scoped = await loadV2InquiryScoped(inquiryId, actor);
  assertSalesRequestNotCancelledByCustomer(scoped);
  assertVersionPriceable(scoped);
  const quotation = await getV2CurrentQuotation(inquiryId, actor);
  if (!quotation) throwCode('No V2 quotation found.', 'NOT_FOUND');
  if (isQuotationIssued(quotation)) throwCode('Issued quotations are immutable.', 'BUSINESS_RULE_REQUIRED');
  await assertNotCostedPerDrum(requirePrisma(), scoped);
  // Sales quotation above the limits: never the owner or whoever priced it; a Sales manager approves. Eland (VIP) keeps its approval.
  if (roleRefusal && (await salesPricingApprovalFor(scoped.id, quotation, actor)).managerNeeded !== false) throw roleRefusal;
  const pricingRule = await assertCanApproveSalesPricing(scoped.id, quotation, actor);
  const withinLimits = pricingRule.managerNeeded === false;
  const alreadyApproved = Boolean(quotation.quotationApprovedAt);

  // rc7: a mapped line's Cable Master TDS is its technical offer — attach it before the readiness check.
  await attachMissingLineTds(inquiryId, actor).catch(() => []);
  const { inquiry, lines: readinessLines } = await loadLineReadinessInputs(inquiryId, actor);
  const readiness = evaluateQuotationReadiness(readinessLines, 'APPROVE', vipQuotationReadinessOptions(inquiry, false));
  if (!readiness.ready) {
    throwCode(readiness.blockingReasons.join('; '), 'QUOTATION_NOT_READY');
  }

  // D12: on an internal/Sales quotation, approving pricing that carries an approval-required alarm needs a reason
  // (at least 10 characters); the reason, the approver/time (above) and the approved lines/codes are stored with
  // this same approval. Eland (VIP) is not covered (pricingRule.applies is false for it).
  const approvalRequiredSnapshot = pricingRule.applies
    ? approvalRequiredLineSnapshot(quotation.lines.map((l) => ({ id: l.id, alarmCodes: (l as { alarmCodes?: unknown }).alarmCodes })))
    : [];
  const alarmApprovalReason = options?.alarmApprovalReason?.trim() || '';
  if (approvalRequiredSnapshot.length > 0 && alarmApprovalReason.length < 10) {
    // A line that can never be issued as it is: say what to fix, not that a reason is missing.
    const blocked = quotation.lines.find((l) => hasHardBlockAlarm(asAlarmCodeArray((l as { alarmCodes?: unknown }).alarmCodes)));
    if (blocked) {
      const codes = asAlarmCodeArray((blocked as { alarmCodes?: unknown }).alarmCodes).filter(isPricingAlarmHardBlock);
      throwCode(`Fix line ${blocked.lineNumber} first: ${codes.map(pricingAlarmLabel).join(' ')}`, 'BUSINESS_RULE_REQUIRED');
    }
    throwCode('A reason of at least 10 characters is required to approve pricing with alarms.', 'BUSINESS_RULE_REQUIRED');
  }

  const prisma = requirePrisma();
  const approvedAt = new Date();
  // One transaction on the locked quotation row: a Price that lands between the check above and these writes either
  // waits for the approval or is seen here, so the rule is checked again on what is approved.
  const updated = await prisma.$transaction(async (tx) => {
    const locked = await lockQuotationForApproval(tx, quotation.id);
    if (!locked) throwCode('No V2 quotation found.', 'NOT_FOUND');
    if (isQuotationIssued(locked)) throwCode('Issued quotations are immutable.', 'BUSINESS_RULE_REQUIRED');
    if (!sameSellingPrice(locked.sellingPrice, quotation.sellingPrice)) {
      throwCode('The pricing changed while you were approving. Reload and check the new price.', 'CONFLICT');
    }
    // Re-checked through the transaction on the locked row; Eland (VIP) is not covered, so nothing to re-check.
    if (pricingRule.applies) await assertCanApproveSalesPricing(scoped.id, locked, actor, tx);
    if (withinLimits && salesPriceNeedsManager(locked)) throwCode('The pricing changed meanwhile. Reload and check the new price.', 'CONFLICT');
    // D12: recomputed on the locked row, not the pre-lock read, so a re-cost that lands between them is what is
    // actually approved and stored (never a stale, already-superseded alarm set).
    const lockedAlarmSnapshot = pricingRule.applies
      ? approvalRequiredLineSnapshot(locked.lines.map((l) => ({ id: l.id, alarmCodes: (l as { alarmCodes?: unknown }).alarmCodes })))
      : [];
    if (lockedAlarmSnapshot.length > 0 && alarmApprovalReason.length < 10) {
      throwCode('A reason of at least 10 characters is required to approve pricing with alarms.', 'BUSINESS_RULE_REQUIRED');
    }
    for (const line of locked.lines) {
      if (line.pricingSnapshot) {
        await tx.commercialPricingSnapshot.update({
          where: { id: line.pricingSnapshot.id },
          data: {
            pricingStatus: 'PRICING_APPROVED',
            approvalRequired: false,
            approvedBy: actor.name || actor.email || 'approver',
            approvedAt: new Date(),
          },
        });
      }
      await tx.commercialQuotationLine.update({
        where: { id: line.id },
        data: { commercialStatus: 'PRICING_APPROVED' },
      });
    }
    return tx.commercialQuotation.update({
      where: { id: locked.id },
      data: {
        commercialPricingStatus: 'PRICING_APPROVED',
        quotationApprovedBy: `${actor.name || actor.email || 'approver'}${withinLimits ? ' (within the limits)' : ''}`,
        quotationApprovedAt: approvedAt,
        technicalOfferStatus: 'READY',
        commercialOfferStatus: 'READY',
        pricingAlarmApprovalReason: lockedAlarmSnapshot.length > 0 ? alarmApprovalReason : null,
        // One { lineId, codes } entry per line that needs approval — matched line by line at Issue, never as one
        // merged set of codes (see alarmApprovalMatches).
        pricingAlarmApprovedCodes: asJson(lockedAlarmSnapshot),
      },
      include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
    });
  }, { timeout: 20_000 });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: 'APPROVE_QUOTATION',
    newValue: { quotationApprovedAt: approvedAt.toISOString(), ...(withinLimits ? { withinLimits } : {}) },
    message: withinLimits
      ? `Price of V2 quotation ${quotationLogRef(quotation)} is within the limits: no Sales manager approval needed`
      : `Approved V2 quotation ${quotationLogRef(quotation)} for issue`,
  });

  try {
    const { syncStandardWorkflowAfterApprove } = await import('./standardWorkflowOrchestrator');
    await syncStandardWorkflowAfterApprove(inquiryId, actor);
  } catch (err) {
    console.warn('[standard-workflow] approve sync skipped', err);
  }

  // A Sales quotation: its owner hears that the offer can be issued (Eland (VIP) keeps its notices as they were).
  if (pricingRule.applies && !withinLimits && !alreadyApproved) {
    await notifySalesPricingApproved({ inquiryId: inquiry.id, label: `${inquiry.inquiryNumber} V${inquiry.versionNo ?? 1}`, customerName: inquiry.customerName, actor });
  }

  return updated;
}

function metaRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}


async function buildIssuedOfferForQuotation(
  prisma: ReturnType<typeof requirePrisma>,
  inquiry: {
    id: string;
    inquiryNumber?: string | null;
    inquiryDate?: Date | null;
    incoterms?: string | null;
    paymentTerms?: string | null;
    deliveryTerms?: string | null;
    customerName: string;
    contactPerson: string | null;
    customerReference: string | null;
    commercialMetadata: unknown;
    salesAgent?: string | null;
    quotationOwner?: string | null;
    status: string;
    marketRegion?: string | null;
    lines?: Array<{
      id: string;
      cableTolerancePercent?: unknown;
      configurationPayload?: unknown;
      lineNumber?: number;
      requestedQuantity?: unknown;
      requestedLengthMeters?: unknown;
      cuttingLengthMeters?: unknown;
      drumSchedule?: unknown;
      drumType?: unknown;
      commercialLineTotal?: unknown;
      materialCost?: unknown;
      materialNumber?: string | null;
    }>;
  },
  quotation: {
    id: string;
    inquiryId: string;
    quotationNumber: string;
    versionNo: number;
    currency: string;
    createdAt?: Date | null;
    validUntil?: Date | null;
    validityDays?: number | null;
    incoterms?: string | null;
    shipTo?: string | null;
    paymentTerms?: string | null;
    deliveryTerms?: string | null;
    quotationOwner?: string | null;
    sellingPrice?: unknown;
    lines: Array<{
      lineNumber: number;
      itemDescription: string;
      quantity: unknown;
      quantityUom: string | null;
      lengthMeters: unknown;
      plannedLengthM?: unknown;
      materialNumber?: string | null;
      costingCalculationId?: string | null;
      sellingPrice?: unknown;
      pricingSnapshot?: { unitSellingPrice?: unknown; finalSellingPrice?: unknown; v2CostingCalculationId?: string | null } | null;
      inquiryLineId?: string | null;
      drumQuantity?: unknown;
      drumLengthMeters?: unknown;
      cuttingLengthMeters?: unknown;
    }>;
  },
  issuedAt: Date
) {
  const meta = metaRecord(inquiry.commercialMetadata);
  const { incoterms: resolvedIncoterms, destination: cleanDest } =
    resolveOfferIncotermAndDestination({
      quotationIncoterms: quotation.incoterms,
      inquiryIncoterms: inquiry.incoterms,
      metaIncoterms: typeof meta.incoterms === 'string' ? meta.incoterms : null,
      quotationShipTo: quotation.shipTo,
      metaDestination: typeof meta.deliveryDestination === 'string' ? meta.deliveryDestination : null,
      inquiryDeliveryTerms: quotation.deliveryTerms ?? inquiry.deliveryTerms,
    });

  const customerRef =
    inquiry.customerReference ||
    (typeof meta.customerReference === 'string' && meta.customerReference.trim()) ||
    inquiry.inquiryNumber ||
    null;

  const customerCountry =
    (typeof meta.customerCountry === 'string' && meta.customerCountry.trim()) ||
    null;

  const offer = await prisma.financialOfferSnapshot.findFirst({
    where: { inquiryId: inquiry.id, isCurrent: true },
    select: {
      id: true,
      productsTotal: true,
      shipmentTotal: true,
      inquiryTotal: true,
      // Which groups' freight is inside the cable prices (the freight row then names it instead of 0.00).
      warningsJson: true,
      shipmentLines: { select: { shipmentGroupId: true, shipmentCostSnapshotId: true, groupTotal: true, typeLines: { select: { containerQuantity: true } } } },
    },
  });
  const calcIds = quotation.lines.map((line) => line.costingCalculationId).filter((id): id is string => Boolean(id));
  const calculations = calcIds.length
    ? await prisma.costingCalculation.findMany({
        where: { id: { in: calcIds } },
        select: { id: true, outputSnapshot: true },
      })
    : [];
  const weightByCalc = new Map(calculations.map((row) => [row.id, conductorWeightsFromCostingOutput(row.outputSnapshot)]));

  // Owner decision 2: the tolerance test, the clause and the per-line labels read the inquiry line that each
  // quotation line prints (by its link, else by line number); a quotation line with no inquiry line gets no label.
  const toleranceLineFor = (line: { inquiryLineId?: string | null; lineNumber?: number | null }) => {
    const own =
      (line.inquiryLineId ? inquiry.lines?.find((il) => il.id === line.inquiryLineId) : undefined) ??
      inquiry.lines?.find((il) => il.lineNumber === line.lineNumber);
    // A VIP's offer reads as before.
    return own && !canCalculateInquiry(inquiry) ? withSavedDrumTolerance(own) : own;
  };
  const offerToleranceLines = quotation.lines
    .map((line) => toleranceLineFor(line))
    .filter((il): il is NonNullable<typeof il> => Boolean(il)) as OfferToleranceLine[];
  const perLineTolerance = offerTolerancesDiffer(offerToleranceLines);
  const intermediateLines = quotation.lines.map((line) => {
    const inqLine = line.inquiryLineId
      ? inquiry.lines?.find((il) => il.id === line.inquiryLineId)
      : undefined;

    // Resolve drum schedule
    const parsedSchedule = inqLine?.drumSchedule ? parseInquiryDrumSchedule(inqLine.drumSchedule) : null;
    const scheduleTotalM = parsedSchedule?.rows?.reduce(
      (sum, r) => sum + (Number(r.noOfDrums) || 0) * (Number(r.cuttingLengthM) || 0),
      0
    ) || 0;
    const drumQty = Number(
      parsedSchedule?.rows?.reduce((sum, r) => sum + (Number(r.noOfDrums) || 0), 0) ||
      (inqLine?.requestedQuantity ?? line.drumQuantity ?? 0)
    );
    const cutM = Number(
      parsedSchedule?.rows?.[0]?.cuttingLengthM ||
      (inqLine?.cuttingLengthMeters ?? line.drumLengthMeters ?? line.cuttingLengthMeters ?? 0)
    );
    const drumTotalM = scheduleTotalM > 0 ? scheduleTotalM : (drumQty > 0 && cutM > 0 ? drumQty * cutM : 0);
    const lengthM = drumTotalM > 0 ? drumTotalM : Number(line.plannedLengthM ?? line.lengthMeters);
    const qty = Number(line.quantity);
    const uom = (line.quantityUom || '').toUpperCase();
    const moqKm = drumTotalM > 0 ? drumTotalM / 1000 : (uom === 'KM' && Number.isFinite(qty) ? qty : Number.isFinite(lengthM) ? lengthM / 1000 : null);

    // Conductor weights with fallback to description
    const calcWeights = line.costingCalculationId ? weightByCalc.get(line.costingCalculationId) : undefined;
    const fallbackWeights = extractConductorWeightFromDescription(line.itemDescription);
    const cuWeightKgPerKm = calcWeights?.cuWeightKgPerKm ?? (fallbackWeights.cuWeightKgPerKm > 0 ? fallbackWeights.cuWeightKgPerKm : null);
    const alWeightKgPerKm = calcWeights?.alWeightKgPerKm ?? (fallbackWeights.alWeightKgPerKm > 0 ? fallbackWeights.alWeightKgPerKm : null);

    const explicitTotal = line.pricingSnapshot?.finalSellingPrice ?? line.sellingPrice ?? inqLine?.commercialLineTotal;
    const explicitLineTotal = explicitTotal == null || explicitTotal === '' || !Number.isFinite(Number(explicitTotal)) ? null : Number(explicitTotal);

    // Format itemDescription to include subtitle code & drums if not already present
    let itemDescription = line.itemDescription;
    const matNum = line.materialNumber || inqLine?.materialNumber;
    const subParts = [
      matNum ? `Code: ${matNum}` : null,
      offerDrumsText(parsedSchedule?.rows, { count: drumQty, metres: cutM }, canCalculateInquiry(inquiry)),
    ].filter(Boolean);
    if (subParts.length > 0 && !itemDescription.includes('Code:')) {
      itemDescription = `${itemDescription}\n${subParts.join(' · ')}`;
    }
    // Owner decision (16 Dec 2026): when the lines' tolerances differ, each line states its own.
    const toleranceLine = perLineTolerance ? toleranceLineFor(line) : undefined;
    if (toleranceLine) {
      itemDescription = withOfferLineTolerance(itemDescription, offerLineToleranceLabel(toleranceLine as OfferToleranceLine));
    }

    const kmNum = Math.max(0.001, moqKm || 1);
    const matCost = Number(inqLine?.materialCost || 0);
    const estimatedWeightCostBasis = kmNum * ((cuWeightKgPerKm || 0) + (alWeightKgPerKm || 0) * 0.5 + 200);

    return {
      lineNumber: line.lineNumber,
      itemDescription,
      moqKm: moqKm != null && Number.isFinite(moqKm) ? moqKm : null,
      kmNum,
      quantityUom: line.quantityUom || 'KM',
      cuWeightKgPerKm,
      alWeightKgPerKm,
      explicitLineTotal,
      matCost,
      estimatedWeightCostBasis,
      unitPriceSnapshot: line.pricingSnapshot?.unitSellingPrice ? Number(line.pricingSnapshot.unitSellingPrice) : null,
      materialNumber: matNum || null,
    };
  });

  const mappedLines = intermediateLines.map((line) => {
    const lineTotal = line.explicitLineTotal != null && line.explicitLineTotal > 0 ? line.explicitLineTotal : null;
    const unitSellingPrice =
      lineTotal != null && line.moqKm != null && line.moqKm > 0
        ? Math.round((lineTotal / line.moqKm) * 100) / 100
        : line.unitPriceSnapshot;

    return {
      lineNumber: line.lineNumber,
      itemDescription: line.itemDescription,
      moqKm: line.moqKm,
      quantityUom: line.quantityUom,
      cuWeightKgPerKm: line.cuWeightKgPerKm,
      alWeightKgPerKm: line.alWeightKgPerKm,
      unitSellingPrice,
      lineTotal,
      materialNumber: line.materialNumber,
    };
  });

  const finalProductsTotal = resolveAuthoritativeOfferTotals({
    quotationSellingPrice: quotation.sellingPrice,
    lines: mappedLines.map((l) => ({ lineNumber: l.lineNumber, lineTotal: l.lineTotal })),
  }).productsTotal;


  const resolvedValidUntil = quotation.validUntil ?? null;
  const resolvedValidityDays = quotation.validityDays ?? null;

  // Every group's freight inside the cable prices (from the offer, else from the prices' costings), as the screens.
  const freightCoverage = (
    await loadFreightCoverage(prisma, [
      {
        id: inquiry.id,
        lineIds: (inquiry.lines ?? []).map((l) => l.id),
        pricedLines: quotation.lines
          .filter((l): l is typeof l & { inquiryLineId: string } => Boolean(l.inquiryLineId))
          .map((l) => ({ inquiryLineId: l.inquiryLineId, pricedCalculationId: l.pricingSnapshot?.v2CostingCalculationId ?? null })),
        offer,
      },
    ])
  ).get(inquiry.id);

  // The offer's shipment total, even 0 when the freight is inside the cable prices; else the freight Costing entered.
  let computedShipmentTotal = offerDocumentShipmentTotal(offer ? offer.shipmentTotal : null, meta, quotation.currency, Boolean(freightCoverage?.allGroupsCosted));
  // A VIP approved cables plus sea freight at Calculate: the offer charges that freight on its own row.
  let containerLabel: string | null = null;
  const vip = canCalculateInquiry(inquiry);
  const noSeaFreight = vip && seaFreightExcluded(resolvedIncoterms) && !freightCoverage?.allGroupsCosted;
  if (vip && !freightCoverage?.allGroupsCosted && !noSeaFreight && !quotationFreightTotal(meta, quotation.currency)) {
    const approved = vipFreightBasis(meta);
    const stored = meta.vipApprovedFreight as (typeof approved & { total?: number }) | undefined;
    const same = stored && stored.containerType === approved.containerType && stored.containerCount === approved.containerCount && stored.destination === approved.destination;
    computedShipmentTotal = same && typeof stored.total === 'number'
      ? stored.total
      : resolveInquiryFreight({ ...approved, freightCoverage, incoterm: resolvedIncoterms }).freightTotal;
    if (computedShipmentTotal > 0) containerLabel = `${approved.containerCount} x ${approved.containerType === '20STD' ? '20ft' : '40ft'} container`;
  }
  const computedGrandTotal = Math.round((finalProductsTotal + computedShipmentTotal) * 100) / 100;

  const rawOwner = quotation.quotationOwner || inquiry.quotationOwner || inquiry.salesAgent || null;
  const ownerName = rawOwner && !rawOwner.toLowerCase().includes('david') ? rawOwner : null;
  const ownerTitle = (typeof meta.ownerTitle === 'string' && meta.ownerTitle) || null;
  const ownerEmail =
    typeof meta.ownerEmail === 'string' && meta.ownerEmail && !meta.ownerEmail.includes('david')
      ? meta.ownerEmail
      : null;

  return applyTermsToOfferDocument(buildIssuedCommercialOfferDocument({
    quotationNumber: quotation.quotationNumber,
    versionNo: quotation.versionNo,
    currency: quotation.currency,
    validUntil: resolvedValidUntil,
    validityDays: resolvedValidityDays,
    issuedAt,
    incoterms: resolvedIncoterms,
    destination: cleanDest,
    paymentTerms: quotation.paymentTerms,
    deliveryTerms: quotation.deliveryTerms,
    // No quotation line matched an inquiry line: the template's clause applies.
    toleranceText: offerToleranceClauseText(offerToleranceLines),
    copperBase: meta.copperPriceRate,
    aluminiumBase: meta.aluminiumPriceRate,
    metalCurrency: typeof meta.copperPriceCurrency === 'string' ? meta.copperPriceCurrency : quotation.currency,
    metalUnitBasis: typeof meta.copperPriceUom === 'string' ? meta.copperPriceUom : null,
    financialOfferSnapshotId: offer?.id ?? null,
    productsTotal: finalProductsTotal,
    shipmentTotal: computedShipmentTotal,
    freightIncludedInPrices: Boolean(freightCoverage?.allGroupsCosted),
    containerLabel,
    hideShipping: noSeaFreight && computedShipmentTotal === 0,
    grandTotal: computedGrandTotal,
    customerName: inquiry.customerName,
    contactPerson: inquiry.contactPerson,
    customerReference: customerRef,
    quotationOwner: ownerName,
    ownerTitle,
    ownerEmail,
    ownerTelephone: typeof meta.ownerTelephone === 'string' ? meta.ownerTelephone : null,
    ownerMobile: typeof meta.ownerMobile === 'string' ? meta.ownerMobile : null,
    customerCountry: customerCountry,
    template: commercialOfferTemplateFor(inquiry.marketRegion),
    lines: mappedLines,
  }), meta);
}

/** Current quotation data for a draft preview. Reads only — does not issue, freeze, or email. */
export async function buildCurrentCommercialOfferDocument(quotationId: string, actor: RequestActor) {
  const quotation = await getV2QuotationById(quotationId, actor);
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findUnique({
    where: { id: quotation.inquiryId },
    select: {
      id: true,
      inquiryNumber: true,
      inquiryDate: true,
      incoterms: true,
      paymentTerms: true,
      deliveryTerms: true,
      customerName: true,
      contactPerson: true,
      customerReference: true,
      commercialMetadata: true,
      salesAgent: true,
      quotationOwner: true,
      status: true,
      marketRegion: true,
      lines: {
        select: {
          id: true,
          lineNumber: true,
          materialNumber: true,
          cableDescription: true,
          materialCost: true,
          cableTolerancePercent: true,
          configurationPayload: true,
          requestedQuantity: true,
          requestedLengthMeters: true,
          cuttingLengthMeters: true,
          drumSchedule: true,
          drumType: true,
        },
        orderBy: { lineNumber: 'asc' },
      },
    },
  });
  if (!inquiry) throwCode('Inquiry not found.', 'NOT_FOUND');
  const documentDate = quotation.createdAt ?? inquiry.inquiryDate ?? new Date();
  const doc = await buildIssuedOfferForQuotation(prisma, inquiry, quotation, documentDate);
  // A VIP offer shows its quotation number only once Sales issues it; before that it is a numberless draft.
  // The placeholder a draft carries is never printed.
  const hideNumber =
    !isQuotationIssued(quotation) && (canCalculateInquiry(inquiry) || isDraftQuotationPlaceholder(quotation.quotationNumber));
  return { ...doc, quotationNumber: hideNumber ? '' : doc.quotationNumber, draft: true as const };
}

export async function issueV2Quotation(inquiryId: string, actor: RequestActor) {
  assertCanIssueQuotation(actor);
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  // B3: on a Sales quotation only its Sales owner (or a Sales manager / administrator) issues the offer.
  await assertSalesOfferOwner(inquiry, actor, 'ISSUE');
  assertSalesRequestNotCancelledByCustomer(inquiry);
  assertVersionPriceable(inquiry);
  const quotation = await getV2CurrentQuotation(inquiry.id, actor);
  if (!quotation) throwCode('No V2 quotation found.', 'NOT_FOUND');
  if (isQuotationIssued(quotation)) throwCode('Quotation already issued.', 'CONFLICT');
  await assertNotCostedPerDrum(requirePrisma(), inquiry);
  // Safety net: a VIP draft gets its real number at "Approve & Send to Sales"; never issue the placeholder.
  if (isDraftQuotationPlaceholder(quotation.quotationNumber)) {
    throwCode(
      'This offer has no quotation number yet. The customer must approve it and send it to Sales before it can be issued.',
      'INVALID_STATE'
    );
  }
  if (!quotation.quotationApprovedAt) {
    throwCode('Quotation must be approved before issue.', 'BUSINESS_RULE_REQUIRED');
  }

  // R13-5: an approved Urgent request let the Technical Office release without the technical offer (TDS), never Issue.
  // The same coverage function as Release decides; the Cable Master sheet the system attaches on its own does not count.
  const urgentTdsMissing = await issueMissingUploadedTds(inquiryId);
  if (urgentTdsMissing.length > 0) {
    throwCode(
      `Upload the technical offer (TDS) for line ${urgentTdsMissing.join(', ')} before issue. Urgent deferred it to Costing; Issue always needs it.${await approvedTdsVersionNotes(inquiry.id, urgentTdsMissing)}`,
      'QUOTATION_NOT_READY'
    );
  }
  // R13-14.3: a line covered by an approved TDS is issued with that file; if it cannot be put there, nothing is issued.
  await attachApprovedLineTds(inquiry.id, actor);
  await attachMissingLineTds(inquiryId, actor).catch(() => []);
  const { lines: readinessLines } = await loadLineReadinessInputs(inquiryId, actor);
  const decision5Signed = (await loadDecision5SignOff()).signed;
  const readiness = evaluateQuotationReadiness(
    readinessLines,
    'ISSUE',
    vipQuotationReadinessOptions(inquiry, decision5Signed)
  );
  if (!readiness.ready) {
    throwCode(readiness.blockingReasons.join('; '), 'QUOTATION_NOT_READY');
  }
  // Authoritative single totals rule (F-006 / rc7): identical check used by both issue guard & document builder.
  const totalsCheck = resolveAuthoritativeOfferTotals({
    quotationSellingPrice: quotation.sellingPrice,
    lines: quotation.lines.map((l) => ({
      lineNumber: l.lineNumber,
      lineTotal:
        (l as { pricingSnapshot?: { finalSellingPrice?: unknown } | null }).pricingSnapshot?.finalSellingPrice ??
        (l as { sellingPrice?: unknown }).sellingPrice,
    })),
  });
  if (!totalsCheck.validForIssue) {
    throwCode(
      totalsCheck.blockingMessage || 'Quotation totals are incomplete or inconsistent for issue.',
      'QUOTATION_NOT_READY'
    );
  }

  const prisma = requirePrisma();
  const issuedAt = new Date();
  // Sales quotation: the line writes (technical offer files, lineage) join the Issue's transaction, after the row
  // lock, so a refused Issue (409) writes nothing. Eland (VIP) writes them before, as it always did.
  const salesIssue = salesPricingApprovalApplies(inquiry);

  const lineSnapshots = [];
  const lineUpdates: Array<{ id: string; data: Prisma.CommercialQuotationLineUpdateInput }> = [];
  for (const line of quotation.lines) {
    const readinessLine = readinessLines.find((l) => l.lineId === line.inquiryLineId);
    const attachmentMeta = (readinessLine?.attachments || [])
      .filter((a) => a.kind === 'TECHNICAL_OFFER')
      .map((a) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        byteSize: a.byteSize,
        capturedAt: a.createdAt,
      }));

    const lineData: Prisma.CommercialQuotationLineUpdateInput = {
      technicalOfferAttachmentIds: asJson(attachmentMeta),
      lineageSnapshot:
        line.lineageSnapshot ||
        (readinessLine?.handoff &&
        readinessLine.configurationSnapshot &&
        readinessLine.costingCalculation &&
        readinessLine.costingRun
          ? asJson(
              buildLineageSnapshot({
                configurationSnapshot: readinessLine.configurationSnapshot,
                cuttingPlan: readinessLine.cuttingPlan,
                handoff: readinessLine.handoff,
                costingCalculation: readinessLine.costingCalculation,
                costingRun: readinessLine.costingRun,
                pricingSnapshot: readinessLine.pricingSnapshot,
              })
            )
          : undefined),
    };
    if (salesIssue) lineUpdates.push({ id: line.id, data: lineData });
    else await prisma.commercialQuotationLine.update({ where: { id: line.id }, data: lineData });

    lineSnapshots.push({
      lineNumber: line.lineNumber,
      itemDescription: line.itemDescription,
      technicalSummarySnapshot: line.technicalSummarySnapshot,
      drumPlanLinesSnapshot: line.drumPlanLinesSnapshot,
      technicalOfferAttachmentIds: attachmentMeta,
      plannedLengthM: line.plannedLengthM,
      drumCount: line.drumCount,
    });
  }

  const technicalOfferSnapshot = buildTechnicalOfferSnapshot(lineSnapshots);
  let commercialOfferSnapshot = await buildIssuedOfferForQuotation(prisma, inquiry, quotation, issuedAt);
  const shippingFacts = await shippingFactsToFreezeOnIssue(inquiry.id, formatDateOnlyUtc(issuedAt));
  if (shippingFacts) {
    commercialOfferSnapshot = attachShippingFacts(
      { ...commercialOfferSnapshot } as Record<string, unknown>,
      shippingFacts
    ) as unknown as typeof commercialOfferSnapshot;
  }

  // Sales quotation: the Issue writes on the locked row only if nothing it read changed since (a Price, an approval or
  // another Issue that committed meanwhile wins: 409, nothing written). Eland (VIP) issues as before.
  const updated = await prisma.$transaction(async (tx) => {
    if (salesIssue) {
      // B3: the Sales owner again, through this transaction (a Change owner meanwhile wins).
      const locked = await lockQuotationForSalesIssue(tx, quotation, { inquiry, actor });

      // D12: pricing-alarm hard blocks and approval, re-read on the locked row so nothing committed after Approve
      // (a re-cost, a changed line) slips through between the read above and this write.
      const liveAlarmCodes = locked.lines.flatMap((l) => asAlarmCodeArray((l as { alarmCodes?: unknown }).alarmCodes));
      if (hasHardBlockAlarm(liveAlarmCodes)) {
        const labels = Array.from(new Set(liveAlarmCodes.filter(isPricingAlarmHardBlock).map(pricingAlarmLabel)));
        throwCode(`Quotation is not ready to issue: ${labels.join(' ')}`, 'QUOTATION_NOT_READY');
      }
      const approvalRequiredSnapshot = approvalRequiredLineSnapshot(
        locked.lines.map((l) => ({ id: l.id, alarmCodes: (l as { alarmCodes?: unknown }).alarmCodes }))
      );
      if (
        approvalRequiredSnapshot.length > 0 &&
        !alarmApprovalMatches(
          (locked as { pricingAlarmApprovedCodes?: unknown }).pricingAlarmApprovedCodes,
          approvalRequiredSnapshot
        )
      ) {
        throwCode(
          'Quotation pricing has alarms that need approval by a Sales manager of this region or an Admin before issue. Approve the pricing again.',
          'QUOTATION_NOT_READY'
        );
      }

      for (const u of lineUpdates) await tx.commercialQuotationLine.update({ where: { id: u.id }, data: u.data });
    }
    const q = await tx.commercialQuotation.update({
      where: { id: quotation.id },
      data: {
        issuedAt,
        issuedBy: actor.name || actor.email || 'issuer',
        status: 'SUBMITTED',
        technicalOfferStatus: 'ISSUED',
        commercialOfferStatus: 'ISSUED',
        technicalOfferSnapshot: asJson(technicalOfferSnapshot),
        commercialOfferSnapshot: asJson(commercialOfferSnapshot),
        inquirySnapshot: asJson(buildInquiryHeaderSnapshot(inquiry)),
        ...(quotation.shipTo || !commercialOfferSnapshot.destination
          ? {}
          : { shipTo: commercialOfferSnapshot.destination }),
      },
      include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
    });

    let inquiryStatus = inquiry.status;
    if (canCalculateInquiry(inquiry) && inquiryStatus !== 'QUOTED') {
      inquiryStatus = await advanceVipInquiryToReadyForCommercial(tx, inquiry);
    } else if (costingDoneOnTechnicalOfficePath(inquiry) && inquiryStatus !== 'QUOTED') {
      // The Technical Office path never moves the inquiry status: Sales created it (DRAFT), the Technical Office
      // reviewed it and Costing costed it on the path. It walks the same legal steps to QUOTED as a VIP issue.
      inquiryStatus = await advanceInquiryAlongIssueLadder(tx, inquiry);
    }
    if (inquiryStatus !== 'QUOTED') {
      assertV2StatusTransition(inquiryStatus as never, 'QUOTED');
      await tx.commercialInquiry.update({
        where: { id: inquiry.id },
        data: { status: 'QUOTED' },
      });
    }

    // Sales workbench: the first issued quotation stamps quotedAt (never overwritten by later versions).
    await tx.commercialInquiry.updateMany({ where: { id: inquiry.id, quotedAt: null }, data: { quotedAt: issuedAt } });

    // Sales creates its quotations as the customer's "Draft": an issued offer is no longer one.
    const sent = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { commercialMetadata: true } });
    if (metaRecord(sent.commercialMetadata).portalLifecycle === 'OPEN') {
      await tx.commercialInquiry.update({ where: { id: inquiry.id }, data: { commercialMetadata: asJson({ ...metaRecord(sent.commercialMetadata), portalLifecycle: 'NOT_SUBMITTED' }) } });
    }

    if (shippingFacts) {
      await insertFrozenQuotationShippingSnapshot(tx, quotation.id, shippingFacts);
    }

    return q;
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: 'ISSUE',
    newValue: {
      issuedAt: issuedAt.toISOString(),
      inquiryNumber: inquiry.inquiryNumber,
      lineage: quotation.lines.map((l) => ({
        lineNumber: l.lineNumber,
        v2ConfigurationSnapshotId: l.v2ConfigurationSnapshotId,
        v2DrumPlanId: l.v2DrumPlanId,
        costingCalculationId: l.costingCalculationId,
        pricingSnapshotId: l.pricingSnapshotId,
      })),
    },
    message: `Issued V2 quotation ${quotation.quotationNumber} to customer`,
  });

  try {
    const { syncStandardWorkflowAfterIssue } = await import('./standardWorkflowOrchestrator');
    await syncStandardWorkflowAfterIssue(inquiry.id, actor);
  } catch (err) {
    console.warn('[standard-workflow] issue sync skipped', err);
  }

  // FIX-2b: VIP customers get only QUOTATION_ISSUED. STANDARD_QUOTATION_ISSUED is Standard-only
  // (previously both fired on every V2 issue and the VIP customer received two emails).
  const isVipInquiry = canCalculateInquiry(inquiry);
  if (!isVipInquiry) {
    try {
      const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
      await notifyStandardWorkflowEvent({
        eventCode: 'STANDARD_QUOTATION_ISSUED',
        title: `Quotation issued: ${quotation.quotationNumber}`,
        message: `Quotation ${quotation.quotationNumber} for ${inquiry.customerName} is issued. The offer can be opened now.`,
        inquiryId: inquiry.id,
        inquiryNumber: inquiry.inquiryNumber,
        customerMasterId: inquiry.customerMasterId,
        notifyCustomer: true,
        notifyRole: 'SALES_MANAGER',
      });
    } catch (err) {
      console.warn('[email] issue notification failed — quotation remains ISSUED', err);
    }
  }

  if (isVipInquiry) {
    await runEmailWithoutRollback(async () => {
      const customerEmails: string[] = [];
      const customerUserIds: string[] = [];
      if (inquiry.customerMasterId) {
        const links = await prisma.customerUser.findMany({
          // A6: no "Offer ready" notice (in-app or e-mail) for an INACTIVE company.
          where: { customerId: inquiry.customerMasterId, ...ACTIVE_COMPANY_LINK },
          select: { userAccountId: true, userAccount: { select: { email: true } } },
        });
        for (const link of links) {
          if (link.userAccount.email) customerEmails.push(link.userAccount.email);
          if (link.userAccountId) customerUserIds.push(link.userAccountId);
        }
      }
      // rc6: the customer also gets an in-app notice that opens the inquiry on the "Offer ready" decision bar.
      try {
        const { createUserNotification } = await import('./userNotificationService');
        for (const userAccountId of customerUserIds) {
          await createUserNotification({
            userAccountId,
            title: `Offer ready: ${quotation.quotationNumber} V${quotation.versionNo}`,
            message: `Your offer for ${inquiry.inquiryNumber} is issued. Open it to download the PDF and accept, clarify or decline.`,
            eventCode: 'QUOTATION_ISSUED',
            entityType: 'CommercialInquiry',
            entityId: inquiry.id,
            link: `/customer/inquiries/${encodeURIComponent(inquiry.id)}`,
          });
        }
      } catch (err) {
        console.warn('[notifications] customer offer notice failed — quotation remains ISSUED', err);
      }
      const addresses = resolveNotificationEmailRecipients(process.env, customerEmails);
      const mail = buildQuotationIssuedEmail({
        customerName: inquiry.customerName,
        quotationNumber: quotation.quotationNumber,
        revision: quotation.versionNo,
        total: commercialOfferSnapshot.grandTotal,
        currency: quotation.currency,
        validityLabel: commercialOfferSnapshot.validityLabel,
        portalLink: quotationPortalLink(inquiry.id, process.env.APP_BASE_URL),
      });
      for (const toAddress of addresses) {
        await enqueueEmail({
          toAddress,
          subject: mail.subject,
          bodyText: mail.bodyText,
          eventCode: 'QUOTATION_ISSUED',
          entityType: 'CommercialQuotation',
          entityId: quotation.id,
        });
      }
    });
  }

  return updated;
}

export async function reviseV2Quotation(
  inquiryId: string,
  actor: RequestActor,
  options: { additionalInquiryLineIds?: string[] } = {}
) {
  assertCanManageQuotations(actor);
  const quotation = await getV2CurrentQuotation(inquiryId, actor);
  if (!quotation) throwCode('No V2 quotation found.', 'NOT_FOUND');
  // B3: Revise makes a new offer draft, so on a Sales quotation it is the Create draft step: its Sales owner (or a
  // Sales manager / administrator) only, before anything is written. The custom-cable revise-quotation route comes
  // through here too. An Eland (VIP) inquiry is not covered.
  await assertSalesOfferOwner(quotation.inquiry, actor, 'CREATE_DRAFT');

  const prisma = requirePrisma();
  // A6: no new quotation version for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, quotation.customerMasterId);
  const nextVersionNo = quotation.versionNo + 1;
  // Inquiry lines that became ready after V1 (custom cables priced by Costing) join the new version.
  const alreadyQuoted = new Set(quotation.lines.map((l) => l.inquiryLineId).filter(Boolean));
  const additionalLines = options.additionalInquiryLineIds?.length
    ? (
        await prisma.commercialInquiryLine.findMany({
          where: { id: { in: options.additionalInquiryLineIds }, inquiryId: quotation.inquiryId },
          orderBy: { lineNumber: 'asc' },
        })
      ).filter((l) => !alreadyQuoted.has(l.id))
    : [];

  const revised = await prisma.$transaction(async (tx) => {
    await tx.commercialQuotation.update({
      where: { id: quotation.id },
      data: { isCurrent: false, status: 'SUPERSEDED', supersededByQuotationId: undefined },
    });

    const newQuotation = await tx.commercialQuotation.create({
      data: {
        quotationNumber: quotation.quotationNumber,
        inquiryId: quotation.inquiryId,
        customerId: quotation.customerId,
        customerMasterId: quotation.customerMasterId,
        customerName: quotation.customerName,
        contactPerson: quotation.contactPerson,
        versionNo: nextVersionNo,
        isCurrent: true,
        supersedesQuotationId: quotation.id,
        // Pre-issue V2 quotations stay OPEN until issued (SUBMITTED) or decided (ACCEPTED / REJECTED).
        status: 'OPEN',
        workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
        currency: quotation.currency,
        incoterms: quotation.incoterms,
        paymentTerms: quotation.paymentTerms,
        deliveryTerms: quotation.deliveryTerms,
        validUntil: calculateValidUntil(new Date(), quotation.validityDays ?? getDefaultQuotationValidityDays()),
        validityDays: quotation.validityDays,
        inquiryVersionNo: quotation.inquiryVersionNo,
        materialCostTotal: quotation.materialCostTotal,
        commercialPricingStatus: 'NOT_CONFIGURED',
        salesMarginPercent: quotation.salesMarginPercent,
        salesDiscountPercent: quotation.salesDiscountPercent,
        technicalOfferStatus: 'NOT_READY',
        commercialOfferStatus: 'NOT_READY',
        sellingPrice: null,
        quotationApprovedBy: null,
        quotationApprovedAt: null,
        quotationOwner: actor.name || actor.email || quotation.quotationOwner,
        createdBy: actor.name || actor.email || 'user',
        lines: {
          create: quotation.lines.map((l) => ({
            lineNumber: l.lineNumber,
            inquiryLineId: l.inquiryLineId,
            materialNumber: l.materialNumber,
            itemDescription: l.itemDescription,
            ...offerLineQuantity(l.plannedLengthM ?? l.lengthMeters),
            drumQuantity: l.drumQuantity,
            lengthMeters: l.lengthMeters,
            plannedLengthM: l.plannedLengthM,
            customerCableCode: l.customerCableCode,
            cuttingLengthMeters: l.cuttingLengthMeters,
            numberOfCuts: l.numberOfCuts,
            drumCount: l.drumCount,
            costingRunId: l.costingRunId,
            costingCalculationId: l.costingCalculationId,
            materialCost: l.materialCost,
            materialCostCurrency: l.materialCostCurrency,
            commercialStatus: l.commercialStatus,
            workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
            v2ConfigurationSnapshotId: l.v2ConfigurationSnapshotId,
            v2ConfigurationSnapshotIdString: l.v2ConfigurationSnapshotIdString,
            v2CuttingLengthPlanId: l.v2CuttingLengthPlanId,
            v2CuttingLengthPlanIdString: l.v2CuttingLengthPlanIdString,
            v2DrumPlanId: l.v2DrumPlanId,
            v2DrumPlanVersionNo: l.v2DrumPlanVersionNo,
            v2DrumPlanIdString: l.v2DrumPlanIdString,
            technicalSummarySnapshot: l.technicalSummarySnapshot,
            drumPlanLinesSnapshot: l.drumPlanLinesSnapshot,
            lineageSnapshot: l.lineageSnapshot,
            notes: l.notes,
            salesMarginPercent: l.salesMarginPercent,
            salesDiscountPercent: l.salesDiscountPercent,
          })).concat(
            additionalLines.map((l) => ({
              lineNumber: l.lineNumber,
              inquiryLineId: l.id,
              materialNumber: l.materialNumber,
              itemDescription: l.cableDescription,
              ...offerLineQuantity(l.requestedLengthMeters),
              drumQuantity: offerLineDrumCount(l),
              lengthMeters: l.requestedLengthMeters,
              cuttingLengthMeters: l.cuttingLengthMeters,
              costingRunId: l.costingRunId,
              costingCalculationId: l.costingCalculationId,
              materialCost: l.materialCost,
              materialCostCurrency: l.materialCostCurrency,
              workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
            })) as never
          ),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });

    await tx.commercialQuotation.update({
      where: { id: quotation.id },
      data: { supersededByQuotationId: newQuotation.id },
    });

    return newQuotation;
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation, nextVersionNo),
    action: 'REVISE',
    newValue: { supersedesVersionNo: quotation.versionNo, addedInquiryLineIds: additionalLines.map((l) => l.id) },
    message: `Revised V2 quotation ${quotationLogRef(quotation)} to V${nextVersionNo}`,
  });

  return revised;
}

export async function getV2QuotationById(quotationId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findFirst({
    where: {
      OR: [{ id: quotationId }, { quotationNumber: quotationId, isCurrent: true, supersededByQuotationId: null }],
      workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
    },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } }, inquiry: true },
    orderBy: { versionNo: 'desc' },
  });
  if (!quotation) throwCode('Quotation not found.', 'NOT_FOUND');
  assertCanAccessInquiryOwnership(actor, quotation.customerId, quotation.customerMasterId);
  return quotation;
}

/** VIP Calculate orchestrator — skips quotation RBAC; caller must verify INQUIRY:CALCULATE. */
export async function createV2QuotationDraftForVipCalculate(
  inquiryId: string,
  actor: RequestActor,
  options?: { validityDays?: number }
) {
  const { inquiry, lines } = await loadLineReadinessInputs(inquiryId, actor);
  if (!isV2InquiryMetadata(inquiry.commercialMetadata)) {
    throwCode('Inquiry is not a V2 configuration workflow.', 'INVALID_STATE');
  }

  const readiness = evaluateQuotationReadiness(lines, 'CREATE_DRAFT');
  if (!readiness.ready) {
    throwCode(readiness.blockingReasons.join('; '), 'QUOTATION_NOT_READY');
  }

  const existing = await getV2CurrentQuotation(inquiry.id, actor);
  if (existing?.status === 'ACCEPTED') {
    throwCode('Approved quotation is immutable.', 'BUSINESS_RULE_REQUIRED');
  }
  if (existing && !isQuotationIssued(existing)) {
    await syncVipDraftLinesFromInquiry(existing.id, inquiry, lines, actor);
    return (await getV2CurrentQuotation(inquiry.id, actor)) ?? existing;
  }

  // VIP Fast Track: the customer's draft offer has no quotation number yet. The real number is reserved
  // at "Approve & Send to Sales" (continuing the earlier version's number) and shown once Sales issues it.
  if (canCalculateInquiry(inquiry)) {
    return createV2QuotationDraft(inquiryId, actor, {
      ...options,
      vipOrchestratorBypassRbac: true,
      draftPlaceholderNumber: true,
    });
  }

  if (inquiry.supersedesInquiryId) {
    const previous = await requirePrisma().commercialQuotation.findFirst({
      where: {
        inquiryId: inquiry.supersedesInquiryId,
        isCurrent: true,
        supersededByQuotationId: null,
      },
      orderBy: { versionNo: 'desc' },
    });
    if (previous) {
      return createV2QuotationDraft(inquiryId, actor, {
        ...options,
        vipOrchestratorBypassRbac: true,
        quotationIdentity: {
          quotationNumber: previous.quotationNumber,
          versionNo: previous.versionNo + 1,
          supersedesQuotationId: previous.id,
        },
      });
    }
  }

  return createV2QuotationDraft(inquiryId, actor, { ...options, vipOrchestratorBypassRbac: true });
}

async function syncVipDraftLinesFromInquiry(
  quotationId: string,
  inquiry: Awaited<ReturnType<typeof loadV2InquiryScoped>>,
  readinessLines: V2LineReadinessInput[],
  actor: RequestActor
) {
  await appendInquiryLinesMissingFromDraft(quotationId, inquiry, readinessLines, actor);
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findUnique({
    where: { id: quotationId },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!quotation) return;
  const liveIds = new Set(inquiry.lines.map((line) => line.id));
  const staleIds = quotation.lines
    .filter((line) => line.inquiryLineId && !liveIds.has(line.inquiryLineId))
    .map((line) => line.id);
  if (staleIds.length) {
    await prisma.commercialQuotationLine.deleteMany({ where: { id: { in: staleIds } } });
  }
  for (const line of quotation.lines) {
    if (!line.inquiryLineId || !liveIds.has(line.inquiryLineId)) continue;
    const source = inquiry.lines.find((row) => row.id === line.inquiryLineId);
    if (!source) continue;
    await prisma.commercialQuotationLine.update({
      where: { id: line.id },
      data: {
        ...offerLineQuantity(source.requestedLengthMeters),
        lengthMeters: source.requestedLengthMeters,
        cuttingLengthMeters: source.cuttingLengthMeters,
        drumType: source.drumType,
        drumQuantity: offerLineDrumCount(source),
      },
    });
  }
  await prisma.commercialQuotation.update({
    where: { id: quotationId },
    data: {
      currency: inquiry.currency,
      incoterms: inquiry.incoterms,
      paymentTerms: inquiry.paymentTerms,
      deliveryTerms: inquiry.deliveryTerms,
      inquiryVersionNo: inquiry.versionNo,
      inquirySnapshot: asJson(buildInquiryHeaderSnapshot(inquiry)),
    },
  });
}

/**
 * A second cable line added after the draft exists has no quotation line, so the
 * financial offer reports that the line has no commercial price snapshot.
 * Append only the missing lines. Existing priced lines stay untouched.
 */
async function appendInquiryLinesMissingFromDraft(
  quotationId: string,
  inquiry: Awaited<ReturnType<typeof loadV2InquiryScoped>>,
  readinessLines: V2LineReadinessInput[],
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const quotation = await prisma.commercialQuotation.findUnique({
    where: { id: quotationId },
    include: { lines: { select: { inquiryLineId: true }, orderBy: { lineNumber: 'asc' } } },
  });
  if (!quotation) return;
  const linked = new Set(quotation.lines.map((line) => line.inquiryLineId).filter(Boolean));
  const missing = inquiry.lines.filter((line) => !linked.has(line.id));
  if (!missing.length) return;

  for (const line of missing) {
    const readinessLine = readinessLines.find((row) => row.lineId === line.id);
    if (!readinessLine?.configurationSnapshot) {
      const snapshotGate = evaluateMissingSnapshotForCalculation({
        lineNumber: line.lineNumber,
        importedCable: readinessLine?.importedCable || {
          materialNumber: line.materialNumber,
          bomLineCount: 0,
          unresolvedBomConflictCount: 0,
        },
      });
      if (snapshotGate.status === 'BLOCK') {
        throwCode(snapshotGate.message, snapshotGate.code);
      }
    }
    const cfg = readinessLine?.configurationSnapshot;
    let handoff = readinessLine?.handoff ?? null;
    if (!handoff && line.v2CurrentDrumPlanId) {
      handoff = await getV2DrumPlanHandoff(inquiry.id, line.id, line.v2CurrentDrumPlanId, actor).catch(() => null);
    }
    const plannedLength = handoff?.totalPlannedLengthM ?? Number(line.requestedLengthMeters) ?? 1000;
    if (readinessLine) assertAuthoritativeCostingWhenClaimed(line, readinessLine);
    const matCost = Number(readinessLine?.costingRun?.materialCost ?? 0);
    await prisma.commercialQuotationLine.create({
      data: {
        quotationId,
        lineNumber: line.lineNumber,
        inquiryLineId: line.id,
        materialNumber: cfg?.cableMaterialNumber || line.materialNumber,
        itemDescription: line.cableDescription || line.materialNumber || `Line ${line.lineNumber}`,
        ...offerLineQuantity(plannedLength),
        drumQuantity: offerLineDrumCount(line),
        lengthMeters: plannedLength,
        plannedLengthM: handoff ? handoff.totalPlannedLengthM : null,
        customerCableCode: line.customerCode,
        cuttingLengthMeters:
          readinessLine?.cuttingPlan?.nominalLengthM != null
            ? Number(readinessLine.cuttingPlan.nominalLengthM)
            : line.cuttingLengthMeters == null
              ? null
              : Number(line.cuttingLengthMeters),
        drumType: line.drumType || handoff?.lines?.[0]?.drumCode || null,
        costingRunId: readinessLine?.costingRun?.id || line.costingRunId,
        costingCalculationId: readinessLine?.costingCalculation?.id || line.costingCalculationId,
        materialCost: matCost > 0 ? matCost : null,
        materialCostCurrency: line.materialCostCurrency || inquiry.currency,
        commercialStatus: matCost > 0 ? 'MATERIAL_COST_AVAILABLE' : 'MATERIAL_COST_NOT_READY',
        workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
        notes: line.notes,
      },
    });
  }
}

/** VIP Calculate orchestrator — persists pricing on draft without quotation-manage RBAC. */
export async function persistV2QuotationPricingForVipCalculate(
  inquiryId: string,
  actor: RequestActor,
  options?: { requestedDiscountPercentage?: number; vipCalculateSnapshot?: VipCalculateSnapshot }
) {
  const quotation = await getV2CurrentQuotation(inquiryId, actor);
  if (quotation?.status === 'ACCEPTED') {
    throwCode('Approved quotation is immutable.', 'BUSINESS_RULE_REQUIRED');
  }
  return persistV2QuotationPricing(inquiryId, actor, {
    ...options,
    vipOrchestratorBypassRbac: true,
  });
}

export async function returnV2Quotation(
  inquiryId: string,
  actor: RequestActor,
  reason: string
) {
  assertCanApproveQuotation(actor);
  const trimmed = String(reason || '').trim();
  if (!trimmed) throwCode('Return reason is required.', 'VALIDATION');
  const quotation = await getV2CurrentQuotation(inquiryId, actor);
  if (!quotation) throwCode('No V2 quotation found.', 'NOT_FOUND');
  if (isQuotationIssued(quotation)) throwCode('Issued quotations cannot be returned.', 'BUSINESS_RULE_REQUIRED');

  const prisma = requirePrisma();
  const returnedAt = new Date();
  const updated = await prisma.commercialQuotation.update({
    where: { id: quotation.id },
    data: {
      quotationApprovedAt: null,
      quotationApprovedBy: null,
      quotationReturnedAt: returnedAt,
      quotationReturnedBy: actor.name || actor.email || 'reviewer',
      quotationReturnReason: trimmed,
      commercialPricingStatus: quotation.commercialPricingStatus === 'PRICING_APPROVED' ? 'PRICED' : quotation.commercialPricingStatus,
      commercialOfferStatus: 'RETURNED',
    },
    include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: 'RETURN_QUOTATION',
    newValue: { reason: trimmed, quotationReturnedAt: returnedAt.toISOString() },
    message: `Returned V2 quotation ${quotationLogRef(quotation)}: ${trimmed}`,
  });

  try {
    const { syncStandardWorkflowAfterReturn } = await import('./standardWorkflowOrchestrator');
    await syncStandardWorkflowAfterReturn(inquiryId, actor);
  } catch (err) {
    console.warn('[standard-workflow] return sync skipped', err);
  }

  try {
    const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
    await notifyStandardWorkflowEvent({
      eventCode: 'STANDARD_QUOTATION_RETURNED',
      title: `Quotation returned: ${quotationLogRef(quotation)}`,
      message: trimmed,
      inquiryId,
      notifyRole: 'SALES_MANAGER',
    });
    const ownerRef = quotation.quotationOwner || quotation.quotationApprovedBy;
    if (ownerRef) {
      const owner = await prisma.userAccount.findFirst({
        where: { OR: [{ email: ownerRef }, { fullName: ownerRef }] },
        select: { id: true },
      });
      if (owner) {
        const { createUserNotification } = await import('./userNotificationService');
        await createUserNotification({
          userAccountId: owner.id,
          title: `Quotation returned: ${quotationLogRef(quotation)}`,
          message: trimmed,
          eventCode: 'STANDARD_QUOTATION_RETURNED',
          entityType: 'CommercialInquiry',
          entityId: inquiryId,
        });
      }
    }
  } catch {
    // notification must not roll back return
  }

  return updated;
}

const EARLIER_VERSION_DECISION_MESSAGE =
  'This is an earlier version. Open the current version of the inquiry to decide on its offer.';

/** When a decision update claimed no row, says so plainly if the version was superseded meanwhile. */
async function throwIfVersionSuperseded(db: Pick<Prisma.TransactionClient, 'commercialInquiry'>, inquiryId: string) {
  const row = await db.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { isCurrent: true } });
  if (row && row.isCurrent === false) throwCode(EARLIER_VERSION_DECISION_MESSAGE, 'CONFLICT');
}

/**
 * B2: a decision Sales records on the customer's behalf (the customer is not on the portal). Built only by
 * customerReplyOnBehalfService, after it checked who may record it on this quotation.
 */
export interface CustomerDecisionOnBehalf {
  record: CustomerReplyRecord;
  /** The customer's written acceptance, already stored (writeStoredFile); kept as an attachment of the version. */
  attachment: { storedFileId: string; fileName: string; mimeType: string; byteSize: number } | null;
}

/** Keeps the reply (and its attachment) on the inquiry version, in the decision's own transaction. */
async function writeCustomerReplyRecord(db: Prisma.TransactionClient, inquiryId: string, onBehalf: CustomerDecisionOnBehalf) {
  let record = onBehalf.record;
  if (onBehalf.attachment) {
    const row = await db.commercialInquiryAttachment.create({
      data: {
        inquiryId,
        fileName: onBehalf.attachment.fileName,
        mimeType: onBehalf.attachment.mimeType,
        byteSize: onBehalf.attachment.byteSize,
        content: null,
        storedFileId: onBehalf.attachment.storedFileId,
        uploadedBy: record.recordedByName,
      },
      select: { id: true },
    });
    record = { ...record, attachmentId: row.id, attachmentName: onBehalf.attachment.fileName };
  }
  // One key only, written in place, so a flow action saving the lock at the same moment is not lost.
  await db.$executeRaw`
    UPDATE "CommercialInquiry"
    SET "commercialMetadata" = jsonb_set(COALESCE("commercialMetadata", '{}'::jsonb), ${[CUSTOMER_REPLY_ON_BEHALF_KEY]}::text[], ${JSON.stringify(record)}::jsonb, true)
    WHERE id = ${inquiryId}`;
}

export async function recordCustomerQuotationDecision(
  inquiryId: string,
  actor: RequestActor,
  input: { decision: 'ACCEPT' | 'REJECT' | 'CLARIFICATION'; reason?: string },
  options: { onBehalf?: CustomerDecisionOnBehalf } = {}
) {
  const decidedAt = new Date();
  // The reply Sales recorded carries the decision's own time, so the page can tell it belongs to this decision.
  const onBehalf = options.onBehalf ? { ...options.onBehalf, record: { ...options.onBehalf.record, recordedAt: decidedAt.toISOString() } } : null;
  const actorKind: CustomerDecisionActorKind = onBehalf ? 'SALES_ON_BEHALF' : 'CUSTOMER';
  if (actorKind === 'CUSTOMER' && actor.userType !== 'customer') {
    throwCode('Only the customer can record a quotation decision.', 'UNAUTHORIZED');
  }
  if (actorKind === 'SALES_ON_BEHALF' && actor.userType === 'customer') {
    throwCode('Customers record their decision themselves.', 'UNAUTHORIZED');
  }
  const decision = input.decision;
  const reason = String(input.reason || '').trim();
  if ((decision === 'REJECT' || decision === 'CLARIFICATION') && !reason) {
    throwCode(`${decision === 'REJECT' ? 'Reject' : 'Clarification'} reason is required.`, 'VALIDATION');
  }

  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  // Owner decision (16 Dec 2026): an offer is decided only on the inquiry's current version. An earlier
  // version (or a history snapshot) keeps its offer as history, even when nobody decided on it.
  if (inquiry.isCurrent === false) {
    throwCode(EARLIER_VERSION_DECISION_MESSAGE, 'CONFLICT');
  }
  const quotation = await getV2CurrentQuotation(inquiry.id, actor);
  if (!quotation || !isQuotationIssued(quotation)) {
    throwCode('Only issued quotations can be accepted, rejected, or clarified.', 'UNAUTHORIZED');
  }
  if (quotation.customerDecision === 'ACCEPT' || quotation.customerDecision === 'REJECT') {
    throwCode(offerAlreadyAnswered(quotation.customerDecision), 'CONFLICT');
  }

  const prisma = requirePrisma();
  const decidedBy = onBehalf
    ? onBehalfDecidedBy(onBehalf.record.recordedByName)
    : actor.name || actor.email || actor.id || 'customer';
  const status =
    decision === 'ACCEPT' ? 'ACCEPTED' : decision === 'REJECT' ? 'REJECTED' : quotation.status;

  // Race-safe gate: only one concurrent decision may claim a quotation that is still open / clarification.
  const decisionWhere = {
    id: quotation.id,
    OR: [{ customerDecision: null }, { customerDecision: 'CLARIFICATION' as const }],
    // Owner decision 4: checked again inside the update, so a version superseded meanwhile cannot decide.
    inquiry: { isCurrent: true },
  };

  /** The answer that won, for the one that came a moment later (the customer on the portal, or Sales). */
  const decisionNow = async (db: Pick<Prisma.TransactionClient, 'commercialQuotation'>) =>
    (await db.commercialQuotation.findUnique({ where: { id: quotation.id }, select: { customerDecision: true } }))?.customerDecision;

  let updated: Omit<NonNullable<Awaited<ReturnType<typeof getV2CurrentQuotation>>>, 'inquiry'>;

  if (decision === 'ACCEPT') {
    // SO-1: Standard V2 ACCEPT prepares exactly one DRAFT Sales Order in the same transaction.
    // Intentionally does NOT call createCommitmentFromQuotation (commitment:437 creates CommercialCommitment
    // only; createSalesOrderFromCommitment at commercialCommitmentRepository.ts:527 has the SO-5 qty-1 bug
    // and must never run from this path).
    const {
      createPortalSalesOrder,
      draftOrderIdempotencyKey,
    } = await import('./inquiryPortalLifecycleRepository');
    const { withPortalLifecycle } = await import('../domain/inquiryPortalLifecycle');
    const { allocateSalesOrderNumber } = await import('./salesOrderNumbering');
    const acceptedAt = decidedAt.toISOString();
    // R13-10B: when the family already has a live Sales Order (made from an earlier version), the accepted revised version opens no second order:
    // it prepares an amendment of that order for the Sales owner (told after this commits).
    let preparedAmendment: Awaited<ReturnType<typeof import('./salesOrderRevisions/salesOrderAmendmentService').prepareSalesOrderAmendment>> = null;
    let revisedDirectly: import('./salesOrderRevisions/salesOrderAmendmentService').ApprovalDone | null = null;

    try {
      updated = await prisma.$transaction(async (tx) => {
        const gated = await tx.commercialQuotation.updateMany({
          where: decisionWhere,
          data: {
            customerDecision: 'ACCEPT',
            customerDecisionReason: reason || null,
            customerDecisionAt: decidedAt,
            customerDecisionBy: decidedBy,
            status: 'ACCEPTED',
            fulfillmentType: quotation.fulfillmentType || 'DIRECT_ORDER',
          },
        });
        if (gated.count === 0) {
          await throwIfVersionSuperseded(tx, inquiry.id);
          throwCode(offerAlreadyAnswered(await decisionNow(tx)), 'CONFLICT');
        }

        const quoteRow = await tx.commercialQuotation.findUniqueOrThrow({
          where: { id: quotation.id },
          include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } } },
        });
        const inquiryRow = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id } });

        const { findFamilyLiveOrder } = await import('./salesOrderRevisions/salesOrderFamily');
        const familyOrder = await findFamilyLiveOrder(tx, inquiry.id);
        if (familyOrder && familyOrder.quotationId !== quotation.id) {
          const { prepareSalesOrderAmendment, applyRevisedVersionDirectly, revisedVersionUpdatesOrderDirectly } = await import('./salesOrderRevisions/salesOrderAmendmentService');
          if (revisedVersionUpdatesOrderDirectly(inquiryRow)) {
            // VIP (owner answer O52): the order follows the accepted revised offer directly, same number, no approval step.
            revisedDirectly = await applyRevisedVersionDirectly(tx, { orderId: familyOrder.id, toQuotationId: quotation.id, path: 'A', actor });
          } else {
            preparedAmendment = await prepareSalesOrderAmendment(tx, { orderId: familyOrder.id, toQuotationId: quotation.id, path: 'A', actor });
          }
        } else if (!familyOrder) {
          // A number is used only when an order is really created (never for an amendment, never for a version that already has its order).
          const salesOrderNumber = await allocateSalesOrderNumber(actor);
          await createPortalSalesOrder(tx, {
            // A reply Sales recorded carries the customer's PO: it goes onto the draft Sales Order only (the inquiry's
            // own customer reference is unchanged). The customer's portal Accept is unchanged.
            current: onBehalf?.record.customerReference ? { ...inquiryRow, customerReference: onBehalf.record.customerReference } : inquiryRow,
            quotation: quoteRow,
            createdBy: decidedBy,
            status: 'DRAFT',
            salesOrderNumber,
            idempotencyKey: draftOrderIdempotencyKey(quotation.id),
          });
        }

        await tx.commercialInquiry.update({
          where: { id: inquiry.id },
          data: {
            commercialMetadata: withPortalLifecycle(inquiryRow.commercialMetadata, 'ACCEPTED', {
              acceptedAt,
              sourceQuotationId: quotation.id,
              sourceQuotationNumber: quotation.quotationNumber,
              sourceQuotationVersion: quotation.versionNo,
              requestedFulfillmentType: quotation.fulfillmentType || 'DIRECT_ORDER',
            }) as Prisma.InputJsonValue,
            modifiedBy: decidedBy,
          },
        });
        if (onBehalf) await writeCustomerReplyRecord(tx, inquiry.id, onBehalf);

        return quoteRow;
      });
    } catch (err) {
      const coded = err as Error & { code?: string };
      if (coded.code === 'P2002') {
        throwCode(offerAlreadyAnswered(await decisionNow(prisma)), 'CONFLICT');
      }
      throw err;
    }
    if (preparedAmendment) {
      const { notifyOwnersOfAmendment } = await import('./salesOrderRevisions/salesOrderAmendmentService');
      await notifyOwnersOfAmendment(preparedAmendment, inquiry.id);
    }
    if (revisedDirectly) {
      const { notifyPlanningOfRevision } = await import('./salesOrderRevisions/salesOrderAmendmentService');
      await notifyPlanningOfRevision(revisedDirectly);
    }
  } else {
    const decideOpen = async (db: Prisma.TransactionClient) => {
      const gated = await db.commercialQuotation.updateMany({
        where: decisionWhere,
        data: {
          customerDecision: decision,
          customerDecisionReason: reason || null,
          customerDecisionAt: decidedAt,
          customerDecisionBy: decidedBy,
          status,
        },
      });
      if (gated.count === 0) {
        await throwIfVersionSuperseded(db, inquiry.id);
        throwCode(offerAlreadyAnswered(await decisionNow(db)), 'CONFLICT');
      }
      if (onBehalf) await writeCustomerReplyRecord(db, inquiry.id, onBehalf);
    };
    // The customer's own decision is one update, as before; a reply Sales records also keeps its record with it.
    if (onBehalf) await prisma.$transaction((tx) => decideOpen(tx));
    else await decideOpen(prisma as unknown as Prisma.TransactionClient);
    updated = await prisma.commercialQuotation.findUniqueOrThrow({
      where: { id: quotation.id },
      include: { lines: { include: { pricingSnapshot: true }, orderBy: { lineNumber: 'asc' } }, inquiry: true },
    });
  }

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: quotationAuditId(quotation),
    action: `CUSTOMER_${decision}`,
    newValue: onBehalf
      ? { decision, reason: reason || null, actorKind, ...onBehalf.record }
      : { decision, reason: reason || null },
    message: onBehalf
      ? `Customer ${decision} on quotation ${quotation.quotationNumber}, recorded by ${onBehalf.record.recordedByName} on behalf of the customer`
      : `Customer ${decision} on quotation ${quotation.quotationNumber}`,
  });
  if (onBehalf) {
    // The inquiry's own activity (Workflow section) shows who recorded the reply and what the customer said.
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'CUSTOMER_REPLY_RECORDED_BY_SALES',
      newValue: { actorKind, ...onBehalf.record },
      message: customerReplySummary(onBehalf.record),
    }).catch((err) => console.warn('[customer-reply] inquiry audit failed', inquiry.inquiryNumber, err));
  }

  if (decision === 'ACCEPT') {
    try {
      const { syncStandardWorkflowAfterCustomerAccept } = await import('./standardWorkflowOrchestrator');
      await syncStandardWorkflowAfterCustomerAccept(inquiry.id, actor);
    } catch (err) {
      console.warn('[standard-workflow] customer accept sync skipped', err);
    }
  }

  // Notifications / emails after the decision (and DRAFT) commit — never inside the transaction.
  try {
    const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
    await notifyStandardWorkflowEvent({
      eventCode: decision === 'CLARIFICATION' ? 'STANDARD_CLARIFICATION_REQUESTED' : 'STANDARD_CUSTOMER_DECISION',
      title: `Customer ${decision.toLowerCase()}: ${quotation.quotationNumber}`,
      message: onBehalf ? customerReplySummary(onBehalf.record) : reason || `Customer recorded ${decision} for ${inquiry.inquiryNumber}.`,
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      customerMasterId: inquiry.customerMasterId,
      notifyRole: 'SALES_MANAGER',
    });
  } catch {
    // email/notification failure must not roll back the decision
  }

  return updated;
}

