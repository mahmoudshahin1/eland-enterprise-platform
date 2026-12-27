/**
 * VIP Fast Track Calculate orchestrator (Task 05I-C).
 * Gates → V2 costing → commercial pricing → quotation DRAFT (no approve/issue).
 */

import { saveContainerChoice } from './containerChoiceOnCalculate';
import { costedPerDrumLineIds } from './multipliedCosting';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { assertCanAccessInquiryOwnership } from './rbac';
import { loadV2InquiryScoped } from './v2InquiryConfigurationRepository';
import { calculateV2CostingRun } from './v2CostingRunRepository';
import {
  createV2QuotationDraftForVipCalculate,
  getV2CurrentQuotation,
  persistV2QuotationPricingForVipCalculate,
} from './v2QuotationRepository';
import { createFinancialOfferSnapshot } from './financialOfferSnapshotRepository';
import { assertVipCalculateAllowed, canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { commercialMetadataRecord } from '../domain/inquiryProcessResolver';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import {
  appendCostingGateResults,
  evaluateVipInquiryReadiness,
  isMetalPriceGapCode,
  type VipCalculateGateResult,
  type VipLineReadinessInput,
} from '../domain/vipCalculateReadiness';
import { isContainerStudyDevBypassEnabled } from '../domain/containerStudyReadiness';
import {
  buildVipCalculateSnapshot,
  evaluateVipOptionalComponents,
  type VipOptionalComponentResult,
} from '../domain/vipOptionalComponents';
import { emitDomainEvent } from '../domain/domainEventBus';
import { DECISION5_STATUS } from '../domain/v2CostingRequestService';
import { isQuotationIssued } from '../domain/v2QuotationService';
import { customerOfferNumberLabel, realQuotationNumber } from '../domain/quotationDraftNumber';
import { snapshotMissingInquiryMetalPrices } from './marketMetalPriceDefaultRepository';
import { shouldSkipVipLineCosting, vipQuotationDraftWasCreated } from '../domain/vipLineCostingRefresh';
import { isLineAwaitingTechnicalOffice } from '../domain/customCableWorkflow';
import { loadImportedCableCalculationEvidence } from './importedCableCalculationEvidence';
import { executeCostingForInquiryLine } from './costingOrchestrationService';
import { buildCostingRequestFromInquiryLine } from '../services/costingRequestService';
import { approvedCatalogCableCanCalculate } from '../domain/importedCableCalculationAuthority';
import { calculationReasonsWithoutMaterials } from './bomAccess';
import { isInternalActor, isVipCustomer, projectCalculateLineForActor } from './commercialProjection';
import { projectCalculateResultForActor as projectPortalCalculateResult } from '../domain/calculateResultProjection';
import { customerPriceWarnings, missingDataPriceWarnings, staffPriceWarnings } from '../domain/vipPriceWarnings';
import {
  parseInquiryDrumSchedule,
  shouldAutoOptimizeVipDrumPlan,
} from '../domain/inquiryDrumSchedule';
import {
  finishPortalCalculate,
  preparePortalCalculateTarget,
} from './inquiryPortalLifecycleRepository';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function throwCode(message: string, code: string, extra?: Record<string, unknown>): never {
  const err = new Error(message) as Error & { code: string } & Record<string, unknown>;
  err.code = code;
  if (extra) Object.assign(err, extra);
  throw err;
}

export interface VipCalculateLineOutcome {
  lineId: string;
  lineNumber: number;
  costingStatus: 'READY' | 'NOT_READY' | 'SKIPPED';
  persisted: boolean;
  blockingReasons: string[];
  errorCode?: string;
  calculationId?: string;
  costingRunId?: string;
}

export interface VipCalculateResult {
  status: 'COMPLETED' | 'BLOCKED' | 'PARTIAL' | 'QUOTATION_BLOCKED';
  inquiryId: string;
  inquiryNumber: string;
  gates: VipCalculateGateResult[];
  blockingReasons: string[];
  optionalComponents: VipOptionalComponentResult[];
  optionalWarnings: string[];
  lines: VipCalculateLineOutcome[];
  quotation?: {
    id: string;
    quotationNumber: string;
    versionNo: number;
    status: string;
    created: boolean;
  } | null;
  financialOffer?: {
    id: string;
    inquiryTotal: string;
    created: boolean;
  } | null;
  decision5Status: string;
  idempotent: boolean;
  unpricedMaterials?: Array<{ rawMaterialCode: string; message: string; lineNumber?: number }>;
  partial?: boolean;
  /** Customer-safe, non-blocking notice that some components are pending pricing (no component detail). */
  pricingWarning?: import('../domain/calculateResultProjection').CustomerPricingWarning;
  /** Owner decision 24 Dec: the price was worked out with missing data; the sentences the VIP customer and Sales read. */
  priceWarnings?: string[];
}

export function projectCalculateResultForActor(
  result: VipCalculateResult,
  actor: RequestActor
): VipCalculateResult {
  if (isInternalActor(actor)) return result;
  // Whoever is not internal: no material named in a reason, no costing run or calculation id.
  const customer = projectPortalCalculateResult(result, { userType: 'customer' });
  if (isVipCustomer(actor)) {
    const { priceWarnings, ...rest } = customer;
    const shown = customerPriceWarnings(priceWarnings ?? []);
    return shown.length > 0 ? { ...rest, priceWarnings: shown } : rest;
  }
  const reasons = (messages: string[]) => calculationReasonsWithoutMaterials(messages, result);
  const { priceWarnings: _priceWarnings, ...ordinary } = customer;
  return {
    ...ordinary,
    gates: (customer.gates || []).map((gate) => ({ ...gate, message: reasons([gate.message])[0] ?? '' })),
    blockingReasons: reasons(customer.blockingReasons),
    optionalWarnings: reasons(customer.optionalWarnings),
    lines: (customer.lines || []).map((line) => projectCalculateLineForActor({ ...line, blockingReasons: reasons(line.blockingReasons) }, actor)),
  };
}

async function loadVipLineReadinessInputs(inquiryId: string, actor: RequestActor): Promise<{
  inquiry: Awaited<ReturnType<typeof loadV2InquiryScoped>>;
  lines: VipLineReadinessInput[];
}> {
  const inquiry = await loadV2InquiryScoped(inquiryId, actor);
  const prisma = requirePrisma();
  const lines: VipLineReadinessInput[] = [];
  const materialNumbers = [
    ...new Set(inquiry.lines.map((line) => line.materialNumber).filter((value): value is string => Boolean(value))),
  ];
  const conductorByMaterial = new Map<string, string | null>();
  if (materialNumbers.length > 0) {
    const cables = await prisma.cableMaster.findMany({
      where: { materialNumber: { in: materialNumbers } },
      select: { materialNumber: true, conductor: true },
    });
    for (const cable of cables) conductorByMaterial.set(cable.materialNumber, cable.conductor);
  }

  for (const line of inquiry.lines) {
    if (isLineAwaitingTechnicalOffice(line)) continue;
    const snapshot = line.v2CurrentSnapshotId
      ? await prisma.v2ConfigurationSnapshot.findUnique({ where: { id: line.v2CurrentSnapshotId } })
      : null;
    const cuttingPlan = line.v2CurrentCuttingPlanId
      ? await prisma.v2CuttingLengthPlan.findUnique({ where: { id: line.v2CurrentCuttingPlanId } })
      : null;
    const drumPlan = line.v2CurrentDrumPlanId
      ? await prisma.v2DrumPlan.findUnique({ where: { id: line.v2CurrentDrumPlanId } })
      : null;

    lines.push({
      lineId: line.id,
      lineNumber: line.lineNumber,
      v2CurrentSnapshotId: line.v2CurrentSnapshotId,
      v2CurrentCuttingPlanId: line.v2CurrentCuttingPlanId,
      v2CurrentDrumPlanId: line.v2CurrentDrumPlanId,
      conductor: line.materialNumber ? conductorByMaterial.get(line.materialNumber) ?? null : null,
      cableDescription: line.cableDescription,
      importedCable: await loadImportedCableCalculationEvidence(line.materialNumber),
      configurationSnapshot: snapshot
        ? {
            id: snapshot.id,
            validationStatus: snapshot.validationStatus,
            flowState: snapshot.flowState,
            bomGovernanceBlocked: snapshot.bomGovernanceBlocked,
            unresolvedBomConflictCount: snapshot.unresolvedBomConflictCount,
            engineeringStatus: snapshot.engineeringStatus,
          }
        : null,
      cuttingPlan: cuttingPlan
        ? {
            id: cuttingPlan.id,
            validationStatus: cuttingPlan.validationStatus,
            configurationSnapshotId: cuttingPlan.configurationSnapshotId,
          }
        : null,
      drumPlan: drumPlan
        ? {
            id: drumPlan.id,
            lifecycleStatus: drumPlan.lifecycleStatus,
            validationStatus: drumPlan.validationStatus,
          }
        : null,
    });
  }

  return { inquiry, lines };
}

async function ensureVipConfigurationChannel(inquiryId: string, actor: RequestActor): Promise<void> {
  const prisma = requirePrisma();
  const row = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, commercialMetadata: true, customerId: true, customerMasterId: true },
  });
  if (!row || !canCalculateInquiry(row) || isV2InquiryMetadata(row.commercialMetadata)) return;
  assertCanAccessInquiryOwnership(actor, row.customerId, row.customerMasterId);
  const metadata = JSON.parse(
    JSON.stringify({
      ...commercialMetadataRecord(row.commercialMetadata),
      workflowChannel: 'V2_CONFIGURATION',
    })
  );
  await prisma.commercialInquiry.update({
    where: { id: row.id },
    data: { commercialMetadata: metadata },
  });
}

