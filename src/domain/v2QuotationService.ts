/**
 * V2 quotation domain — readiness gates, offer snapshot builders, validity (Task 05F).
 * Never imports costingEngine; reads frozen upstream snapshots only.
 */

import { DECISION5_STATUS, V2_COSTING_WORKFLOW_CHANNEL } from './v2CostingRequestService';
import { lineHasRequiredTechnicalOffer, type InquiryLineAttachmentSummary } from './inquiryLineAttachments';
import type { DrumPlanHandoffDto } from './v2DrumPlanService';
import {
  evaluateMissingSnapshotForCalculation,
  importedCableSatisfiesCalculationEngineering,
  isOfficialImportedCableIdentity,
} from './importedCableCalculationAuthority';
import { newCableAwaitingApprovalMessage } from './cableLibrary/lineNewCable';

export const V2_QUOTATION_WORKFLOW_CHANNEL = V2_COSTING_WORKFLOW_CHANNEL;

export type QuotationGateStage =
  | 'CREATE_DRAFT'
  | 'PRICE'
  | 'READY_FOR_APPROVAL'
  | 'APPROVE'
  | 'ISSUE';

export interface V2LineReadinessInput {
  lineId: string;
  lineNumber: number;
  lineStatus?: string | null;
  materialNumber?: string | null;
  importedCable?: import('./importedCableCalculationAuthority').ImportedCableCalculationEvidence | null;
  /** A new cable the Technical Office built for this line and its manager has not approved yet. */
  pendingNewCableMaterialNumber?: string | null;
  configurationSnapshot?: {
    id: string;
    snapshotId: string;
    versionNo: number;
    validationStatus: string;
    engineeringStatus?: string | null;
    bomGovernanceBlocked: boolean;
    unresolvedBomConflictCount?: number;
    cableMaterialNumber?: string | null;
    summaryDescription?: string | null;
    selections?: unknown;
    estimatedDiameterMm?: number | null;
    estimatedWeightKgKm?: number | null;
  } | null;
  cuttingPlan?: {
    id: string;
    planId: string;
    versionNo: number;
    nominalLengthM?: number | null;
  } | null;
  drumPlan?: {
    id: string;
    planId: string;
    versionNo: number;
    lifecycleStatus: string;
    validationStatus?: string | null;
  } | null;
  handoff?: DrumPlanHandoffDto | null;
  /** Length already stored on the commercial line, in meters. */
  commercialCuttingLengthM?: number | null;
  /** Drum code already stored on the commercial line. */
  commercialDrumCode?: string | null;
  /**
   * The inquiry line's own costing calculation: the one its material cost came from (Costing done writes both). Not the
   * newest V2-channel calculation (costingCalculation), which may be a later, unused one.
   */
  inquiryLineCostingCalculationId?: string | null;
  costingCalculation?: {
    id: string;
    calculationNumber?: string | null;
    status: string;
    workflowChannel?: string | null;
  } | null;
  costingRun?: {
    id: string;
    materialCost?: unknown;
    /** CostSheet engine: (materials + drums) x (1 + overheads), the cost a Sales price is built on. */
    manufacturingCost?: unknown;
    /** Engine of the run's costing calculation (COSTSHEET for the CostSheet engine). */
    costingEngine?: string | null;
    /** The run's costing calculation outputSnapshot: whether the costing included freight, and how much. */
    costingOutputSnapshot?: unknown;
    /** The run's currency. */
    currency?: string | null;
    /** The costing calculation saved with the run (costingOutputSnapshot's), recorded on the price. */
    costingCalculationId?: string | null;
  } | null;
  pricingSnapshot?: {
    id: string;
    pricingStatus: string;
    finalSellingPrice?: unknown;
  } | null;
  attachments?: InquiryLineAttachmentSummary[];
}

export interface QuotationReadinessResult {
  ready: boolean;
  stage: QuotationGateStage;
  blockingReasons: string[];
  warnings: string[];
  decision5Status: string;
}

export function getDefaultQuotationValidityDays(): number {
  const raw = process.env.V2_QUOTATION_VALIDITY_DAYS;
  const parsed = raw ? Number.parseInt(raw, 10) : 60;
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
}

export function calculateValidUntil(from: Date, validityDays?: number): Date {
  const days = validityDays ?? getDefaultQuotationValidityDays();
  const result = new Date(from);
  result.setDate(result.getDate() + days);
  return result;
}

