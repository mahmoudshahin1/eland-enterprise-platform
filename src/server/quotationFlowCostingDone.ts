/**
 * Costing done on a Sales quotation that went through the Technical Office (V2_CONFIGURATION channel).
 *
 * The Technical Office engineer saved each cable's Cutting & Drums (the line's drum schedule) and its tolerance;
 * Sales then needs the V2 records the offer gates read: a cutting-length plan and a CONFIRMED drum plan on every
 * line, and a LOCKED V2 costing calculation with a material cost. Costing done builds the plans from the
 * engineer's data, with the same validation the V2 cutting and drum screens use, and costs each line with the V2
 * costing engine on those plans, so Sales can Price, Approve and Issue.
 *
 * Two phases, so nothing is half-written:
 *  - prepareCostingDone reads and validates everything outside the transaction and returns either every line
 *    that cannot be costed (with the reason) or the rows to write, with their ids decided up front;
 *  - writeCostingDone runs inside the Costing done transaction, under the quotation row lock, checks that
 *    nothing it read has changed since, and writes.
 *
 * Re-pressing (or a later round after a re-release) supersedes cleanly: the line's requirements get a new
 * version, a requirement for a cutting length the engineer no longer uses is deleted, new cutting plans are
 * added, every CONFIRMED drum plan of the line becomes SUPERSEDED and the new one is CONFIRMED, and the line
 * points at the new records.
 */
import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { freeLineScopedId } from './lineScopedRecordId';
import { loadActiveDrums } from './v2DrumPlanRepository';
import { applyLaggingToPlanLines } from './lagging/laggingPlan';
import { drumRowsForCosting, packingCostingFacts } from './packing/linePackingCosting';
import { loadImportedCableCalculationEvidence } from './importedCableCalculationEvidence';
import {
  assessBomGovernanceBoundary,
  evaluateDownstreamGates,
} from '../components/cable-configurator/v2/services/v2CableConfigurationService';
import { buildDrumSelectionHandoff, validateV2CuttingLength } from '../domain/v2CuttingLengthService';
import {
  assertDrumSelectionContext,
  buildDrumPlanHandoffDto,
  mapAuthoritativePlanToPersistData,
  previewManualDrumPlan,
  type DrumPlanHandoffDto,
  type MappedDrumPlanPersistData,
  type V2DrumPlanValidationMessage,
} from '../domain/v2DrumPlanService';
import type { AuthoritativeDrumPlan } from '../domain/drumOptimizationService';
import { effectiveLineTolerance, technicalLineEngineering } from '../domain/technicalOfficeLine';
import { linesUsingPendingCable } from './cableLibrary/quotationCableUse';
import { cableNotCostedReason } from '../domain/cableMasterApproval';
import { isQuotableCableApproval, lineNewCablePending } from '../domain/cableLibrary/lineNewCable';
import { isLineAwaitingTechnicalOffice } from '../domain/customCableWorkflow';
import { metalHeaderPatchFromPublished } from '../domain/cableMetalPriceResolution';
import { buildV2CostingRequestFromHandoff, buildV2LineageStamp, V2_COSTING_WORKFLOW_CHANNEL } from '../domain/v2CostingRequestService';
import { inquiryMetalPriceSnapshotInputs } from './marketMetalPriceDefaultRepository';
import {
  allocateInquiryLineCostingNumbersTx,
  auditInquiryLineCosting,
  computeInquiryLineCosting,
  persistInquiryLineCostingTx,
  type ComputedInquiryLineCosting,
} from './costingOrchestrationService';
import { readDrumStandardLengths, standardLengthOf } from '../domain/costing/costSheetDrumStandardLength';
import { ALARM_BOM_CONFLICT, ALARM_BOM_MISSING, ALARM_ESTIMATE_SETTINGS_MISSING, pricingAlarmLabel } from '../domain/pricingAlarms';
import { costSheetScrapInputsKey } from '../domain/costing/costSheetBomScrap';
import {
  NO_CABLES_TO_COST,
  cuttingToleranceOf,
  groupDrumRowsByCuttingLength,
  technicalDrumRows,
  type CuttingLengthGroup,
} from '../domain/costingDonePlan';

export interface CostingDoneRefusal {
  lineNumber: number;
  reason: string;
}

type Tx = Prisma.TransactionClient;

/**
 * The standardProductionLengthM column of a drum plan line (migration 20261219130000) as a write field; cast so it
 * compiles before the Prisma client is generated again. Null leaves it empty.
 */
function drumStandardLengthData(value: number | null): Record<string, Prisma.Decimal> {
  return value == null ? {} : { standardProductionLengthM: new Prisma.Decimal(String(value)) };
}
type Db = Tx | NonNullable<ReturnType<typeof getPrisma>>;

const SOURCE_NOTE = 'Built on Costing done from the Technical Office Cutting & Drums.';

/** What must still be as it was read when the write runs (under the quotation lock). */
interface LineFingerprint {
  lineId: string;
  value: string;
}

interface SnapshotPlan {
  id: string;
  snapshotId: string;
  versionNo: number;
  /** Null when the line's current snapshot is reused as it is. */
  create: Prisma.V2ConfigurationSnapshotUncheckedCreateInput | null;
}

interface RequirementPlan {
  id: string;
  /** True when an existing requirement (same sequence on the line) gets a new version. */
  existing: boolean;
  requirementId: string;
  sequenceNo: number;
  versionNo: number;
  data: {
    nominalLengthM: number;
    toleranceMode: 'NONE' | 'POSITIVE' | 'NEGATIVE' | 'SYMMETRIC';
    positiveTolerancePercent: number;
    negativeTolerancePercent: number;
    minLengthM: number;
    maxLengthM: number;
    requestedDrumCount: number;
  };
}

interface CuttingPlanPlan {
  id: string;
  planId: string;
  versionNo: number;
  requirementId: string;
  data: {
    nominalLengthM: number;
    tolerancePercent: number;
    toleranceMode: 'NONE' | 'POSITIVE' | 'NEGATIVE' | 'SYMMETRIC';
    positiveTolerancePercent: number;
    negativeTolerancePercent: number;
    requestedDrumCount: number;
    minLengthM: number;
    maxLengthM: number;
    validationStatus: string;
    validationMessages: unknown;
  };
}

interface DrumPlanPlan {
  id: string;
  planId: string;
  versionNo: number;
  mapped: MappedDrumPlanPersistData;
  /** Requirement id of each mapped line, in order. */
  lineRequirementIds: string[];
  selectionSource: string | null;
  /**
   * Costing's standard production length of each mapped line, in order (null = none), from the quotation's metadata;
   * set when the line is costed and written to V2DrumPlanLine.standardProductionLengthM.
   */
  standardLengthsM?: Array<number | null>;
}