async function calculateInquiryOnTarget(
  inquiryId: string,
  actor: RequestActor,
  options?: { recalculate?: boolean }
): Promise<VipCalculateResult> {
  await ensureVipConfigurationChannel(inquiryId, actor);
  const { inquiry, lines: readinessLines } = await loadVipLineReadinessInputs(inquiryId, actor);

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  assertVipCalculateAllowed(inquiry);

  if (!isV2InquiryMetadata(inquiry.commercialMetadata)) {
    throwCode(
      'VIP Calculate requires a V2 configuration workflow inquiry (workflowChannel: V2_CONFIGURATION).',
      'INVALID_STATE'
    );
  }

  // QUOTED is allowed for VIP mixed inquiries: the Calculate orchestrator syncs
  // newly COSTING_READY lines (e.g. custom cables that finished the TO workflow)
  // into the existing open quotation draft without re-costing already-priced lines.
  if (inquiry.status !== 'DRAFT' && inquiry.status !== 'UNDER_REVIEW' && inquiry.status !== 'QUOTED') {
    throwCode(
      `Inquiry ${inquiry.inquiryNumber} is ${inquiry.status}. Create a new version to recalculate.`,
      'COSTING_LOCKED'
    );
  }

  const meta = await snapshotMissingInquiryMetalPrices(inquiry.id);

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'VIP_CALCULATE_STARTED',
    newValue: { recalculate: options?.recalculate === true },
    message: `VIP calculate started for ${inquiry.inquiryNumber}`,
  });

  emitDomainEvent({
    type: 'INQUIRY_CALCULATION_STARTED',
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    actorId: actor.id,
    actorName: actor.name || actor.email,
    payload: { recalculate: options?.recalculate === true },
  });

  const readiness = evaluateVipInquiryReadiness({
    commercialMetadata: meta,
    copperPriceRate: meta.copperPriceRate ?? meta.copperRatePerMt,
    aluminiumPriceRate: meta.aluminiumPriceRate ?? meta.aluminumRatePerMt,
    deliveryDestination:
      meta.deliveryDestination ??
      meta.destination ??
      meta.destinationPortCode ??
      inquiry.deliveryTerms,
    incoterms: meta.incoterms ?? inquiry.incoterms,
    lines: readinessLines,
    containerStudyDevBypass: isContainerStudyDevBypassEnabled(),
  });

  const optionalComponents = evaluateVipOptionalComponents({
    commercialMetadata: meta,
    incoterms: meta.incoterms ?? inquiry.incoterms,
    deliveryDestination:
      meta.deliveryDestination ??
      meta.destination ??
      meta.destinationPortCode ??
      inquiry.deliveryTerms,
    currency: inquiry.currency,
  });
  let optionalWarnings = optionalComponents.filter((c) => c.hasWarning).map((c) => c.warningMessage || c.reasonCode);
  const pendingTechnicalOffice = inquiry.lines.filter((line) => isLineAwaitingTechnicalOffice(line));
  for (const line of pendingTechnicalOffice) {
    const message = `Line ${line.lineNumber}: with the Technical Office. It is not priced yet and will join a later quotation version.`;
    readiness.gates.push({ gate: 'CONFIGURATION_SNAPSHOT', status: 'WARN', lineNumber: line.lineNumber, message, code: 'AWAITING_TECHNICAL_OFFICE' });
    optionalWarnings.push(message);
  }

  const metalPriceWarnings = readiness.gates.filter((gate) => gate.status === 'WARN' && isMetalPriceGapCode(gate.code));
  if (readiness.ready && metalPriceWarnings.length > 0) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'VIP_CALCULATE_PRICE_PENDING',
      newValue: { gates: readiness.gates, warnings: metalPriceWarnings.map((gate) => gate.message) },
      message: `VIP calculate left pricing incomplete for ${inquiry.inquiryNumber}`,
    });

    return {
      status: 'PARTIAL',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      gates: readiness.gates,
      blockingReasons: metalPriceWarnings.map((gate) => gate.message),
      optionalComponents,
      optionalWarnings: [...optionalWarnings, ...metalPriceWarnings.map((gate) => gate.message)],
      lines: [],
      quotation: null,
      financialOffer: null,
      decision5Status: DECISION5_STATUS,
      idempotent: false,
    };
  }

  if (!readiness.ready) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'VIP_CALCULATE_BLOCKED',
      newValue: { gates: readiness.gates, blockingReasons: readiness.blockingReasons },
      message: `VIP calculate blocked for ${inquiry.inquiryNumber}`,
    });

    emitDomainEvent({
      type: 'INQUIRY_CALCULATION_BLOCKED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      actorId: actor.id,
      actorName: actor.name || actor.email,
      payload: { gates: readiness.gates, blockingReasons: readiness.blockingReasons },
    });

    return {
      status: 'BLOCKED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      gates: readiness.gates,
      blockingReasons: readiness.blockingReasons,
      optionalComponents,
      optionalWarnings,
      lines: [],
      quotation: null,
      financialOffer: null,
      decision5Status: DECISION5_STATUS,
      idempotent: false,
    };
  }

  const existingQuotation = await getV2CurrentQuotation(inquiry.id, actor);
  let quotationCreated = false;
  let gates = [...readiness.gates];
  const lineOutcomes: VipCalculateLineOutcome[] = [];
  const unpricedMaterials: Array<{ rawMaterialCode: string; message: string; lineNumber?: number }> = [];
  let anyCostingFailed = false;
  const prisma = requirePrisma();

  const costedPerDrum = await costedPerDrumLineIds(prisma, inquiry.lines);
  for (const line of inquiry.lines) {
    const readinessLine = readinessLines.find((l) => l.lineId === line.id);
    if (!readinessLine) continue;

    const skipCosting = shouldSkipVipLineCosting(options?.recalculate || costedPerDrum.has(line.id), line);

    if (skipCosting) {
      lineOutcomes.push({
        lineId: line.id,
        lineNumber: line.lineNumber,
        costingStatus: 'SKIPPED',
        persisted: false,
        blockingReasons: [],
      });
      continue;
    }

    try {
      const importedOk = approvedCatalogCableCanCalculate(
        readinessLine.importedCable || {
          materialNumber: line.materialNumber,
          cableMasterApprovalStatus: 'APPROVED',
          bomLineCount: 0,
          unresolvedBomConflictCount: 0,
        }
      );
      // UX-1b: VIP Calculate auto-creates/regenerates Version A drum schedule (source=AUTO, tolerance 0).
      // MANUAL customer plans are never touched. Cable Master tolerance is never written.
      const lineLengthM = Number(line.requestedLengthMeters || line.cuttingLengthMeters || 0);
      const existingSchedule = parseInquiryDrumSchedule(line.drumSchedule);
      if (
        line.materialNumber &&
        !line.v2CurrentDrumPlanId &&
        shouldAutoOptimizeVipDrumPlan({ lengthM: lineLengthM, schedule: existingSchedule })
      ) {
        try {
          const { autoOptimizeInquiryLineDrumSchedule } = await import('./commercialRepository');
          const auto = await autoOptimizeInquiryLineDrumSchedule(
            inquiry.id,
            line.id,
            { totalLengthM: lineLengthM, cableTolerancePercent: 0, planSource: 'AUTO' },
            actor
          );
          line.drumSchedule = auto.line.drumSchedule as never;
          line.drumType = auto.line.drumType as never;
          if (auto.line.cuttingLengthMeters != null) {
            line.cuttingLengthMeters = auto.line.cuttingLengthMeters as never;
          }
          if (auto.line.requestedLengthMeters != null) {
            line.requestedLengthMeters = auto.line.requestedLengthMeters as never;
          }
          if (auto.line.cableTolerancePercent != null) {
            line.cableTolerancePercent = auto.line.cableTolerancePercent as never;
          }
        } catch {
          // Best effort — Calculate continues; readiness may still WARN on DRUM_PLAN_REQUIRED.
        }
      }

      let effectiveDrumType = line.drumType;
      if (!effectiveDrumType && line.materialNumber) {
        try {
          const cableMaster = await prisma.cableMaster.findUnique({
            where: { materialNumber: line.materialNumber },
            select: { diameter: true, weight: true },
          });
          const diameter = Number(cableMaster?.diameter);
          const weight = Number(cableMaster?.weight);
          const cuttingLength = Number(line.cuttingLengthMeters || line.requestedLengthMeters || 1000);
          if (diameter > 0 && weight > 0 && cuttingLength > 0) {
            const { listDrums } = await import('./masterDataRepository');
            const { optimizeDrumPlan } = await import('../domain/drumOptimizationService');
            const allDrums = await listDrums();
            const plan = optimizeDrumPlan({
              drums: allDrums,
              cable: { cableDiameterMm: diameter, approxWeightKgKm: weight },
              totalOrderLengthM: cuttingLength,
              cableTolerancePercent: Number(line.cableTolerancePercent || 0),
            });
            // Only a drum that holds the whole cutting length: a plan that splits it names drums that cannot.
            if (plan.outcome === 'RECOMMENDED' && plan.lines.length === 1 && plan.lines[0].numberOfDrums === 1 && plan.lines[0].drumCode) {
              effectiveDrumType = plan.lines[0].drumCode;
              await prisma.commercialInquiryLine.update({
                where: { id: line.id },
                data: {
                  drumType: effectiveDrumType,
                  cuttingLengthMeters: line.cuttingLengthMeters ?? cuttingLength,
                },
              });
              line.drumType = effectiveDrumType;
              if (line.cuttingLengthMeters == null) {
                line.cuttingLengthMeters = cuttingLength as never;
              }
            }
          }
        } catch {
          // Auto drum optimization best effort — does not block calculation
        }
      }

      const usePathA = importedOk && !line.v2CurrentDrumPlanId;
      if (usePathA) {
        const built = buildCostingRequestFromInquiryLine(
          {
            materialNumber: line.materialNumber,
            cableVersionId: line.cableVersionId,
            requestedQuantity: Number(line.requestedQuantity),
            requestedLengthMeters: Number(line.requestedLengthMeters),
            cuttingLengthMeters: line.cuttingLengthMeters != null ? Number(line.cuttingLengthMeters) : null,
            drumType: effectiveDrumType || line.drumType,
            cableTolerancePercent:
              line.cableTolerancePercent != null ? Number(line.cableTolerancePercent) : null,
            drumSchedule: line.drumSchedule as Record<string, unknown> | null,
          },
          {
            currency: inquiry.currency,
            inquiryDate: inquiry.inquiryDate,
            incoterms: inquiry.incoterms,
            commercialMetadata: meta,
          },
          { previewOnly: false }
        );
        if ('error' in built) {
          anyCostingFailed = true;
          gates = appendCostingGateResults(gates, line.lineNumber, [built.error], 'NOT_READY');
          lineOutcomes.push({
            lineId: line.id,
            lineNumber: line.lineNumber,
            costingStatus: 'NOT_READY',
            persisted: false,
            blockingReasons: [built.error],
            errorCode: 'NOT_READY',
          });
        } else {
          // Approved catalog cable (Flow A): a missing or unpriced BOM component warns, it never blocks.
          const pathA = await executeCostingForInquiryLine({ ...built, tolerateMissingRawMaterials: true }, actor, {
            persist: true,
            inquiryId: inquiry.id,
            inquiryLineId: line.id,
          });
          const refreshed = await prisma.commercialInquiryLine.findUnique({ where: { id: line.id } });
          if (pathA.status === 'NOT_READY') {
            anyCostingFailed = true;
            gates = appendCostingGateResults(gates, line.lineNumber, pathA.blockingReasons, pathA.errorCode);
            lineOutcomes.push({
              lineId: line.id,
              lineNumber: line.lineNumber,
              costingStatus: 'NOT_READY',
              persisted: Boolean(pathA.persisted),
              blockingReasons: pathA.blockingReasons,
              errorCode: pathA.errorCode,
            });
          } else {
            gates = appendCostingGateResults(gates, line.lineNumber, []);
            for (const item of pathA.unpricedMaterials || []) {
              unpricedMaterials.push({ ...item, lineNumber: line.lineNumber });
            }
            lineOutcomes.push({
              lineId: line.id,
              lineNumber: line.lineNumber,
              costingStatus: 'READY',
              persisted: Boolean(pathA.persisted),
              blockingReasons: pathA.calculationWarnings || [],
              calculationId: refreshed?.costingCalculationId || undefined,
              costingRunId: refreshed?.costingRunId || pathA.costingRunId,
            });
          }
        }
      } else {
      const costing = await calculateV2CostingRun(inquiry.id, line.id, actor);
      if (costing.status === 'NOT_READY') {
        anyCostingFailed = true;
        gates = appendCostingGateResults(
          gates,
          line.lineNumber,
          costing.blockingReasons,
          costing.errorCode
        );
        lineOutcomes.push({
          lineId: line.id,
          lineNumber: line.lineNumber,
          costingStatus: 'NOT_READY',
          persisted: false,
          blockingReasons: costing.blockingReasons,
          errorCode: costing.errorCode,
        });
      } else {
        gates = appendCostingGateResults(gates, line.lineNumber, []);
        lineOutcomes.push({
          lineId: line.id,
          lineNumber: line.lineNumber,
          costingStatus: 'READY',
          persisted: costing.persisted,
          blockingReasons: [],
          calculationId: costing.calculationId,
          costingRunId: costing.costingRunId,
        });
      }
      }
    } catch (err) {
      anyCostingFailed = true;
      const coded = err as Error & { code?: string; blockingReasons?: string[] };
      const reasons = coded.blockingReasons || [coded.message];
      gates = appendCostingGateResults(gates, line.lineNumber, reasons, coded.code);
      lineOutcomes.push({
        lineId: line.id,
        lineNumber: line.lineNumber,
        costingStatus: 'NOT_READY',
        persisted: false,
        blockingReasons: reasons,
        errorCode: coded.code,
      });
    }
  }

  if (anyCostingFailed) {
    const blockingReasons = gates.filter((g) => g.status === 'BLOCK').map((g) => g.message);
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'VIP_CALCULATE_BLOCKED',
      newValue: { gates, blockingReasons, phase: 'COSTING' },
      message: `VIP calculate blocked at costing for ${inquiry.inquiryNumber}`,
    });

    emitDomainEvent({
      type: 'INQUIRY_CALCULATION_BLOCKED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      actorId: actor.id,
      actorName: actor.name || actor.email,
      payload: { gates, blockingReasons, phase: 'COSTING' },
    });

    return {
      status: 'PARTIAL',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      gates,
      blockingReasons,
      optionalComponents,
      optionalWarnings,
      lines: lineOutcomes,
      quotation: null,
      financialOffer: null,
      decision5Status: DECISION5_STATUS,
      idempotent: false,
    };
  }

  const draftQuotation = await createV2QuotationDraftForVipCalculate(inquiry.id, actor);
  quotationCreated = vipQuotationDraftWasCreated({
    existingId: existingQuotation?.id,
    existingIssued: Boolean(existingQuotation && isQuotationIssued(existingQuotation)),
    returnedId: draftQuotation.id,
  });

  if (quotationCreated) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialQuotation',
      // The draft has no quotation number yet (reserved at "Approve & Send to Sales"): audit it by id.
      entityId: realQuotationNumber(draftQuotation) ? `${draftQuotation.quotationNumber}-V${draftQuotation.versionNo}` : draftQuotation.id,
      action: 'VIP_QUOTATION_DRAFT_CREATED',
      newValue: { inquiryNumber: inquiry.inquiryNumber, workflowChannel: draftQuotation.workflowChannel },
      message: `VIP quotation draft created for ${inquiry.inquiryNumber}`,
    });

    emitDomainEvent({
      type: 'QUOTATION_DRAFT_CREATED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      actorId: actor.id,
      actorName: actor.name || actor.email,
      payload: {
        quotationId: draftQuotation.id,
        quotationNumber: realQuotationNumber(draftQuotation),
        versionNo: draftQuotation.versionNo,
      },
    });
  }

  const pricedQuotation = await persistV2QuotationPricingForVipCalculate(inquiry.id, actor, {
    vipCalculateSnapshot: buildVipCalculateSnapshot(optionalComponents),
  });
  // Owner decision 24 Dec: the price is worked out as before when data is missing, and the answer says so.
  const priced = { ...pricedQuotation, inquiry };
  const priceWarnings = isInternalActor(actor) ? staffPriceWarnings(priced) : missingDataPriceWarnings(priced);
  const warned = priceWarnings.length > 0 ? { priceWarnings } : {};

  let financialOffer: VipCalculateResult['financialOffer'] = null;
  try {
    const offer = await createFinancialOfferSnapshot({ inquiryId: inquiry.id }, actor);
    financialOffer = {
      id: offer.snapshot.id,
      inquiryTotal: offer.snapshot.inquiryTotal,
      created: offer.created,
    };
    gates = [
      ...gates,
      {
        gate: 'FINANCIAL_OFFER',
        status: 'PASS',
        message: 'Financial offer snapshot generated.',
        code: 'FINANCIAL_OFFER_GENERATED',
      },
    ];
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'FinancialOfferSnapshot',
      entityId: offer.snapshot.id,
      action: 'FINANCIAL_OFFER_GENERATED',
      newValue: {
        inquiryNumber: inquiry.inquiryNumber,
        quotationNumber: realQuotationNumber(pricedQuotation),
        inquiryTotal: offer.snapshot.inquiryTotal,
      },
      message: `Financial offer generated for ${inquiry.inquiryNumber}`,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Financial offer could not be generated from priced quotation snapshots.';
    gates = [
      ...gates,
      {
        gate: 'FINANCIAL_OFFER',
        status: 'BLOCK',
        message,
        code: 'FINANCIAL_OFFER_BLOCKED',
      },
    ];
    const blockingReasons = [message];
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'VIP_CALCULATE_BLOCKED',
      newValue: { gates, blockingReasons, phase: 'FINANCIAL_OFFER' },
      message: `VIP calculate blocked at financial offer for ${inquiry.inquiryNumber}`,
    });
    emitDomainEvent({
      type: 'INQUIRY_CALCULATION_BLOCKED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      actorId: actor.id,
      actorName: actor.name || actor.email,
      payload: { gates, blockingReasons, phase: 'FINANCIAL_OFFER' },
    });
    return {
      status: 'QUOTATION_BLOCKED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      gates,
      blockingReasons,
      optionalComponents,
      optionalWarnings,
      lines: lineOutcomes,
      quotation: null,
      financialOffer: null,
      decision5Status: DECISION5_STATUS,
      idempotent: false,
      ...warned,
    };
  }

  const calculateSnapshot = buildVipCalculateSnapshot(optionalComponents);
  await prisma.commercialInquiry.update({
    where: { id: inquiry.id },
    data: {
      commercialMetadata: JSON.parse(
        JSON.stringify({
          ...meta,
          vipLastCalculateSnapshot: calculateSnapshot,
        })
      ),
    },
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'VIP_CALCULATE_COMPLETED',
    newValue: {
      quotationNumber: realQuotationNumber(pricedQuotation),
      quotationCreated,
      financialOfferId: financialOffer.id,
      lineCount: lineOutcomes.length,
      optionalWarningCount: optionalWarnings.length,
    },
    message: `VIP calculate completed for ${inquiry.inquiryNumber}`,
  });

  emitDomainEvent({
    type: 'INQUIRY_CALCULATION_COMPLETED',
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    actorId: actor.id,
    actorName: actor.name || actor.email,
    payload: {
      quotationNumber: realQuotationNumber(pricedQuotation),
      quotationCreated,
      financialOfferId: financialOffer.id,
    },
  });

  return {
    status: 'COMPLETED',
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    gates,
    blockingReasons: optionalWarnings,
    optionalComponents,
    optionalWarnings,
    lines: lineOutcomes,
    unpricedMaterials: unpricedMaterials.length ? unpricedMaterials : undefined,
    partial: unpricedMaterials.length > 0,
    quotation: {
      id: pricedQuotation.id,
      // "Draft" until Sales issues the offer: Calculate never shows a quotation number.
      quotationNumber: customerOfferNumberLabel(pricedQuotation),
      versionNo: pricedQuotation.versionNo,
      status: pricedQuotation.status,
      created: quotationCreated,
    },
    financialOffer,
    decision5Status: DECISION5_STATUS,
    idempotent: !quotationCreated && !options?.recalculate,
    ...warned,
  };
}