function pushBomBlock(input: V2LineReadinessInput, stage: QuotationGateStage, blocking: string[]) {
  if (!input.configurationSnapshot) return;
  if (
    input.configurationSnapshot.bomGovernanceBlocked &&
    (stage === 'PRICE' || stage === 'READY_FOR_APPROVAL' || stage === 'APPROVE' || stage === 'ISSUE')
  ) {
    const count = input.configurationSnapshot.unresolvedBomConflictCount ?? 81;
    blocking.push(`Line ${input.lineNumber}: BOM Gate 2 blocked (${count} unresolved conflicts).`);
  }
}

export type QuotationReadinessOptions = {
  /** A line with no material cost yet is a warning, not a stop (the price step lets the rest be priced). */
  allowPartialQuotation?: boolean;
  /** Decision 5 (CostSheet port) is signed off 2026-11-26. Default signed; pass false to simulate the legacy unsigned state. */
  decision5Signed?: boolean;
  /**
   * VIP catalog cables: the line's cutting length and drum are the plan.
   * A separate technical datasheet and Decision 5 sign-off do not block the commercial offer.
   */
  vipCatalogFastPath?: boolean;
};

function vipCatalogCable(input: V2LineReadinessInput, options?: QuotationReadinessOptions): boolean {
  if (!options?.vipCatalogFastPath) return false;
  const evidence = input.importedCable;
  const material = evidence?.materialNumber || input.materialNumber;
  if (!isOfficialImportedCableIdentity(material)) return false;
  // An unresolved BOM conflict never blocks an approved catalog cable; Calculate reports it as a warning.
  if (!evidence || evidence.bomLineCount <= 0) return false;
  return true;
}

function vipCatalogSelectionReady(input: V2LineReadinessInput, options?: QuotationReadinessOptions): boolean {
  if (!options?.vipCatalogFastPath) return false;
  const length = Number(input.commercialCuttingLengthM ?? 0);
  const drum = String(input.commercialDrumCode || '').trim();
  if (!(Number.isFinite(length) && length > 0 && drum.length > 0)) return false;
  // Official catalog cables (8+ digit material) — existing VIP fast path.
  if (vipCatalogCable(input, options)) return true;
  // FIX-2b: approved custom cables (Cable Master + BOM after TO) use the same commercial
  // length/drum selection for Issue as catalog VIP (AUTO drums from Calculate / auto-optimize).
  const evidence = input.importedCable;
  const material = String(evidence?.materialNumber || input.materialNumber || '').trim();
  return Boolean(material && evidence && evidence.bomLineCount > 0);
}

function pushDecision5Block(stage: QuotationGateStage, blocking: string[], decision5Signed = false) {
  if (stage === 'ISSUE' && !decision5Signed) {
    blocking.push('Decision 5 unsigned — production issue blocked (Option B / LME-base only).');
  }
}

/** Decision 5 is signed off (CostSheet port, 2026-11-26): signed unless a caller explicitly passes false. */
function decision5IsSigned(options?: QuotationReadinessOptions): boolean {
  return options?.decision5Signed !== false;
}

function decision5StatusLabel(decision5Signed: boolean): string {
  return decision5Signed ? 'SIGNED' : 'PENDING_BUSINESS_SIGN_OFF';
}