export interface PreparedCostingDoneLine {
  lineId: string;
  lineNumber: number;
  materialNumber: string;
  snapshot: SnapshotPlan;
  requirements: RequirementPlan[];
  /** Requirements of the line beyond the engineer's cutting lengths: deleted. */
  retiredRequirementIds: string[];
  cuttingPlans: CuttingPlanPlan[];
  drumPlan: DrumPlanPlan;
  /** The CONFIRMED drum plan handoff the write produces (what V2 costing reads). */
  handoff: DrumPlanHandoffDto;
  fingerprint: LineFingerprint;
  /** The V2 costing of the line on these plans, computed and not yet saved. */
  costing: ComputedInquiryLineCosting | null;
  /** What is wrong with the cable's BOM, as alarm codes saved on the line (BOM_MISSING, BOM_CONFLICT); it does not stop the step. */
  bomAlarms: string[];
}

type MetalInputs = NonNullable<Awaited<ReturnType<typeof inquiryMetalPriceSnapshotInputs>>>;

export interface PreparedCostingDone {
  inquiryId: string;
  inquiryNumber: string;
  lines: PreparedCostingDoneLine[];
  /** Published metal rates the costing used where the quotation header had none (saved with the step). */
  metal: { quotes: MetalInputs['quotes']; required: MetalInputs['required']; patch: Record<string, unknown> } | null;
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

const num = (value: unknown): number | null => {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const round3 = (n: number | null) => (n == null ? null : Math.round(n * 1000) / 1000);

/** The lines of the version that Costing done covers (those still with the Technical Office are not quoted). */
async function loadCostingLines(db: Db, inquiryId: string) {
  const lines = await db.commercialInquiryLine.findMany({
    where: { inquiryId },
    orderBy: { lineNumber: 'asc' },
    select: {
      id: true,
      lineNumber: true,
      status: true,
      materialNumber: true,
      technicalOfficeRequestId: true,
      configurationPayload: true,
      drumSchedule: true,
      cableTolerancePercent: true,
      cableDescription: true,
      v2CurrentSnapshotId: true,
      v2CurrentCuttingPlanId: true,
      v2CurrentDrumPlanId: true,
      updatedAt: true,
      inquiry: { select: { commercialMetadata: true } },
    },
  });
  return lines.filter((line) => !isLineAwaitingTechnicalOffice(line));
}

type CostingLine = Awaited<ReturnType<typeof loadCostingLines>>[number];

/**
 * Everything on a line the prepared rows depend on: the line itself (any save bumps updatedAt), its V2
 * requirements and the newest V2 versions. A change between prepare and write is a conflict, not a silent overwrite.
 */
async function lineFingerprint(db: Db, line: Pick<CostingLine, 'id' | 'updatedAt'>): Promise<LineFingerprint> {
  const [requirements, snapshot, cutting, drum] = await Promise.all([
    db.v2CuttingLengthRequirement.findMany({
      where: { inquiryLineId: line.id },
      orderBy: { sequenceNo: 'asc' },
      select: { id: true, sequenceNo: true, versionNo: true, status: true },
    }),
    db.v2ConfigurationSnapshot.findFirst({ where: { inquiryLineId: line.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }),
    db.v2CuttingLengthPlan.findFirst({ where: { inquiryLineId: line.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }),
    db.v2DrumPlan.findFirst({ where: { inquiryLineId: line.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }),
  ]);
  return {
    lineId: line.id,
    value: JSON.stringify({
      updatedAt: line.updatedAt.toISOString(),
      requirements: requirements.map((r) => [r.id, r.sequenceNo, r.versionNo, r.status]),
      snapshot: snapshot?.versionNo ?? 0,
      cutting: cutting?.versionNo ?? 0,
      drum: drum?.versionNo ?? 0,
    }),
  };
}

function drumPlanErrorReason(plan: AuthoritativeDrumPlan, mapped: MappedDrumPlanPersistData): string {
  const reconciliationError = mapped.quantityReconciliation.messages.find((m) => m.severity === 'error')?.message;
  const reason = plan.blockingReasons[0] || reconciliationError || plan.lines.find((l) => l.validationStatus !== 'VALID')?.validationReasons[0];
  return `the drums do not hold the cable: ${reason || 'the drum plan is not valid'}`;
}

/** Merges the drum plan of each cutting length into the line's one drum plan. */
function mergeDrumPlans(parts: Array<{ group: CuttingLengthGroup; plan: AuthoritativeDrumPlan; mapped: MappedDrumPlanPersistData }>): {
  mapped: MappedDrumPlanPersistData;
  groupOfLine: CuttingLengthGroup[];
} {
  const first = parts[0];
  if (parts.length === 1) return { mapped: first.mapped, groupOfLine: first.mapped.lines.map(() => first.group) };
  const lines: MappedDrumPlanPersistData['lines'] = [];
  const groupOfLine: CuttingLengthGroup[] = [];
  for (const part of parts) {
    for (const line of part.mapped.lines) {
      lines.push({ ...line, lineNo: lines.length + 1 });
      groupOfLine.push(part.group);
    }
  }
  const messages: V2DrumPlanValidationMessage[] = parts.flatMap((p) => p.mapped.quantityReconciliation.messages);
  const statuses = parts.map((p) => p.mapped.validationStatus);
  const reconciliationStatuses = parts.map((p) => p.mapped.quantityReconciliation.status);
  const engineeringSnapshot: AuthoritativeDrumPlan = {
    ...first.plan,
    totalLengthM: parts.reduce((n, p) => n + p.plan.totalLengthM, 0),
    lines: parts.flatMap((p) => p.plan.lines),
    isValid: parts.every((p) => p.plan.isValid),
    blockingReasons: parts.flatMap((p) => p.plan.blockingReasons),
    rankingNotes: parts.flatMap((p) => p.plan.rankingNotes),
  };
  return {
    groupOfLine,
    mapped: {
      selectionMethod: first.mapped.selectionMethod,
      cableTolerancePercent: first.mapped.cableTolerancePercent,
      totalPlannedLengthM: parts.reduce((n, p) => n + p.mapped.totalPlannedLengthM, 0),
      drumCount: parts.reduce((n, p) => n + p.mapped.drumCount, 0),
      remainderLengthM: parts.reduce((n, p) => n + p.mapped.remainderLengthM, 0),
      validationStatus: statuses.includes('ERROR') ? 'ERROR' : statuses.includes('WARNING') ? 'WARNING' : 'VALID',
      quantityReconciliation: {
        status: reconciliationStatuses.find((s) => s !== 'OK') ?? 'OK',
        messages,
        totalScheduledM: parts.reduce((n, p) => n + p.mapped.quantityReconciliation.totalScheduledM, 0),
        remainderLengthM: parts.reduce((n, p) => n + p.mapped.quantityReconciliation.remainderLengthM, 0),
        targetLengthM: parts.reduce((n, p) => n + p.mapped.quantityReconciliation.targetLengthM, 0),
      },
      engineeringSnapshot,
      lines,
    },
  };
}

async function prepareLine(
  inquiryNumber: string,
  line: CostingLine,
  actor: RequestActor,
  /** The lines whose cable is not in the master yet and is used here all the same. */
  pendingHere: ReadonlySet<string>
): Promise<{ refusal: string } | { prepared: PreparedCostingDoneLine }> {
  const prisma = prismaOrThrow();
  // Taken first, before anything below reads the line's V2 records: a change made while this line is being
  // prepared then shows as a different fingerprint at write time instead of slipping in unnoticed.
  const fingerprint = await lineFingerprint(prisma, line);
  const materialNumber = String(line.materialNumber ?? '').trim();
  if (!materialNumber) {
    const pending = lineNewCablePending(line.configurationPayload);
    return {
      refusal: pending
        ? `the new cable ${pending.materialNumber} is waiting for the Technical Office manager's approval`
        : 'the Technical Office has not chosen a cable for this line',
    };
  }
  const cable = await prisma.cableMaster.findUnique({ where: { materialNumber } });
  if (!cable) return { refusal: `cable ${materialNumber} is not in the Cable Master` };
  if (!isQuotableCableApproval(cable.approvalStatus) && !pendingHere.has(line.id)) {
    return { refusal: cableNotCostedReason(materialNumber, cable.approvalStatus) ?? `cable ${materialNumber} is not approved (${cable.approvalStatus})` };
  }
  const evidence = await loadImportedCableCalculationEvidence(materialNumber);
  // Owner decision (24 Dec): a cable with no BOM, or with BOM conflicts nobody decided, is marked and Costing done goes on.
  const bomAlarms =
    evidence.bomLineCount === 0
      ? [ALARM_BOM_MISSING]
      : assessBomGovernanceBoundary(evidence.unresolvedBomConflictCount).blocked
        ? [ALARM_BOM_CONFLICT]
        : [];

  const tolerance = effectiveLineTolerance(line);
  const drumRows = technicalDrumRows(line.drumSchedule, tolerance);
  if (drumRows.problem) return { refusal: `Cutting & Drums: ${drumRows.problem}` };
  if (drumRows.rows.length === 0) return { refusal: 'the Technical Office saved no drums (Cutting & Drums) for this cable' };

  const engineering = technicalLineEngineering({
    masterDiameterMm: cable.diameter,
    masterWeightKgPerKm: cable.weight,
    configurationPayload: line.configurationPayload,
    description: line.cableDescription,
  });
  if (!engineering.diameterMm || !engineering.weightKgPerKm || engineering.source === 'ESTIMATE' || engineering.source === null) {
    return { refusal: `cable ${materialNumber} has no diameter and weight, so its drums cannot be checked` };
  }
  const diameter = round3(engineering.diameterMm)!;
  const weight = round3(engineering.weightKgPerKm)!;

  // The configuration snapshot: the line's current one when it already describes this cable, else a new version.
  const current = line.v2CurrentSnapshotId
    ? await prisma.v2ConfigurationSnapshot.findFirst({ where: { id: line.v2CurrentSnapshotId, inquiryLineId: line.id } })
    : null;
  const gatesOpen = (gates: unknown, ...names: string[]) =>
    Boolean(gates && typeof gates === 'object' && names.every((n) => (gates as Record<string, unknown>)[n] === true));
  const reusable =
    current &&
    current.cableMaterialNumber === materialNumber &&
    current.flowState === 'VALID' &&
    current.catalogAuthoritative &&
    !current.bomGovernanceBlocked &&
    current.engineeringStatus !== 'ENGINEERING_BLOCKED' &&
    gatesOpen(current.downstreamGates, 'cuttingLength', 'drumSelection', 'costing') &&
    round3(num(current.estimatedDiameterMm)) === diameter &&
    round3(num(current.estimatedWeightKgKm)) === weight;

  let snapshot: SnapshotPlan;
  if (reusable && current) {
    snapshot = { id: current.id, snapshotId: current.snapshotId, versionNo: current.versionNo, create: null };
  } else {
    const latest = await prisma.v2ConfigurationSnapshot.findFirst({
      where: { inquiryLineId: line.id },
      orderBy: { versionNo: 'desc' },
      select: { versionNo: true },
    });
    const versionNo = (latest?.versionNo ?? 0) + 1;
    const snapshotId = await freeLineScopedId(`v2cfg-${inquiryNumber}-L${line.lineNumber}-v${versionNo}`, line.id, async (id) =>
      Boolean(await prisma.v2ConfigurationSnapshot.findUnique({ where: { snapshotId: id }, select: { id: true } }))
    );
    const selections = {
      materialNumber,
      itemCode: cable.itemCode,
      customerCode: cable.customerCode,
      family: cable.family,
      voltage: cable.voltage,
      conductor: cable.conductor,
      conductorSize: cable.conductorSize,
      cores: cable.cores,
      insulation: cable.insulation,
      screen: cable.screen,
      armour: cable.armour,
      sheath: cable.sheath,
      source: 'TECHNICAL_OFFICE_COSTING_DONE',
    };
    const downstreamGates = evaluateDownstreamGates({
      flowState: 'VALID',
      validationStatus: 'EXISTING_APPROVED',
      catalogAuthoritative: true,
      bomGovernanceBlocked: false,
      matchingCable: { materialNumber } as Parameters<typeof evaluateDownstreamGates>[0]['matchingCable'],
    });
    const id = randomUUID();
    snapshot = {
      id,
      snapshotId,
      versionNo,
      create: {
        id,
        snapshotId,
        versionNo,
        inquiryLineId: line.id,
        cableMaterialNumber: materialNumber,
        itemCode: cable.itemCode,
        customerCode: cable.customerCode,
        selections: selections as Prisma.InputJsonValue,
        configInput: selections as Prisma.InputJsonValue,
        validationStatus: 'EXISTING_APPROVED',
        flowState: 'VALID',
        engineeringStatus: cable.approvalStatus,
        summaryDescription: cable.description || line.cableDescription,
        estimatedDiameterMm: diameter,
        estimatedWeightKgKm: weight,
        catalogSource: 'POSTGRESQL',
        catalogAuthoritative: true,
        bomGovernanceBlocked: false,
        unresolvedBomConflictCount: evidence.unresolvedBomConflictCount,
        downstreamGates: downstreamGates as Prisma.InputJsonValue,
        actorId: actor.id || null,
        actorEmail: actor.email || null,
        actorRole: actor.userType || null,
      },
    };
  }

  // One cutting-length requirement and plan per cutting length the engineer used, longest first.
  const groups = groupDrumRowsByCuttingLength(drumRows.rows);
  const toleranceSpec = cuttingToleranceOf(tolerance);
  const [existingRequirements, latestCutting, latestDrum] = await Promise.all([
    prisma.v2CuttingLengthRequirement.findMany({ where: { inquiryLineId: line.id }, orderBy: { sequenceNo: 'asc' } }),
    prisma.v2CuttingLengthPlan.findFirst({ where: { inquiryLineId: line.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }),
    prisma.v2DrumPlan.findFirst({ where: { inquiryLineId: line.id }, orderBy: { versionNo: 'desc' }, select: { versionNo: true } }),
  ]);
  const requirements: RequirementPlan[] = [];
  const cuttingPlans: CuttingPlanPlan[] = [];
  const handoffs: ReturnType<typeof buildDrumSelectionHandoff>[] = [];
  let cuttingVersion = latestCutting?.versionNo ?? 0;
  for (const group of groups) {
    const validation = validateV2CuttingLength({
      nominalLengthM: group.nominalLengthM,
      tolerancePercent: toleranceSpec.positiveTolerancePercent,
      toleranceMode: toleranceSpec.toleranceMode,
      positiveTolerancePercent: toleranceSpec.positiveTolerancePercent,
      negativeTolerancePercent: toleranceSpec.negativeTolerancePercent,
      snapshot: {
        id: snapshot.id,
        snapshotId: snapshot.snapshotId,
        versionNo: snapshot.versionNo,
        flowState: 'VALID',
        catalogAuthoritative: true,
        cableMaterialNumber: materialNumber,
        estimatedDiameterMm: diameter,
        estimatedWeightKgKm: weight,
        downstreamGates: { cuttingLength: true },
        selections: { voltage: cable.voltage, armour: cable.armour },
      },
      lineCurrentSnapshotId: snapshot.id,
    });
    if (validation.validationStatus === 'ERROR') {
      const message = validation.validationMessages.find((m) => m.severity === 'error')?.message;
      return { refusal: `cutting length ${group.nominalLengthM} m is not valid: ${message || 'cutting length validation failed'}` };
    }
    const existing = existingRequirements.find((r) => r.sequenceNo === group.sequenceNo);
    const requirementDbId = existing?.id ?? randomUUID();
    const requirementId =
      existing?.requirementId ??
      (await freeLineScopedId(`v2clr-${inquiryNumber}-L${line.lineNumber}-R${group.sequenceNo}`, line.id, async (id) =>
        Boolean(await prisma.v2CuttingLengthRequirement.findUnique({ where: { requirementId: id }, select: { id: true } }))
      ));
    requirements.push({
      id: requirementDbId,
      existing: Boolean(existing),
      requirementId,
      sequenceNo: group.sequenceNo,
      versionNo: existing ? existing.versionNo + 1 : 1,
      data: {
        nominalLengthM: validation.nominalLengthM,
        toleranceMode: validation.toleranceMode,
        positiveTolerancePercent: validation.positiveTolerancePercent,
        negativeTolerancePercent: validation.negativeTolerancePercent,
        minLengthM: validation.minLengthM,
        maxLengthM: validation.maxLengthM,
        requestedDrumCount: group.requestedDrumCount,
      },
    });
    cuttingVersion += 1;
    const planId = await freeLineScopedId(`v2cut-${inquiryNumber}-L${line.lineNumber}-v${cuttingVersion}`, line.id, async (id) =>
      Boolean(await prisma.v2CuttingLengthPlan.findUnique({ where: { planId: id }, select: { id: true } }))
    );
    const plan: CuttingPlanPlan = {
      id: randomUUID(),
      planId,
      versionNo: cuttingVersion,
      requirementId: requirementDbId,
      data: {
        nominalLengthM: validation.nominalLengthM,
        // The drum must hold the length plus the + tolerance only, as the Technical Office's Cutting & Drums checks
        // it (a shorter cut never needs more room). The validation's tolerancePercent is max(+, −); the + / − band
        // stays in the fields below.
        tolerancePercent: toleranceSpec.positiveTolerancePercent,
        toleranceMode: validation.toleranceMode,
        positiveTolerancePercent: validation.positiveTolerancePercent,
        negativeTolerancePercent: validation.negativeTolerancePercent,
        requestedDrumCount: group.requestedDrumCount,
        minLengthM: validation.minLengthM,
        maxLengthM: validation.maxLengthM,
        validationStatus: validation.validationStatus,
        validationMessages: validation.validationMessages,
      },
    };
    cuttingPlans.push(plan);
    handoffs.push(
      buildDrumSelectionHandoff({
        plan: {
          planId: plan.planId,
          versionNo: plan.versionNo,
          configurationSnapshotId: snapshot.id,
          configurationSnapshotIdString: snapshot.snapshotId,
          configurationSnapshotVersionNo: snapshot.versionNo,
          ...plan.data,
          cuttingLengthRequirementId: requirementDbId,
          notes: SOURCE_NOTE,
          capturedAt: new Date(),
        },
        snapshot: {
          cableMaterialNumber: materialNumber,
          itemCode: cable.itemCode,
          customerCode: cable.customerCode,
          estimatedDiameterMm: diameter,
          estimatedWeightKgKm: weight,
        },
        lineCurrentSnapshotId: snapshot.id,
      })
    );
  }

  // The drums of each cutting length, checked exactly as the V2 manual drum plan checks them.
  const parts: Array<{ group: CuttingLengthGroup; plan: AuthoritativeDrumPlan; mapped: MappedDrumPlanPersistData }> = [];
  for (const [i, group] of groups.entries()) {
    const handoff = handoffs[i];
    let context;
    try {
      context = assertDrumSelectionContext({
        handoff,
        lineCurrentCuttingPlanId: cuttingPlans[i].id,
        lineCurrentSnapshotId: snapshot.id,
        cuttingLengthPlanId: cuttingPlans[i].id,
        cuttingPlanConfigurationSnapshotId: snapshot.id,
        downstreamGates: { drumSelection: true },
        requirementCurrentCuttingPlanId: cuttingPlans[i].id,
        cuttingLengthRequirementId: requirements[i].id,
      });
    } catch (err) {
      return { refusal: `the drums for ${group.nominalLengthM} m cannot be planned: ${(err as Error).message}` };
    }
    const drums = await loadActiveDrums(actor, {
      cableMaterialNumber: materialNumber,
      customerCode: cable.customerCode,
      cuttingLengthM: group.nominalLengthM,
      cableDiameterMm: diameter,
      cableWeightKgKm: weight,
    });
    const plan = previewManualDrumPlan(context, drums, group.rows);
    const mapped = mapAuthoritativePlanToPersistData(context, plan, drums);
    if (mapped.validationStatus === 'ERROR') return { refusal: drumPlanErrorReason(plan, mapped) };
    parts.push({ group, plan, mapped });
  }
  const merged = mergeDrumPlans(parts);
  // R13-7B: a lagged drum row keeps its lagged empty and gross weight in the saved plan (the container study reads it from there).
  merged.mapped.lines = await applyLaggingToPlanLines(prisma, line, merged.mapped.lines);
  const drumVersion = (latestDrum?.versionNo ?? 0) + 1;
  const drumPlanId = await freeLineScopedId(`v2drum-${inquiryNumber}-L${line.lineNumber}-v${drumVersion}`, line.id, async (id) =>
    Boolean(await prisma.v2DrumPlan.findUnique({ where: { planId: id }, select: { id: true } }))
  );
  const requirementIdOfGroup = new Map(groups.map((g, i) => [g.sequenceNo, requirements[i].id]));
  const drumPlan: DrumPlanPlan = {
    id: randomUUID(),
    planId: drumPlanId,
    versionNo: drumVersion,
    mapped: merged.mapped,
    lineRequirementIds: merged.groupOfLine.map((g) => requirementIdOfGroup.get(g.sequenceNo)!),
    selectionSource: (() => {
      const schedule = line.drumSchedule && typeof line.drumSchedule === 'object' ? (line.drumSchedule as Record<string, unknown>) : null;
      return typeof schedule?.source === 'string' ? schedule.source : null;
    })(),
  };

  const firstCutting = cuttingPlans[0];
  const handoff = buildDrumPlanHandoffDto({
    inquiryLineId: line.id,
    plan: {
      id: drumPlan.id,
      planId: drumPlan.planId,
      versionNo: drumPlan.versionNo,
      lifecycleStatus: 'CONFIRMED',
      validationStatus: merged.mapped.validationStatus,
      selectionMethod: merged.mapped.selectionMethod,
      cableTolerancePercent: merged.mapped.cableTolerancePercent,
      totalPlannedLengthM: merged.mapped.totalPlannedLengthM,
      drumCount: merged.mapped.drumCount,
      remainderLengthM: merged.mapped.remainderLengthM,
      quantityReconciliationStatus: merged.mapped.quantityReconciliation.status,
      quantityReconciliationMessages: merged.mapped.quantityReconciliation.messages,
      cuttingLengthPlanId: firstCutting.id,
      cuttingLengthPlanIdString: firstCutting.planId,
      configurationSnapshotId: snapshot.id,
      configurationSnapshotIdString: snapshot.snapshotId,
      capturedAt: new Date(),
    },
    lines: merged.mapped.lines,
    cableMaterialNumber: materialNumber,
  });

  return {
    prepared: {
      lineId: line.id,
      lineNumber: line.lineNumber,
      materialNumber,
      snapshot,
      requirements,
      retiredRequirementIds: existingRequirements.filter((r) => r.sequenceNo > groups.length).map((r) => r.id),
      cuttingPlans,
      drumPlan,
      handoff,
      fingerprint,
      costing: null,
      bomAlarms,
    },
  };
}

const METAL_KEY = /^(copper|aluminium|metal)/i;
const metalFields = (meta: Record<string, unknown>) =>
  JSON.stringify(Object.keys(meta).filter((k) => METAL_KEY.test(k)).sort().map((k) => [k, meta[k]]));

interface LineCostingOutcome {
  /** Why Costing done cannot lock this line's costing; null when it can. */
  reason: string | null;
  /** The engine's costing of the line, when the engine priced it (also when a reason still refuses it). */
  computed: ComputedInquiryLineCosting | null;
}

/**
 * Costs one prepared line with the V2 costing engine, on the drum plan about to be written. Returns the costing
 * and, when it cannot be locked, why. A cost is never made up: a line the engine does not price completely, or
 * prices at zero, is refused. With dryRun (the cost preview) the engine runs the same way and writes nothing.
 */
async function costPreparedLine(
  inquiry: { id: string; currency: string | null; inquiryDate: Date | null; incoterms: string | null; commercialMetadata: unknown },
  line: PreparedCostingDoneLine,
  inquiryMetadata: Record<string, unknown>,
  actor: RequestActor,
  dryRun: boolean
): Promise<LineCostingOutcome> {
  // The drum plan's total is every metre of the line (all drums, all cutting lengths), so it is costed once:
  // quantity 1. The line's requestedQuantity is the drum count the Technical Office saved (Cutting & Drums), and
  // the cost sheet orders lengthMeters x quantity, so passing it would cost the line once per drum.
  const request = buildV2CostingRequestFromHandoff(
    line.handoff,
    {
      currency: inquiry.currency,
      inquiryDate: inquiry.inquiryDate,
      incoterms: inquiry.incoterms,
      commercialMetadata: inquiry.commercialMetadata as Record<string, unknown> | null,
    },
    1,
    { previewOnly: false, inquiryLineId: line.lineId }
  );
  if ('error' in request) return { reason: `costing cannot start: ${request.error}`, computed: null };
  // R13-7A: a line packed in spools or coils is priced for the drum rows of its packing plan only (none for coils alone).
  const packing = await packingCostingFacts(prismaOrThrow(), line.lineId);
  const outcome = await computeInquiryLineCosting(
    request,
    actor,
    { persist: true, inquiryId: inquiry.id, inquiryLineId: line.lineId, v2Lineage: buildV2LineageStamp(line.handoff) },
    {
      inquiryMetadata,
      drumPlanRows: drumRowsForCosting(
        packing,
        line.handoff.lines.map((l, i) => ({
          drumCode: l.drumCode,
          numberOfDrums: l.numberOfDrums,
          cuttingLengthM: l.cuttingLengthM,
          standardProductionLengthM: line.drumPlan.standardLengthsM?.[i] ?? null,
        }))
      ),
      dryRun,
    }
  );
  if (outcome.kind !== 'ready') {
    const reasons = outcome.result.blockingReasons.filter(Boolean);
    return {
      reason: `costing is not ready: ${reasons.length ? reasons.join('; ') : outcome.result.errorCode || 'the costing engine did not price this cable'}`,
      computed: null,
    };
  }
  const computed = markBomAlarms(outcome.computed, line.bomAlarms);
  return { reason: costingLockRefusal(computed), computed };
}

/** The cost sheet could not be worked out because no Costing Estimate Setting is active: the cost is the materials alone. */
export function estimateSettingsMissing(computed: ComputedInquiryLineCosting | null): boolean {
  return Boolean(computed && !computed.preview.costSheet?.result && computed.preview.gates?.some((g) => g.codes?.includes('SETTINGS_MISSING')));
}

/**
 * Says the BOM alarms in words among the costing's warnings (instead of the engine's gate text). A cable with no BOM has
 * no cost at all: a drum or freight charge on its own is never taken for the cable's cost.
 */
function markBomAlarms(computed: ComputedInquiryLineCosting, bomAlarms: readonly string[]): ComputedInquiryLineCosting {
  if (bomAlarms.length === 0) return computed;
  const { preview } = computed;
  preview.calculationWarnings = [
    ...bomAlarms.map(pricingAlarmLabel),
    ...(preview.calculationWarnings ?? []).filter((w) => !/^ALARM: Gate 2 Failed/.test(w)),
  ];
  if (!bomAlarms.includes(ALARM_BOM_MISSING) || computed.materialCost > 0) return computed;
  preview.totals.lineTotal = '0';
  return { ...computed, lineTotalFinal: 0, manufacturingTotal: 0 };
}

/** Why a priced line's costing is not locked (a missing price costed at 0, a zero cost); null when it can be. */
function costingLockRefusal(_computed: ComputedInquiryLineCosting): string | null {
  // Non-blocking policy: missing raw material prices, zero material cost, or missing drum prices
  // remain visible as ALARM warnings on the preview and never block Costing done.
  return null;
}

/** One line as the Costing done checks saw it. */
export interface CheckedCostingDoneLine {
  lineId: string;
  lineNumber: number;
  materialNumber: string | null;
  cableDescription: string | null;
  /** The Technical Office's Cutting & Drums of the line (drums and metres), as saved. */
  drumRows: Array<{ drumCode: string; numberOfDrums: number; cuttingLengthM: number }>;
  /** The plans and costing to write; null when the line was refused before costing. */
  prepared: PreparedCostingDoneLine | null;
  /** The engine's costing; null when the line was refused before (or by) the engine. */
  computed: ComputedInquiryLineCosting | null;
  /** Why Costing done refuses this line; null when it would lock it. */
  reason: string | null;
}

/** What the Costing done checks found, line by line (shared by Costing done and the cost preview). */
export interface CostingDoneChecks {
  inquiryId: string;
  inquiryNumber: string;
  lines: CheckedCostingDoneLine[];
  /** A refusal of the whole quotation (no cables to cost), else null. */
  quotationRefusal: string | null;
  /** The quotation header the costing read, with any missing published metal rate filled (not saved here). */
  inquiryMetadata: Record<string, unknown> | null;
  metal: PreparedCostingDone['metal'];
}

/**
 * The Costing done checks and costing, writing nothing. Costing done stops before the engine when a line is
 * refused (as it always did); the cost preview (wholeQuotation) costs every line it can, so it shows every reason
 * and every number at once. Both call the same prepare and engine code.
 */
async function checkCostingDone(
  version: { id: string; inquiryNumber: string },
  actor: RequestActor,
  mode: { dryRun: boolean; wholeQuotation: boolean }
): Promise<CostingDoneChecks> {
  const prisma = prismaOrThrow();
  const lines = await loadCostingLines(prisma, version.id);
  const checks: CostingDoneChecks = {
    inquiryId: version.id,
    inquiryNumber: version.inquiryNumber,
    lines: [],
    quotationRefusal: lines.length === 0 ? NO_CABLES_TO_COST : null,
    inquiryMetadata: null,
    metal: null,
  };
  const pendingHere = await linesUsingPendingCable(prisma, version.id, lines);
  for (const line of lines) {
    const outcome = await prepareLine(version.inquiryNumber, line, actor, pendingHere);
    const drumRows = technicalDrumRows(line.drumSchedule, effectiveLineTolerance(line)).rows;
    checks.lines.push({
      lineId: line.id,
      lineNumber: line.lineNumber,
      materialNumber: String(line.materialNumber ?? '').trim() || null,
      cableDescription: line.cableDescription,
      drumRows: drumRows.map((r) => ({ drumCode: r.drumCode, numberOfDrums: r.numberOfDrums, cuttingLengthM: r.cuttingLengthM })),
      prepared: 'prepared' in outcome ? outcome.prepared : null,
      computed: null,
      reason: 'refusal' in outcome ? outcome.refusal : null,
    });
  }
  const toCost = checks.lines.filter((l) => l.prepared);
  if (toCost.length === 0) return checks;

  // The V2 costing of every line, on the plans above. Missing published metal rates are filled as the V2 costing
  // always does, but saved with the step instead of before it.
  const inquiry = await prisma.commercialInquiry.findUniqueOrThrow({
    where: { id: version.id },
    select: { id: true, currency: true, inquiryDate: true, incoterms: true, commercialMetadata: true },
  });
  const metalInputs = await inquiryMetalPriceSnapshotInputs(version.id);
  const metalPatch = metalInputs ? metalHeaderPatchFromPublished(metalInputs.meta, metalInputs.quotes, metalInputs.required) : {};
  const inquiryMetadata = { ...(metalInputs?.meta ?? {}), ...metalPatch };
  checks.inquiryMetadata = inquiryMetadata;
  checks.metal = metalInputs ? { quotes: metalInputs.quotes, required: metalInputs.required, patch: metalPatch } : null;
  for (const line of toCost) {
    // Costing's standard production length per drum row (entered before Costing done), for the costing and the plan.
    // Read from inquiryMetadata, the same metadata the costing uses (scrap choices) and the Costing done conflict
    // check compares with, not from a separate read of the quotation.
    const lengths = readDrumStandardLengths(inquiryMetadata, line.lineId);
    line.prepared!.drumPlan.standardLengthsM = line.prepared!.drumPlan.mapped.lines.map((l) =>
      standardLengthOf(lengths, l.drumCode, Number(l.cuttingLengthM))
    );
    const outcome = await costPreparedLine(inquiry, line.prepared!, inquiryMetadata, actor, mode.dryRun);
    line.computed = outcome.computed;
    line.reason = outcome.reason;
  }
  return checks;
}

/**
 * Reads and checks every line. Returns the lines that cannot be costed, or the rows to write. Writes nothing.
 */
export async function prepareCostingDone(
  version: { id: string; inquiryNumber: string },
  actor: RequestActor
): Promise<{ refusals: CostingDoneRefusal[] } | { prepared: PreparedCostingDone }> {
  const checks = await checkCostingDone(version, actor, { dryRun: false, wholeQuotation: true });
  if (checks.quotationRefusal) return { refusals: [{ lineNumber: 0, reason: checks.quotationRefusal }] };
  // A line that failed its prepareLine check (no chosen/approved cable, no saved Cutting & Drums,
  // an invalid cutting/drum plan, ...) still refuses the whole Costing done step, named with its existing message.
  // A missing BOM, a missing price, a zero cost or a missing drum price does not: costingLockRefusal no longer sets `reason` for
  // those, so they stay ALARM warnings on the preview and never reach this filter.
  const refusals = checks.lines.filter((l) => l.reason).map((l) => ({ lineNumber: l.lineNumber, reason: l.reason! }));
  if (refusals.length > 0) return { refusals };
  const lines = checks.lines.map((l) => ({ ...l.prepared!, costing: l.computed }));
  return { prepared: { inquiryId: version.id, inquiryNumber: version.inquiryNumber, lines, metal: checks.metal } };
}

/**
 * Costing's cost preview: the Costing done checks and costing on the whole quotation, as a dry run. Nothing is
 * written (no plan, costing, mapping approval, metal rate, number or audit entry) and nothing is locked.
 */
export function dryRunCostingDone(version: { id: string; inquiryNumber: string }, actor: RequestActor): Promise<CostingDoneChecks> {
  return checkCostingDone(version, actor, { dryRun: true, wholeQuotation: true });
}

/**
 * The published metal rates to save on the quotation header with the step, from the header as it is now (read
 * under the lock). The costing used the header as it was read before; if its metal rates, or Costing's scrap choices
 * or drum standard lengths of a line, changed since, the step is a conflict rather than a costing on inputs that are
 * no longer the quotation's.
 */
export function costingDoneMetadataPatch(prepared: PreparedCostingDone, freshMetadata: Record<string, unknown>): Record<string, unknown> {
  for (const line of prepared.lines) {
    if (!line.costing) continue;
    if (costSheetScrapInputsKey(line.costing.request.commercialMetadata, line.lineId) !== costSheetScrapInputsKey(freshMetadata, line.lineId)) {
      throw new CostingDoneChangedError(COSTING_INPUTS_CHANGED_MESSAGE);
    }
  }
  if (!prepared.metal) return {};
  const patch = metalHeaderPatchFromPublished(freshMetadata, prepared.metal.quotes, prepared.metal.required);
  const used = prepared.lines.find((l) => l.costing)?.costing?.request.commercialMetadata as Record<string, unknown> | undefined;
  if (used && metalFields({ ...freshMetadata, ...patch }) !== metalFields(used)) throw new CostingDoneChangedError();
  return patch;
}

export const COSTING_INPUTS_CHANGED_MESSAGE =
  'A scrap choice or a drum standard production length of this quotation changed while Costing done was being saved. Press Costing done again.';

/** The cables (or Costing's inputs) changed between the check and the write: the caller turns this into a 409. */
export class CostingDoneChangedError extends Error {
  constructor(message = 'The cables of this quotation changed while Costing done was being saved. Press Costing done again.') {
    super(message);
  }
}

/** Writes the prepared rows. Runs inside the Costing done transaction, after the quotation row lock. */
export type SavedCostingDone = Map<string, Awaited<ReturnType<typeof persistInquiryLineCostingTx>>>;

export async function writeCostingDone(tx: Tx, prepared: PreparedCostingDone, actor: RequestActor): Promise<SavedCostingDone> {
  const saved: SavedCostingDone = new Map();
  // The costing numbers first, before any line write: the standard V2 costing takes the number counters before it
  // writes the line, so taking them in the same order makes two of them wait for each other instead of deadlocking.
  const numbers = new Map<string, Awaited<ReturnType<typeof allocateInquiryLineCostingNumbersTx>>>();
  for (const plan of prepared.lines) {
    if (plan.costing) numbers.set(plan.lineId, await allocateInquiryLineCostingNumbersTx(tx));
  }
  // Then the quotation's line rows, before reading them for the fingerprint check: a line save that commits after
  // the check could otherwise slip in between the check and the writes below. Lock order: the quotation row (the
  // caller), the number counters, the line rows (id order), then the line's V2 requirement and plan rows. A
  // Technical Office line save takes the quotation row first too, so it waits for this step. The V2 cutting and
  // drum screens write a requirement or plan row before the line, the opposite order; they are only writable by
  // Costing or an administrator while the quotation is at Costing, so a cycle needs one of them saving during this
  // press. Postgres then aborts one side (40P01), which the caller turns into a 409.
  await tx.$queryRaw`SELECT id FROM "CommercialInquiryLine" WHERE "inquiryId" = ${prepared.inquiryId} ORDER BY id FOR UPDATE`;
  const lines = await loadCostingLines(tx, prepared.inquiryId);
  if (lines.length !== prepared.lines.length) throw new CostingDoneChangedError();
  for (const plan of prepared.lines) {
    const line = lines.find((l) => l.id === plan.lineId);
    if (!line) throw new CostingDoneChangedError();
    const now = await lineFingerprint(tx, line);
    if (now.value !== plan.fingerprint.value) throw new CostingDoneChangedError();
  }

  const who = { actorId: actor.id || null, actorEmail: actor.email || null, actorRole: actor.userType || null };
  for (const plan of prepared.lines) {
    if (plan.snapshot.create) await tx.v2ConfigurationSnapshot.create({ data: plan.snapshot.create });

    for (const requirement of plan.requirements) {
      const data = {
        configurationSnapshotId: plan.snapshot.id,
        ...requirement.data,
        status: 'ACTIVE',
        versionNo: requirement.versionNo,
        ...who,
      };
      if (requirement.existing) {
        await tx.v2CuttingLengthRequirement.update({ where: { id: requirement.id }, data });
      } else {
        await tx.v2CuttingLengthRequirement.create({
          data: { id: requirement.id, requirementId: requirement.requirementId, sequenceNo: requirement.sequenceNo, inquiryLineId: plan.lineId, unit: 'M', ...data },
        });
      }
    }
    // A cutting length the engineer no longer uses: its requirement is deleted rather than kept as SUPERSEDED,
    // because the V2 readers (cutting and drum screens, container study) read every requirement of the line, whatever
    // its status. The lineage policy (v2EngineeringLineagePolicy) prefers supersession and forbids a hard delete once
    // an authoritative record depends on the row; none does once this step is written: its earlier cutting and drum
    // plans stay as history with the link cleared (onDelete: SetNull), the CONFIRMED drum plan that used it is
    // superseded below, and the costing run on that plan is retired with this step's costing.
    if (plan.retiredRequirementIds.length > 0) {
      await tx.v2CuttingLengthRequirement.deleteMany({ where: { id: { in: plan.retiredRequirementIds }, inquiryLineId: plan.lineId } });
    }

    for (const cutting of plan.cuttingPlans) {
      await tx.v2CuttingLengthPlan.create({
        data: {
          id: cutting.id,
          planId: cutting.planId,
          versionNo: cutting.versionNo,
          inquiryLineId: plan.lineId,
          cuttingLengthRequirementId: cutting.requirementId,
          configurationSnapshotId: plan.snapshot.id,
          configurationSnapshotVersionNo: plan.snapshot.versionNo,
          configurationSnapshotIdString: plan.snapshot.snapshotId,
          ...cutting.data,
          validationMessages: cutting.data.validationMessages as Prisma.InputJsonValue,
          notes: SOURCE_NOTE,
          ...who,
        },
      });
      await tx.v2CuttingLengthRequirement.update({ where: { id: cutting.requirementId }, data: { currentCuttingPlanId: cutting.id } });
    }

    // One CONFIRMED drum plan per line: every earlier CONFIRMED plan of the line is superseded by it.
    await tx.v2DrumPlan.updateMany({
      where: { inquiryLineId: plan.lineId, lifecycleStatus: 'CONFIRMED' },
      data: { lifecycleStatus: 'SUPERSEDED' },
    });
    const firstCutting = plan.cuttingPlans[0];
    const mapped = plan.drumPlan.mapped;
    await tx.v2DrumPlan.create({
      data: {
        id: plan.drumPlan.id,
        planId: plan.drumPlan.planId,
        versionNo: plan.drumPlan.versionNo,
        inquiryLineId: plan.lineId,
        cuttingLengthRequirementId: plan.requirements[0].id,
        cuttingLengthPlanId: firstCutting.id,
        cuttingLengthPlanVersionNo: firstCutting.versionNo,
        cuttingLengthPlanIdString: firstCutting.planId,
        configurationSnapshotId: plan.snapshot.id,
        configurationSnapshotIdString: plan.snapshot.snapshotId,
        lifecycleStatus: 'CONFIRMED',
        validationStatus: mapped.validationStatus,
        selectionMethod: mapped.selectionMethod,
        cableTolerancePercent: mapped.cableTolerancePercent,
        totalPlannedLengthM: mapped.totalPlannedLengthM,
        drumCount: mapped.drumCount,
        remainderLengthM: mapped.remainderLengthM,
        quantityReconciliationStatus: mapped.quantityReconciliation.status,
        quantityReconciliationMessages: mapped.quantityReconciliation.messages as unknown as Prisma.InputJsonValue,
        engineeringSnapshot: mapped.engineeringSnapshot as unknown as Prisma.InputJsonValue,
        notes: plan.drumPlan.selectionSource ? `${SOURCE_NOTE} (${plan.drumPlan.selectionSource} drums)` : SOURCE_NOTE,
        ...who,
        lines: {
          create: mapped.lines.map((l, i) => ({
            lineNo: l.lineNo,
            drumCode: l.drumCode,
            drumMasterId: l.drumMasterId,
            numberOfDrums: l.numberOfDrums,
            cuttingLengthM: l.cuttingLengthM,
            cuttingLengthRequirementId: plan.drumPlan.lineRequirementIds[i],
            isRemainderDrum: l.isRemainderDrum,
            clearanceMm: l.clearanceMm,
            capacityM: l.capacityM,
            maxLoadKg: l.maxLoadKg,
            plannedCableLengthM: l.plannedCableLengthM,
            ...drumStandardLengthData(plan.drumPlan.standardLengthsM?.[i] ?? null),
            cableWeightKg: l.cableWeightKg,
            emptyDrumNetWeightKg: l.emptyDrumNetWeightKg,
            grossLoadedDrumWeightKg: l.grossLoadedDrumWeightKg,
            lagged: l.lagged === true,
            ...(l.laggingIssues ? { laggingIssues: l.laggingIssues as unknown as Prisma.InputJsonValue } : {}),
            lengthUtilizationPercent: l.lengthUtilizationPercent,
            loadUtilizationPercent: l.loadUtilizationPercent,
            validationStatus: l.validationStatus,
            validationReasons: l.validationReasons as unknown as Prisma.InputJsonValue,
            engineering: l.engineering as unknown as Prisma.InputJsonValue,
          })),
        },
      },
    });
    await tx.v2CuttingLengthRequirement.updateMany({
      where: { id: { in: plan.requirements.map((r) => r.id) } },
      data: { currentDrumPlanId: plan.drumPlan.id },
    });
    await tx.commercialInquiryLine.update({
      where: { id: plan.lineId },
      data: {
        v2CurrentSnapshotId: plan.snapshot.id,
        v2CurrentCuttingPlanId: firstCutting.id,
        v2CurrentDrumPlanId: plan.drumPlan.id,
      },
    });
    // The LOCKED V2 costing calculation on these plans; every earlier run of the line stops being current, also
    // one of a cable the Technical Office replaced since.
    if (plan.costing) {
      saved.set(
        plan.lineId,
        await persistInquiryLineCostingTx(tx, plan.costing, actor, { numbers: numbers.get(plan.lineId), retireAllRunsOfLine: true, alarmCodes: [...plan.bomAlarms, ...(estimateSettingsMissing(plan.costing) ? [ALARM_ESTIMATE_SETTINGS_MISSING] : [])] })
      );
    }
  }
  return saved;
}

/** The audit trail of what Costing done wrote (after the commit; an audit failure never undoes it). */
export async function auditCostingDone(prepared: PreparedCostingDone, saved: SavedCostingDone, actor: RequestActor): Promise<void> {
  for (const plan of prepared.lines) {
    const created = saved.get(plan.lineId);
    if (plan.costing && created) {
      await auditInquiryLineCosting(plan.costing, created, actor);
      await appendServerAudit({
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'V2CostingRun',
        entityId: created.calculation.calculationNumber,
        action: 'CALCULATE',
        newValue: {
          inquiryNumber: prepared.inquiryNumber,
          inquiryLineId: plan.lineId,
          materialCost: plan.costing.materialCost,
          lineTotal: plan.costing.lineTotalFinal,
          currency: plan.costing.request.currency,
          drumPlanId: plan.drumPlan.id,
          configurationSnapshotId: plan.snapshot.id,
          costingRunId: created.run.id,
          workflowChannel: V2_COSTING_WORKFLOW_CHANNEL,
          source: 'COSTING_DONE',
        },
        message: `Costing done costed line ${plan.lineNumber} of ${prepared.inquiryNumber}`,
      });
    }
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'V2DrumPlan',
      entityId: plan.drumPlan.planId,
      action: 'COSTING_DONE_CONFIRM',
      newValue: {
        inquiryNumber: prepared.inquiryNumber,
        inquiryLineId: plan.lineId,
        configurationSnapshotIdString: plan.snapshot.snapshotId,
        snapshotCreated: Boolean(plan.snapshot.create),
        cuttingPlans: plan.cuttingPlans.map((c) => ({ planId: c.planId, nominalLengthM: c.data.nominalLengthM, drums: c.data.requestedDrumCount })),
        drumPlanVersionNo: plan.drumPlan.versionNo,
        totalPlannedLengthM: plan.drumPlan.mapped.totalPlannedLengthM,
        drumCount: plan.drumPlan.mapped.drumCount,
        retiredRequirementIds: plan.retiredRequirementIds,
      },
      message: `Costing done built the V2 cutting and drum plans of line ${plan.lineNumber} from the Technical Office Cutting & Drums`,
    });
  }
}