export async function calculateInquiry(
  inquiryId: string,
  actor: RequestActor,
  options?: { recalculate?: boolean }
): Promise<VipCalculateResult> {
  const target = await preparePortalCalculateTarget(inquiryId, actor);
  try {
    const result = await calculateInquiryOnTarget(target.inquiryId, actor, options);
    if (result.status === 'COMPLETED') await saveContainerChoice(target.inquiryId);
    const settled = await finishPortalCalculate({
      inquiryId: target.inquiryId,
      supersededInquiryId: target.supersededInquiryId,
      fingerprint: target.fingerprint,
      acceptedAt: target.acceptedAt,
      completed: result.status === 'COMPLETED',
    });
    if (result.status === 'COMPLETED' && actor.id) {
      try {
        const { createUserNotification } = await import('./userNotificationService');
        await createUserNotification({
          userAccountId: actor.id,
          title: 'Your draft commercial offer is ready',
          message: `A draft commercial offer was generated for ${settled.inquiryNumber}. Its quotation number appears once Sales issues the offer.`,
          eventCode: 'QUOTATION_GENERATED',
          entityType: 'CommercialInquiry',
          entityId: settled.inquiryId,
        });
      } catch {
        // A notification must not roll back a completed calculation.
      }
    }
    return { ...result, inquiryId: settled.inquiryId, inquiryNumber: settled.inquiryNumber };
  } catch (err) {
    await finishPortalCalculate({
      inquiryId: target.inquiryId,
      supersededInquiryId: target.supersededInquiryId,
      fingerprint: target.fingerprint,
      acceptedAt: target.acceptedAt,
      completed: false,
    }).catch(() => undefined);
    throw err;
  }
}