export function evaluateLineQuotationReadiness(
  input: V2LineReadinessInput,
  stage: QuotationGateStage,
  options?: QuotationReadinessOptions
): QuotationReadinessResult {
  const blockingReasons: string[] = [];
  const warnings: string[] = [];

  const importedOk = importedCableSatisfiesCalculationEngineering(
    input.importedCable || {
      materialNumber: input.materialNumber || null,
      bomLineCount: 0,
      unresolvedBomConflictCount: 0,
    }
  );

  if (!input.configurationSnapshot) {
    if (vipCatalogCable(input, options)) {
      warnings.push(
        `Line ${input.lineNumber}: catalog cable uses Cable Master and BOM. A configuration snapshot is not required.`
      );
    } else {
    const snapshotGate = evaluateMissingSnapshotForCalculation({
      lineNumber: input.lineNumber,
      importedCable: input.importedCable || {
        materialNumber: input.materialNumber || null,
        bomLineCount: 0,
        unresolvedBomConflictCount: 0,
      },
    });
    if (snapshotGate.status === 'BLOCK') {
      blockingReasons.push(
        input.pendingNewCableMaterialNumber
          ? newCableAwaitingApprovalMessage(input.lineNumber, input.pendingNewCableMaterialNumber)
          : snapshotGate.message
      );
    }
    }
  } else {
    if (input.configurationSnapshot.engineeringStatus === 'ENGINEERING_BLOCKED') {
      blockingReasons.push(`Line ${input.lineNumber}: engineering status is ENGINEERING_BLOCKED.`);
    }
    if (input.configurationSnapshot.bomGovernanceBlocked && stage === 'CREATE_DRAFT') {
      warnings.push(`Line ${input.lineNumber}: BOM Gate 2 has open conflicts (quotation issue will be blocked).`);
    }
    pushBomBlock(input, stage, blockingReasons);
  }

  const catalogSelection = vipCatalogSelectionReady(input, options);
  if (!input.cuttingPlan && stage !== 'CREATE_DRAFT' && !(importedOk && stage !== 'ISSUE')) {
    if (catalogSelection) {
      warnings.push(`Line ${input.lineNumber}: cutting length on the inquiry line is the VIP plan.`);
    } else {
      blockingReasons.push(`Line ${input.lineNumber}: cutting length plan required.`);
    }
  }

  if (stage !== 'CREATE_DRAFT' && !(importedOk && stage !== 'ISSUE')) {
    if (!input.drumPlan || input.drumPlan.lifecycleStatus !== 'CONFIRMED') {
      if (catalogSelection) {
        warnings.push(`Line ${input.lineNumber}: selected drum on the inquiry line is the VIP drum plan.`);
      } else {
        blockingReasons.push(`Line ${input.lineNumber}: CONFIRMED drum plan required.`);
      }
    }
  } else if (!input.drumPlan) {
    warnings.push(`Line ${input.lineNumber}: drum plan not yet created.`);
  }

  if (stage === 'PRICE' || stage === 'READY_FOR_APPROVAL' || stage === 'APPROVE' || stage === 'ISSUE') {
    const v2Costing =
      input.costingCalculation && input.costingCalculation.workflowChannel === V2_QUOTATION_WORKFLOW_CHANNEL;
    const catalogCosting = vipCatalogCable(input, options) && Boolean(input.costingRun);
    if (!v2Costing && !(importedOk && input.costingRun) && !catalogCosting) {
      blockingReasons.push(`Line ${input.lineNumber}: persisted V2 costing calculation required.`);
    } else if (v2Costing && input.costingCalculation && input.costingCalculation.status !== 'LOCKED') {
      blockingReasons.push(`Line ${input.lineNumber}: costing calculation must be LOCKED.`);
    }
    const matCost = Number(input.costingRun?.materialCost ?? 0);
    if (!Number.isFinite(matCost) || matCost <= 0) {
      if (vipCatalogCable(input, options) || options?.allowPartialQuotation || options?.vipCatalogFastPath) {
        warnings.push(`Line ${input.lineNumber}: material cost is zero or pending raw material pricing.`);
      } else {
        blockingReasons.push(`Line ${input.lineNumber}: material cost must be greater than zero.`);
      }
    }
  }

  if (stage === 'READY_FOR_APPROVAL' || stage === 'APPROVE' || stage === 'ISSUE') {
    if (!lineHasRequiredTechnicalOffer(input.attachments)) {
      if (vipCatalogCable(input, options)) {
        warnings.push(`Line ${input.lineNumber}: catalog cable has no technical datasheet. The offer continues without a TDS file.`);
      } else {
        blockingReasons.push(`Line ${input.lineNumber}: technical offer attachment required.`);
      }
    }
    if (!input.pricingSnapshot) {
      blockingReasons.push(`Line ${input.lineNumber}: commercial pricing snapshot required.`);
    } else if (
      stage === 'APPROVE' ||
      stage === 'ISSUE'
    ) {
      if (input.pricingSnapshot.pricingStatus !== 'PRICING_APPROVED' && stage === 'ISSUE') {
        blockingReasons.push(`Line ${input.lineNumber}: pricing must be PRICING_APPROVED before issue.`);
      }
    }
  }

  const decision5Signed = decision5IsSigned(options);
  if (stage === 'ISSUE') {
    if (vipCatalogCable(input, options) && !decision5Signed) {
      warnings.push('Decision 5 is unsigned. VIP catalog offer issue is not blocked. Production sign-off stays with Finance.');
    } else {
      pushDecision5Block(stage, blockingReasons, decision5Signed);
    }
    if (!input.handoff) {
      if (catalogSelection) {
        warnings.push(`Line ${input.lineNumber}: drum handoff is taken from the inquiry line selection.`);
      } else {
        blockingReasons.push(`Line ${input.lineNumber}: drum plan handoff snapshot required for issue.`);
      }
    }
  }

  return {
    ready: blockingReasons.length === 0,
    stage,
    blockingReasons,
    warnings,
    decision5Status: decision5StatusLabel(decision5Signed),
  };
}

export function evaluateQuotationReadiness(
  lines: V2LineReadinessInput[],
  stage: QuotationGateStage,
  options?: QuotationReadinessOptions
): QuotationReadinessResult {
  const decision5Signed = decision5IsSigned(options);
  if (lines.length === 0) {
    return {
      ready: false,
      stage,
      blockingReasons: ['Inquiry has no lines.'],
      warnings: [],
      decision5Status: decision5StatusLabel(decision5Signed),
    };
  }
  const results = lines.map((l) => evaluateLineQuotationReadiness(l, stage, options));
  const blockingReasons = results.flatMap((r) => r.blockingReasons);
  const warnings = results.flatMap((r) => r.warnings);
  const catalogIssue =
    options?.vipCatalogFastPath === true && lines.every((line) => vipCatalogCable(line, options));
  if (stage === 'ISSUE' && !catalogIssue) {
    pushDecision5Block(stage, blockingReasons, decision5Signed);
  }
  return {
    ready: blockingReasons.length === 0,
    stage,
    blockingReasons,
    warnings,
    decision5Status: decision5StatusLabel(decision5Signed),
  };
}

export function buildTechnicalSummarySnapshot(input: {
  configurationSnapshot: NonNullable<V2LineReadinessInput['configurationSnapshot']>;
  handoff: DrumPlanHandoffDto;
  cuttingPlan?: V2LineReadinessInput['cuttingPlan'];
}) {
  return {
    cableMaterialNumber: input.configurationSnapshot.cableMaterialNumber,
    summaryDescription: input.configurationSnapshot.summaryDescription,
    selections: input.configurationSnapshot.selections,
    estimatedDiameterMm: input.configurationSnapshot.estimatedDiameterMm,
    estimatedWeightKgKm: input.configurationSnapshot.estimatedWeightKgKm,
    configurationSnapshotId: input.configurationSnapshot.id,
    configurationSnapshotIdString: input.configurationSnapshot.snapshotId,
    configurationVersionNo: input.configurationSnapshot.versionNo,
    cuttingLengthM: input.cuttingPlan?.nominalLengthM ?? input.handoff.lines[0]?.cuttingLengthM,
    cuttingPlanId: input.cuttingPlan?.id,
    cuttingPlanIdString: input.cuttingPlan?.planId,
    totalPlannedLengthM: input.handoff.totalPlannedLengthM,
    drumCount: input.handoff.lines?.length ?? 0,
  };
}

export function buildLineageSnapshot(input: {
  configurationSnapshot: NonNullable<V2LineReadinessInput['configurationSnapshot']>;
  cuttingPlan?: V2LineReadinessInput['cuttingPlan'];
  handoff: DrumPlanHandoffDto;
  costingCalculation: NonNullable<V2LineReadinessInput['costingCalculation']>;
  costingRun: NonNullable<V2LineReadinessInput['costingRun']>;
  pricingSnapshot?: V2LineReadinessInput['pricingSnapshot'];
}) {
  return {
    workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL,
    configurationSnapshotId: input.configurationSnapshot.id,
    configurationSnapshotIdString: input.configurationSnapshot.snapshotId,
    cuttingLengthPlanId: input.cuttingPlan?.id,
    cuttingLengthPlanIdString: input.cuttingPlan?.planId,
    drumPlanId: input.handoff.drumPlanId,
    drumPlanIdString: input.handoff.drumPlanIdString,
    drumPlanVersionNo: input.handoff.drumPlanVersionNo,
    costingCalculationId: input.costingCalculation.id,
    costingCalculationNumber: input.costingCalculation.calculationNumber,
    costingRunId: input.costingRun.id,
    pricingSnapshotId: input.pricingSnapshot?.id,
    decision5Status: DECISION5_STATUS,
  };
}

export function buildInquiryHeaderSnapshot(inquiry: {
  inquiryNumber: string;
  versionNo: number;
  currency: string;
  incoterms?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  copperPriceRate?: unknown;
  aluminiumPriceRate?: unknown;
  commercialMetadata?: unknown;
}) {
  const meta =
    inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object'
      ? (inquiry.commercialMetadata as Record<string, unknown>)
      : {};
  return {
    inquiryNumber: inquiry.inquiryNumber,
    inquiryVersionNo: inquiry.versionNo,
    currency: inquiry.currency,
    incoterms: inquiry.incoterms,
    paymentTerms: inquiry.paymentTerms,
    deliveryTerms: inquiry.deliveryTerms,
    copperPriceRate: inquiry.copperPriceRate ?? meta.copperPriceRate,
    aluminiumPriceRate: inquiry.aluminiumPriceRate ?? meta.aluminiumPriceRate,
    metalRateSources: meta.metalRateSources ?? 'INQUIRY_SYSTEM_DEFAULT',
    capturedAt: new Date().toISOString(),
  };
}

export function buildTechnicalOfferSnapshot(
  lines: Array<{
    lineNumber: number;
    itemDescription: string;
    technicalSummarySnapshot: unknown;
    drumPlanLinesSnapshot: unknown;
    technicalOfferAttachmentIds: unknown;
    plannedLengthM?: unknown;
    drumCount?: number | null;
  }>
) {
  return {
    generatedAt: new Date().toISOString(),
    lines,
  };
}

export function buildCommercialOfferSnapshot(quotation: {
  quotationNumber: string;
  versionNo: number;
  currency: string;
  validUntil?: Date | null;
  validityDays?: number | null;
  incoterms?: string | null;
  paymentTerms?: string | null;
  deliveryTerms?: string | null;
  sellingPrice?: unknown;
  lines: Array<{
    lineNumber: number;
    itemDescription: string;
    quantity: unknown;
    quantityUom: string;
    plannedLengthM?: unknown;
    unitSellingPrice?: unknown;
    finalSellingPrice?: unknown;
    materialNumber?: string | null;
  }>;
}) {
  return {
    quotationNumber: quotation.quotationNumber,
    versionNo: quotation.versionNo,
    currency: quotation.currency,
    validUntil: quotation.validUntil?.toISOString() ?? null,
    validityDays: quotation.validityDays,
    incoterms: quotation.incoterms,
    paymentTerms: quotation.paymentTerms,
    deliveryTerms: quotation.deliveryTerms,
    totalSellingPrice: quotation.sellingPrice,
    generatedAt: new Date().toISOString(),
    lines: quotation.lines,
  };
}

export function isQuotationIssued(quotation: { issuedAt?: Date | null }): boolean {
  return quotation.issuedAt != null;
}

/**
 * A quotation is generated for one inquiry version and takes that version's number:
 * inquiry V3 gives quotation V3. The quotation number continues from the previous version's
 * quotation when (number, version) is still free; otherwise a new number is allocated, so the
 * unique (quotationNumber, versionNo) key stays valid and issued quotations are never renumbered.
 */
export function resolveQuotationVersionIdentity(input: {
  inquiryVersionNo: number | null | undefined;
  previousQuotationNumber?: string | null;
  takenVersionNos?: number[];
}): { versionNo: number; reuseNumber: string | null } {
  const raw = Number(input.inquiryVersionNo);
  const versionNo = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : 1;
  const previous = String(input.previousQuotationNumber || '').trim();
  if (!previous) return { versionNo, reuseNumber: null };
  const taken = new Set((input.takenVersionNos || []).map((n) => Math.trunc(Number(n))));
  return { versionNo, reuseNumber: taken.has(versionNo) ? null : previous };
}

/** The version a quotation shows: the stored version, which equals its inquiry version for new quotations. */
export function quotationVersionLabelNo(quotation: { versionNo?: number | null }): number {
  const n = Number(quotation.versionNo);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 1;
}
