/**
 * The Technical Office view of a quotation version: cables, cutting lengths, drums and the technical
 * offer files, with no prices, cost or commercial terms. Changes go through the same repository
 * functions Sales uses, so the version lock (only the engineer holding it may change it) applies.
 */

import { cableAsOfVersion, lineCableVersionInfo } from './cableVersions/cableVersionService';
import { getPrisma } from './db';
import { liveHub } from './live/liveHub';
import type { RequestActor } from './auth';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { containerStudyShownByDefault, flowActorRoles, flowWriteLockedReason, isViewOnlyPlanning, readFlowLockMeta } from '../domain/quotationFlow';
import { actorMaySeeCostingTechnicalSheet } from './lineAttachmentVisibility';
import {
  LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET,
  LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
} from '../domain/inquiryLineAttachments';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import {
  addInquiryLine,
  autoOptimizeInquiryLineDrumSchedule,
  buildAutoDrumProposal,
  confirmInquiryDrumSchedule,
  deleteInquiryLine,
  getInquiryAttachmentContent,
  listInquiryAttachments,
  reorderInquiryLines,
  updateInquiryLine,
} from './commercialRepository';
import {
  attachStoredFileToInquiryLine,
  deleteInquiryLineAttachment,
  getInquiryLineAttachmentContent,
  upsertInquiryLineAttachment,
} from './attachmentRepository';
import { shownApprovedTds, type ApprovedTdsFile } from './approvedLineTds';
import { readStoredFile } from './fileStorage';
import { approvedTdsOtherVersionNote, type LineTdsChoice } from '../domain/approvedCableTds';
import { QuotationFlowError } from './quotationFlowService';
import { cableSearchWhere, listDrums } from './masterDataRepository';
import { approvedDrumsOfLines } from './approvedCableDrums';
import { productionLimitsOfLines } from './productionLimits';
import { productionLengthLimitM } from '../domain/v2CuttingLengthService';
import { APPROVED_DRUM_SOURCE_WORDS, approvedDrumMisfit, approvedDrumRows, type ApprovedDrumSuggestion } from '../domain/approvedCableDrum';
import { formatCableColourCoding, withCableConstructionFill } from '../domain/cableConstructionFill';
import { parseAutoOptimizeTotalLength } from '../domain/inquiryAutoDrumSchedule';
import { inquiryDrumScheduleHasPhysicalPopulation, inquiryDrumSchedulePlanSource, parseInquiryDrumSchedule } from '../domain/inquiryDrumSchedule';
import { validateEnglishOnlyText } from '../domain/englishOnlyValidation';
import { cableVisibilityWhere } from '../domain/cableVisibility';
import type { Prisma } from '@prisma/client';
import { lookupAdverseCable, adverseCableSourceEnabled } from './integrations/adverseCableSource';
import type { UpdateInquiryLineInput } from '../domain/commercialDomain';
import { precheckTechnicalOfferRole, requireTechnicalOfferWriter } from './technicalOfferAccess';
import { planMixWords } from '../domain/containerStudy/containerPlanRecord';
import {
  CONTAINER_STUDY_STAMP_KEY,
  fingerprintLine,
  readContainerStudyStamp,
  stampIsStale,
  technicalDrumFingerprint,
} from './technicalContainerStamp';
import { currentContainerInputsHash } from './containerStudy/containerInputsHash';

export { CONTAINER_STUDY_STAMP_KEY, technicalDrumFingerprint } from './technicalContainerStamp';
import {
  effectiveLineTolerance,
  engineeringIsKnown,
  parseTolerancePercentInput,
  scheduleWithLineTolerance,
  storedNegativeTolerance,
  technicalLineEngineering,
} from '../domain/technicalOfficeLine';
import { assertAddedLineSpec, technicalLineSpecView, writeAddedLineSpec } from './cableLibrary/technicalLineSpec';
import { canUseCableLibrary } from './cableLibrary/cableLibraryAccess';
import { stageLineTds, unstageLineTds } from './cableLibrary/lineTdsToImport';
import { lineMasterStates, quotationWaitsForMaster } from './cableLibrary/quotationCableUse';
import { cableMasterRightsOf, type CableMasterRights } from './cableLibrary/cableMasterRights';
import { buildersOf } from './cableLibrary/quotationCablesWaiting';
import { cableNotCostedReason, cableWaitsAfterImport } from '../domain/cableMasterApproval';
import { QUOTABLE_CABLE_APPROVAL_STATUSES, isQuotableCableApproval, readLineNewCable } from '../domain/cableLibrary/lineNewCable';
import { pendingCableFor } from './bomAccess';
import { quotationBoundLines, type QuotationOfCable } from './cableLibrary/quotationNewCableBinding';
import { drumFactsFromMasterRows, laggingForQuotation } from '../domain/lagging/quotationLagging';
import { readQuotationLaggingMode } from '../domain/lagging/laggingStorage';
import { allowedDrumCodesForLine, packingCableForLine, PACKING_OFF, resolveLinePackings } from './packing/linePackingResolve';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');
  return prisma;
}

export function requireViewer(actor: RequestActor) {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot open the Technical Office view.', 'FORBIDDEN');
  const roles = flowActorRoles(actor);
  if (!(roles.technicalOffice || roles.procurement || roles.costing || roles.planning || roles.sales)) {
    throw new QuotationFlowError('Your role does not take part in the quotation path.', 'FORBIDDEN');
  }
  return roles;
}

/**
 * R13-4: the cables, drums, files and offer of a quotation. Planning reads them only after release (until then it
 * follows the status, the owner and the history); everyone else who may view the quotation reads them as before.
 */
export async function requireContentViewer(actor: RequestActor, inquiryId: string) {
  const roles = requireViewer(actor);
  if (!isViewOnlyPlanning(roles)) return roles;
  const flow = await prismaOrThrow().quotationFlow.findFirst({
    where: { OR: [{ inquiryId }, { inquiry: { inquiryNumber: inquiryId } }] },
    select: { releasedAt: true },
  });
  if (!flow?.releasedAt) {
    throw new QuotationFlowError('Planning reads the technical content after release. Until then it follows the status and the history.', 'FORBIDDEN');
  }
  return roles;
}

export function requireEngineer(actor: RequestActor) {
  const roles = requireViewer(actor);
  if (!roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office changes the technical side of a quotation.', 'FORBIDDEN');
  return roles;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A cable the engineer built or designed (no Cable Master record): its design file is kept on the line. */
export const LINE_ATTACHMENT_KIND_DESIGN_FILE = 'DESIGN_FILE';

function isExWorks(incoterm: string | null | undefined): boolean {
  const code = String(incoterm ?? '').trim().toUpperCase().replace(/[\s-]+/g, ' ');
  return code === 'EXW' || code.startsWith('EXW ') || code.startsWith('EX WORKS');
}

/** Export quotations show the container study; Local and Ex-Works keep it behind a Show button. */
export function technicalContainerStudyShownByDefault(region: string | null | undefined, incoterm: string | null | undefined): boolean {
  if (isExWorks(incoterm)) return false;
  return containerStudyShownByDefault(region as Parameters<typeof containerStudyShownByDefault>[0]);
}

/** Why the container study starts hidden (the incoterm itself is a commercial term and is not sent). */
export function technicalContainerStudyHiddenReason(region: string | null | undefined, incoterm: string | null | undefined): 'EX_WORKS' | 'LOCAL' | null {
  if (isExWorks(incoterm)) return 'EX_WORKS';
  return technicalContainerStudyShownByDefault(region, incoterm) ? null : 'LOCAL';
}

/** One line in the quotation's Activity tab. Never carries prices: only what was done and by whom. */
const AUDIT_ENTITY = 'QuotationTechnical';

export async function recordTechnicalActivity(inquiryId: string, actor: RequestActor, action: string, message: string) {
  const prisma = getPrisma();
  if (!prisma) return;
  try {
    await prisma.auditEvent.create({
      data: { actorId: actor.id ?? null, actorName: actor.name || actor.email || null, entity: AUDIT_ENTITY, entityId: inquiryId, action, message },
    });
  } catch {
    // The change itself is saved; a missing activity line must not undo it.
  }
}

async function loadInquiryForTechnical(inquiryId: string) {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      inquiryGroupKey: true,
      customerId: true,
      customerMasterId: true,
      versionNo: true,
      isCurrent: true,
      status: true,
      customerName: true,
      contactPerson: true,
      projectName: true,
      customerReference: true,
      requestedDeliveryDate: true,
      notes: true,
      marketRegion: true,
      priority: true,
      incoterms: true,
      commercialMetadata: true,
      lines: {
        orderBy: { lineNumber: 'asc' },
        select: {
          id: true,
          lineNumber: true,
          materialNumber: true,
          cableVersionId: true,
          itemCode: true,
          customerCode: true,
          cableDescription: true,
          description2: true,
          requestedQuantity: true,
          quantityUom: true,
          requestedLengthMeters: true,
          cuttingLengthMeters: true,
          drumType: true,
          cableTolerancePercent: true,
          drumSchedule: true,
          notes: true,
          configurationPayload: true,
          packingEnabled: true,
          packingPlan: true,
          attachments: {
            where: {
              kind: {
                in: [
                  LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
                  LINE_ATTACHMENT_KIND_DESIGN_FILE,
                  LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET,
                ],
              },
            },
            select: { id: true, kind: true, fileName: true, mimeType: true, byteSize: true, source: true, uploadedBy: true, updatedAt: true },
          },
        },
      },
    },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  return inquiry;
}

function withoutKind<T extends { kind: string }>(file: T): Omit<T, 'kind'> {
  const { kind: _kind, ...rest } = file;
  return rest;
}

function approvedTdsView(choice: LineTdsChoice<ApprovedTdsFile> | undefined) {
  const tds = choice?.tds;
  return tds ? { fileName: tds.fileName, versionNo: tds.versionNo, approvedByName: tds.approvedByName, approvedAt: tds.approvedAt.toISOString() } : null;
}

/** The technical view: no price, cost, currency, payment or delivery terms. */
export async function getTechnicalOfficeQuotation(inquiryId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  const prisma = prismaOrThrow();
  const inquiry = await loadInquiryForTechnical(inquiryId);
  const materialNumbers = [...new Set(inquiry.lines.map((l) => l.materialNumber).filter((v): v is string => Boolean(v)))];
  const cables = materialNumbers.length
    ? await prisma.cableMaster.findMany({
        where: { materialNumber: { in: materialNumbers } },
        select: {
          materialNumber: true,
          itemCode: true,
          description: true,
          voltage: true,
          conductor: true,
          conductorSize: true,
          cores: true,
          coreColour: true,
          sheathColour: true,
          diameter: true,
          weight: true,
          family: true,
          insulation: true,
          sheath: true,
          screen: true,
          armour: true,
        },
      })
    : [];
  const byMaterial = new Map(cables.map((c) => [c.materialNumber, c]));
  // R13-10A: each line shows and plans with the cable version it was made with (its design and weight as they were), not the cable's latest.
  const cableVersions = await lineCableVersionInfo(inquiry.lines);
  // R13-14.3: the approved TDS of each line's cable version.
  const approvedTds = await shownApprovedTds(prisma, inquiry.id, inquiry.lines);
  const cableOf = (l: { id: string; materialNumber: string | null }) => (l.materialNumber ? cableAsOfVersion(byMaterial.get(l.materialNumber), cableVersions.get(l.id)) : undefined);
  // R13-7A: the packing of each cable whose Packing button is on (lines with it off cost no query).
  const packings = await resolveLinePackings(
    prisma,
    inquiry.lines.map((l) => ({
      id: l.id,
      packingEnabled: l.packingEnabled,
      packingPlan: l.packingPlan,
      requestedLengthMeters: l.requestedLengthMeters,
      cuttingLengthMeters: l.cuttingLengthMeters,
      cable: packingCableForLine(l, cableOf(l) ?? null),
    }))
  );
  const productionLimits = productionLimitsOfLines(inquiry.lines, byMaterial);
  // R13-14.6: the approved default drum of each cable, a suggestion only, with what it holds of the line's cable.
  const approvedDrums = await approvedDrumsOfLines(prisma, inquiry, inquiry.lines.map((l) => {
    const master = cableOf(l);
    return { id: l.id, materialNumber: l.materialNumber, productionLimitM: productionLimits.get(l.id), engineering: technicalLineEngineering({ masterDiameterMm: master?.diameter, masterWeightKgPerKm: master?.weight, configurationPayload: l.configurationPayload, description: l.cableDescription }) };
  }));
  const masterStates = await lineMasterStates(prisma, inquiry.id);
  const rights = await cableMasterRightsOf(actor);
  const builtRecords = inquiry.lines.flatMap((l) => readLineNewCable(l.configurationPayload) ?? []);
  const builders = rights.any.allowed && builtRecords.length ? await buildersOf(prisma, builtRecords) : new Map<string, string | null>();
  const newCables = await loadPendingNewCables(inquiry, inquiry.lines.map((l) => ({ lineId: l.id, record: readLineNewCable(l.configurationPayload) })));
  const drumCodes = [
    ...new Set(inquiry.lines.flatMap((l) => (parseInquiryDrumSchedule(l.drumSchedule)?.rows ?? []).map((r) => r.drumCode)).filter(Boolean)),
  ];
  // Drum type and empty weight only: the drum's price stays with Costing.
  const drumRows = drumCodes.length
    ? await prisma.drumMaster.findMany({
        where: { drumCode: { in: drumCodes } },
        select: { drumCode: true, drumType: true, description: true, emptyDrumNetWeightKg: true, flange: true, barrel: true, outerWidth: true, laggedEmptyDrumNetWeightKg: true, laggedOuterDiameterMm: true, laggedOuterWidthMm: true },
      })
    : [];
  const drums: Record<
    string,
    { drumType: string | null; description: string | null; emptyWeightKg: number | null; flangeMm: number | null; barrelMm: number | null; widthMm: number | null }
  > = {};
  for (const d of drumRows) {
    drums[d.drumCode] = {
      drumType: d.drumType,
      description: d.description,
      emptyWeightKg: num(d.emptyDrumNetWeightKg),
      flangeMm: num(d.flange),
      barrelMm: num(d.barrel),
      widthMm: num(d.outerWidth),
    };
  }
  const stamp = readContainerStudyStamp(inquiry.commercialMetadata, inquiry.id);
  // A plan saved with the Drum Master hash is also out of date when those values changed (only then is the hash worked out).
  const inputsHashNow = stamp?.record?.inputsHash ? await currentContainerInputsHash(prisma, inquiry.id) : null;
  const fingerprint = technicalDrumFingerprint(inquiry.lines.map((l) => fingerprintLine(l, cableOf(l) ?? null, readQuotationLaggingMode(inquiry.commercialMetadata))));
  const lock = readFlowLockMeta(inquiry.commercialMetadata, inquiry.id);
  const lockedReason = inquiry.isCurrent ? closedReason(inquiry.status) ?? flowWriteLockedReason(lock, actor) : 'This is an earlier version and is read-only.';
  // R13-7B: the lagging of each cable and of the quotation (the server decides; the screens only show it).
  const lagging = laggingForQuotation({
    commercialMetadata: inquiry.commercialMetadata,
    canChange: lockedReason === null,
    drums: drumFactsFromMasterRows(drumRows),
    lines: inquiry.lines.map((l) => {
      const master = cableOf(l);
      const eng = technicalLineEngineering({ masterDiameterMm: master?.diameter, masterWeightKgPerKm: master?.weight, configurationPayload: l.configurationPayload, description: l.cableDescription });
      return { id: l.id, configurationPayload: l.configurationPayload, drumSchedule: l.drumSchedule, cableWeightKgPerKm: eng.weightKgPerKm ?? null };
    }),
  });
  return {
    inquiryId: inquiry.id,
    inquiryNumber: displayInquiryNumber(inquiry),
    versionNo: inquiry.versionNo,
    isCurrent: inquiry.isCurrent,
    customerName: inquiry.customerName,
    contactPerson: inquiry.contactPerson,
    projectName: inquiry.projectName,
    customerReference: inquiry.customerReference,
    /** Sales' notes for the team, written when the quotation was made. */
    salesNotes: inquiry.notes,
    requestedDeliveryDate: inquiry.requestedDeliveryDate,
    marketRegion: inquiry.marketRegion,
    priority: inquiry.priority,
    costedFromDrums: isV2InquiryMetadata(inquiry.commercialMetadata),
    containerStudyShownByDefault: technicalContainerStudyShownByDefault(inquiry.marketRegion, inquiry.incoterms),
    containerStudyHiddenReason: technicalContainerStudyHiddenReason(inquiry.marketRegion, inquiry.incoterms),
    containerStudy: stamp
      ? {
          calculatedAt: stamp.calculatedAt,
          calculatedBy: stamp.calculatedBy,
          stale: stampIsStale(stamp, fingerprint, inputsHashNow),
          plan: stamp.plan,
          // R13-8A: PRELIMINARY or FINAL (the server's own answer); legacy = saved before the checks existed ("not verified").
          state: stamp.record?.state ?? null,
          legacy: !stamp.record,
          mix: stamp.record ? planMixWords(stamp.record.arrangement.containers) : stamp.plan ? `${stamp.plan.containers} × ${stamp.plan.containerTypeCode}` : null,
        }
      : null,
    drums,
    /** R13-7B: the lagging of the quotation as a whole. */
    lagging: lagging.quotation,
    canEdit: lockedReason === null,
    lockedReason,
    adverseConnected: adverseCableSourceEnabled(),
    /** Rematch and the cable history name other customers' quotations: the Technical Office only. */
    canUseCableLibrary: canUseCableLibrary(actor),
    /** A new cable an engineer built on a line is approved by a Technical Office manager. */
    canApproveNewCables: rights.any.allowed,
    /** Administration's rule: Release waits until the new cables are in the Cable Master (off by default). */
    quotationWaitsForMaster: await quotationWaitsForMaster(),
    lines: inquiry.lines.map((l) => {
      const stored = cableOf(l);
      const cableVersion = cableVersions.get(l.id) ?? null;
      // Blank Cable Master construction columns show what the cable's description states.
      const cable = stored ? withCableConstructionFill(stored) : undefined;
      const engineerFile =
        l.attachments.find((a) => a.kind === LINE_ATTACHMENT_KIND_TECHNICAL_OFFER && a.source === 'MANUAL_UPLOAD') ?? null;
      const designFile = l.attachments.find((a) => a.kind === LINE_ATTACHMENT_KIND_DESIGN_FILE) ?? null;
      const techSheetFile = l.attachments.find((a) => a.kind === LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET) ?? null;
      const canSeeTechSheet = actorMaySeeCostingTechnicalSheet(actor);
      return {
        id: l.id,
        lineNumber: l.lineNumber,
        materialNumber: l.materialNumber,
        /** R13-10A: the cable version this line is made with, and whether a newer one exists (the engineer may "Use latest" after seeing the difference). */
        cableVersion: cableVersion
          ? { versionNo: cableVersion.versionNo, latestVersionNo: cableVersion.latestVersionNo, isLatest: cableVersion.isLatest, proposed: cableVersion.proposed, validFrom: cableVersion.validFrom, validTo: cableVersion.validTo }
          : null,
        itemCode: l.itemCode || cable?.itemCode || null,
        customerCode: l.customerCode,
        description: l.cableDescription,
        description2: l.description2,
        voltage: cable?.voltage ?? null,
        conductorMaterial: cable?.conductor ?? null,
        size: cable?.conductorSize ?? null,
        cores: cable?.cores ?? null,
        colorCoding: formatCableColourCoding(cable?.coreColour, cable?.sheathColour),
        diameterMm: num(cable?.diameter),
        weightKgPerKm: num(cable?.weight),
        requestedQuantity: num(l.requestedQuantity),
        quantityUom: l.quantityUom,
        requestedLengthMeters: num(l.requestedLengthMeters),
        cuttingLengthMeters: num(l.cuttingLengthMeters),
        drumType: l.drumType,
        cableTolerancePercent: num(l.cableTolerancePercent),
        drumSchedule: l.drumSchedule,
        /** The Packing button of the cable (R13-7A): off by default; on = packing distributed by the packing rules or chosen by hand. */
        packing: packings.get(l.id) ?? PACKING_OFF,
        /** R13-7B: the lagging of the cable and of each of its drum rows, resolved by the server. */
        lagging: lagging.byLine.get(l.id) ?? null,
        notes: l.notes,
        isCustom: !l.materialNumber,
        // The new cable built on this line (waiting for the manager, or approved), with what the engineer saved.
        newCable: lineNewCableView(l.id, readLineNewCable(l.configurationPayload), newCables, actor, rights, builders),
        /** A cable or a BOM uploaded on this quotation that waits for the Cable Master, or was returned; null when nothing waits. */
        masterState: masterStates.get(l.id) ?? null,
        technicalOffer: engineerFile ? withoutKind(engineerFile) : null,
        approvedTds: approvedTdsView(approvedTds.get(l.id)),
        /** R13-14.6: the cable's approved default drum and length per drum, offered when nothing is entered; or null. */
        approvedDrum: approvedDrums.get(l.id) ?? null,
        /** The longest piece production makes of this cable, as Costing done checks it; null when its size is not known. */
        productionLimitM: productionLimits.get(l.id) ?? null,
        /** Why the approved TDS of the cable does not cover this line (another version), or null. */
        approvedTdsNote: approvedTdsOtherVersionNote(approvedTds.get(l.id)!),
        technicalSheet: canSeeTechSheet && techSheetFile ? withoutKind(techSheetFile) : null,
        designFile: designFile ? withoutKind(designFile) : null,
        // The − side of the line tolerance (the + side is cableTolerancePercent); null when not set.
        cableToleranceNegativePercent: storedNegativeTolerance(l.configurationPayload),
        // Diameter and weight for drums and containers, with where they came from (a custom cable has none
        // in the Cable Master).
        engineering: technicalLineEngineering({
          masterDiameterMm: cable?.diameter,
          masterWeightKgPerKm: cable?.weight,
          configurationPayload: l.configurationPayload,
          description: l.cableDescription,
        }),
        // A custom cable's specs (read from its design file or typed by the engineer) fill the empty columns.
        ...technicalLineSpecView(l.materialNumber, l.configurationPayload, { diameterMm: num(cable?.diameter), weightKgPerKm: num(cable?.weight) }),
      };
    }),
  };
}

type PendingNewCable = {
  description: string;
  itemCode: string;
  outerDiameterMm: number | null;
  weightKgKm: number | null;
  attributes: Record<string, string>;
  bomLines: Array<{ rawMaterialCode: string; consumption: number; uom: string; stage: string }>;
  updatedAt: string;
};

/**
 * Cable Master record and BOM of every new cable still waiting for approval (to show and edit it). Only a cable
 * bound to this quotation (built on its line, owned by its customer) is read; a record naming any other cable
 * shows nothing of it.
 */
async function loadPendingNewCables(
  quotation: QuotationOfCable,
  records: Array<{ lineId: string; record: ReturnType<typeof readLineNewCable> }>
): Promise<Map<string, PendingNewCable>> {
  const pending = records.filter((r) => r.record?.status === 'PENDING_APPROVAL');
  if (pending.length === 0) return new Map();
  const prisma = prismaOrThrow();
  const candidates = await prisma.cableMaster.findMany({ where: { materialNumber: { in: pending.map((r) => r.record!.materialNumber) }, approvalStatus: 'PENDING_TO_APPROVAL' } });
  const cableOf = new Map(candidates.map((c) => [c.materialNumber, c]));
  const entries = pending.flatMap((r) => {
    const cable = cableOf.get(r.record!.materialNumber);
    return cable ? [{ lineId: r.lineId, cable }] : [];
  });
  const bound = await quotationBoundLines(prisma, quotation, entries);
  // Keyed by line: a cable is shown on the line it is bound to, and on no other.
  const rows = entries.filter((e) => bound.has(e.lineId));
  if (rows.length === 0) return new Map();
  const bom = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { in: rows.map((r) => r.cable.materialNumber) }, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } });
  const attributeKeys = ['family', 'voltage', 'standard', 'conductor', 'conductorSize', 'cores', 'insulation', 'screen', 'armour', 'sheath', 'sheathColour', 'coreColour'] as const;
  return new Map(
    rows.map(({ lineId, cable: c }) => [
      lineId,
      {
        description: c.description,
        itemCode: c.itemCode,
        outerDiameterMm: num(c.diameter),
        weightKgKm: num(c.weight),
        attributes: Object.fromEntries(attributeKeys.map((k) => [k, c[k] ?? '']).filter(([, v]) => v)),
        bomLines: bom
          .filter((b) => b.cableMaterialNumber === c.materialNumber)
          .map((b) => ({ rawMaterialCode: b.rawMaterialCode, consumption: Number(b.consumption), uom: b.uom, stage: b.processStage || 'OTHER' })),
        /** The approval names this, so a cable saved again after the manager opened it is not approved unseen. */
        updatedAt: c.updatedAt.toISOString(),
      },
    ])
  );
}

function lineNewCableView(lineId: string, stored: ReturnType<typeof readLineNewCable>, pending: Map<string, PendingNewCable>, actor: RequestActor, rights: CableMasterRights, builders: Map<string, string | null>) {
  if (!stored) return null;
  const { builtByUserId: _id, ...record } = stored;
  const cable = record.status === 'PENDING_APPROVAL' ? pending.get(lineId) : undefined;
  // The button on the line is the queue's own decision: only for who decides this cable, and not while it is returned.
  const gate = rights.any.allowed && cable && !record.returned ? rights.of(builders.get(record.materialNumber) ?? null) : null;
  return { ...record, cable: cable ? pendingCableFor(actor, cable) : null, canApprove: gate?.allowed ?? false };
}

export async function assertLineOfInquiry(inquiryId: string, lineId: string) {
  const prisma = prismaOrThrow();
  const line = await prisma.commercialInquiryLine.findFirst({
    where: { id: lineId, inquiry: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] } },
    select: {
      id: true,
      inquiryId: true,
      lineNumber: true,
      materialNumber: true,
      cableVersionId: true,
      cableDescription: true,
      drumSchedule: true,
      cableTolerancePercent: true,
      configurationPayload: true,
      requestedLengthMeters: true,
      inquiry: { select: { id: true, isCurrent: true, status: true, commercialMetadata: true } },
    },
  });
  if (!line) throw new QuotationFlowError('That cable line is not on this quotation.', 'NOT_FOUND');
  return line;
}

/** A cancelled or closed quotation left every box: nobody changes it any more. */
function closedReason(status: string): string | null {
  return status === 'CANCELLED' || status === 'CLOSED' ? `This quotation is ${status.toLowerCase()} and is read-only.` : null;
}

export function assertWritable(inquiry: { id: string; isCurrent: boolean; status: string; commercialMetadata: unknown }, actor: RequestActor) {
  if (!inquiry.isCurrent) throw new QuotationFlowError('This is an earlier version and is read-only.', 'INVALID_STATE');
  const closed = closedReason(inquiry.status);
  if (closed) throw new QuotationFlowError(closed, 'INVALID_STATE');
  const reason = flowWriteLockedReason(readFlowLockMeta(inquiry.commercialMetadata, inquiry.id), actor);
  if (reason) throw new QuotationFlowError(reason, 'INVALID_STATE');
  if (!readFlowLockMeta(inquiry.commercialMetadata, inquiry.id)) {
    throw new QuotationFlowError('This quotation was not sent to the Technical Office.', 'INVALID_STATE');
  }
}

/** Fields the Technical Office may change on a line. Prices and costing fields are not among them. */
export function technicalLinePatch(body: Record<string, unknown>): {
  patch: UpdateInquiryLineInput;
  description2?: string | null;
  /** The − tolerance (kept on the line's configuration payload); null clears it. */
  negativeTolerancePercent?: number | null;
} {
  const patch: UpdateInquiryLineInput = {};
  if (body.requestedLengthMeters !== undefined) patch.requestedLengthMeters = Number(body.requestedLengthMeters);
  if (body.requestedQuantity !== undefined) patch.requestedQuantity = Number(body.requestedQuantity);
  if (body.cuttingLengthMeters !== undefined) patch.cuttingLengthMeters = Number(body.cuttingLengthMeters);
  if (body.drumType !== undefined) patch.drumType = String(body.drumType);
  if (body.cableTolerancePercent !== undefined) {
    const plus = parseTolerancePercentInput(body.cableTolerancePercent, 'The + tolerance');
    if (plus.ok === false) throw new QuotationFlowError(plus.message, 'VALIDATION_FAILED');
    patch.cableTolerancePercent = plus.value;
  }
  if (body.drumSchedule !== undefined) patch.drumSchedule = (body.drumSchedule ?? null) as UpdateInquiryLineInput['drumSchedule'];
  if (body.notes !== undefined) patch.notes = String(body.notes ?? '');
  for (const [k, v] of Object.entries(patch)) {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new QuotationFlowError(`${k} must be a number.`, 'VALIDATION_FAILED');
  }
  const result: ReturnType<typeof technicalLinePatch> = { patch };
  if (body.cableToleranceNegativePercent !== undefined) {
    const minus = parseTolerancePercentInput(body.cableToleranceNegativePercent, 'The − tolerance');
    if (minus.ok === false) throw new QuotationFlowError(minus.message, 'VALIDATION_FAILED');
    result.negativeTolerancePercent = minus.value;
  }
  if (body.description2 !== undefined) {
    const text = body.description2 === null ? null : String(body.description2).trim().slice(0, 500);
    result.description2 = text || null;
  }
  return result;
}

/**
 * Drums the engineer saves in the Cutting & Drums popup are the drums of this quotation: the Technical
 * Office page has no separate Confirm step, so they are saved confirmed, the same way Recalculate saves its
 * drums. Without this the container study refuses drums set by hand as "not confirmed".
 */
export function technicalScheduleAsSaved(schedule: unknown, now: Date = new Date()): unknown {
  const parsed = parseInquiryDrumSchedule(schedule);
  if (!parsed || !inquiryDrumScheduleHasPhysicalPopulation(parsed)) return schedule;
  return { ...(schedule as Record<string, unknown>), lifecycleStatus: 'CONFIRMED', confirmedAt: now.toISOString() };
}

const fmtMetres = (n: number) => `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n)} m`;

function scheduleWords(schedule: unknown): string {
  const parsed = parseInquiryDrumSchedule(schedule);
  if (!parsed?.rows.length) return 'no drums';
  const drums = parsed.rows.reduce((sum, r) => sum + Number(r.noOfDrums), 0);
  const total = parsed.rows.reduce((sum, r) => sum + Number(r.noOfDrums) * Number(r.cuttingLengthM), 0);
  return `${drums} drum${drums === 1 ? '' : 's'}, ${fmtMetres(total)}`;
}

export async function updateTechnicalOfficeLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  const { patch, description2, negativeTolerancePercent } = technicalLinePatch(body);
  const toleranceChanged = patch.cableTolerancePercent !== undefined || negativeTolerancePercent !== undefined;
  const payload: Record<string, unknown> =
    line.configurationPayload && typeof line.configurationPayload === 'object' && !Array.isArray(line.configurationPayload)
      ? { ...(line.configurationPayload as Record<string, unknown>) }
      : {};
  if (negativeTolerancePercent !== undefined) {
    // Kept where the Eland Cables & Requirements table keeps it, so both read the same line the same way.
    if (negativeTolerancePercent === null) delete payload.cableToleranceNegativePercent;
    else payload.cableToleranceNegativePercent = negativeTolerancePercent;
    patch.configurationPayload = payload as UpdateInquiryLineInput['configurationPayload'];
  }
  const tolerance = effectiveLineTolerance({
    cableTolerancePercent: patch.cableTolerancePercent !== undefined ? patch.cableTolerancePercent : line.cableTolerancePercent,
    configurationPayload: payload,
  });
  if (patch.drumSchedule) {
    patch.drumSchedule = technicalScheduleAsSaved(scheduleWithLineTolerance(patch.drumSchedule as unknown as Record<string, unknown>, tolerance)) as UpdateInquiryLineInput['drumSchedule'];
  }
  if (patch.requestedLengthMeters !== undefined && !(Number(patch.requestedLengthMeters) > 0)) {
    throw new QuotationFlowError('The required length must be more than zero.', 'VALIDATION_FAILED');
  }
  if (Object.keys(patch).length > 0) await updateInquiryLine(line.inquiryId, lineId, patch, actor);
  const data: Prisma.CommercialInquiryLineUpdateInput = {};
  if (description2 !== undefined) data.description2 = description2;
  // A new tolerance is every saved drum's tolerance too, so the drums under the cable and the container
  // study read the same + / − the line shows. The drums themselves (codes, counts, lengths) stay.
  if (toleranceChanged && patch.drumSchedule === undefined && line.drumSchedule && typeof line.drumSchedule === 'object') {
    const saved = line.drumSchedule as Record<string, unknown>;
    const next = scheduleWithLineTolerance(saved, tolerance);
    if (next !== saved) data.drumSchedule = next as Prisma.InputJsonValue;
  }
  // Saving drums must not quietly turn the required length into the cut total: the engineer sees the
  // difference (over or under) instead. The required length is the one given, else the one before.
  if (patch.drumSchedule !== undefined) {
    const required = patch.requestedLengthMeters ?? num(line.requestedLengthMeters);
    if (required != null && required > 0) data.requestedLengthMeters = required;
  }
  if (Object.keys(data).length > 0) await prismaOrThrow().commercialInquiryLine.update({ where: { id: lineId }, data });
  const changes: string[] = [];
  if (patch.requestedLengthMeters !== undefined) changes.push(`required length ${fmtMetres(Number(patch.requestedLengthMeters))}`);
  if (patch.drumSchedule !== undefined) changes.push(`drums: ${scheduleWords(patch.drumSchedule)}`);
  if (description2 !== undefined) changes.push('Description 2');
  if (toleranceChanged && patch.drumSchedule === undefined) {
    changes.push(tolerance.plusPercent === tolerance.minusPercent ? `tolerance ±${tolerance.plusPercent} %` : `tolerance +${tolerance.plusPercent} % / −${tolerance.minusPercent} %`);
  }
  if (changes.length) {
    await recordTechnicalActivity(line.inquiryId, actor, patch.drumSchedule !== undefined ? 'DRUMS_SAVED' : 'LINE_CHANGED', `Line ${line.lineNumber}: ${changes.join(', ')}.`);
  }
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function loadWritableInquiry(inquiryId: string, actor: RequestActor) {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, isCurrent: true, status: true, commercialMetadata: true, customerMasterId: true },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  assertWritable(inquiry, actor);
  return inquiry;
}

function requiredLength(value: unknown): number {
  const length = Number(value ?? 1000);
  if (!Number.isFinite(length) || length <= 0) throw new QuotationFlowError('The required length must be more than zero.', 'VALIDATION_FAILED');
  return length;
}

export function englishText(value: unknown, label: string, max: number): string {
  const checked = validateEnglishOnlyText(value, label);
  if (checked.ok === false) throw new QuotationFlowError(checked.message, 'VALIDATION_FAILED');
  const text = checked.value.trim();
  if (text.length > max) throw new QuotationFlowError(`${label} can have at most ${max} characters.`, 'VALIDATION_FAILED');
  return text;
}

/**
 * Add Cable. A Cable Master cable by its material number; or, when nothing in the Cable Master fits, a
 * cable the engineer built from parameters or designed (custom: true) with its description and, when
 * given, the design file.
 */
export async function addTechnicalOfficeLine(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  await addTechnicalOfficeLineTo(inquiry, body, actor);
  return getTechnicalOfficeQuotation(inquiry.id, actor);
}

/** A design file already stored once (one upload holding many cables): each of its lines points at it. */
export interface StoredDesignFileRef {
  storedFileId: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
}

/**
 * Adds one cable to a quotation the caller has already checked as writable by this engineer, and returns the
 * new line; the technical view is not built here, so adding many cables reads it once at the end.
 * A custom cable takes its design file either as content (`designFile`) or as a file already stored once
 * (`designFileRef`, shared by every cable split from the same upload).
 */
export async function addTechnicalOfficeLineTo(
  inquiry: { id: string; customerMasterId: string | null },
  body: Record<string, unknown> & { designFileRef?: StoredDesignFileRef | null },
  actor: RequestActor
): Promise<{ id: string; lineNumber: number }> {
  requireEngineer(actor);
  const prisma = prismaOrThrow();
  const length = requiredLength(body.requestedLengthMeters);
  assertAddedLineSpec(body);
  if (body.custom === true) {
    const description = englishText(body.description, 'The cable description', 500);
    if (!description) throw new QuotationFlowError('Describe the cable before you add it.', 'VALIDATION_FAILED');
    const source = body.source === 'PARAMETERS' ? 'Built via parameters' : 'Design file';
    const notes = englishText(body.notes ?? '', 'The note', 1000);
    const design = body.designFile && typeof body.designFile === 'object' ? (body.designFile as Record<string, unknown>) : null;
    const designRef = body.designFileRef ?? null;
    if (design && !String(design.fileName || '').trim()) throw new QuotationFlowError('Choose the design file.', 'VALIDATION_FAILED');
    if (design && !String(design.contentBase64 || '').trim()) throw new QuotationFlowError('The design file is empty. Choose it again.', 'VALIDATION_FAILED');
    const added = await addInquiryLine(
      inquiry.id,
      { cableDescription: description, requestedLengthMeters: length, requestedQuantity: 1, notes: [source, notes].filter(Boolean).join(' · ') },
      actor
    );
    if (design || designRef) {
      try {
        if (designRef) {
          await attachStoredFileToInquiryLine(added.id, { kind: LINE_ATTACHMENT_KIND_DESIGN_FILE, ...designRef, source: 'MANUAL_UPLOAD' }, actor);
        } else if (design) {
          await upsertInquiryLineAttachment(
            added.id,
            {
              kind: LINE_ATTACHMENT_KIND_DESIGN_FILE,
              fileName: String(design.fileName || ''),
              mimeType: typeof design.mimeType === 'string' ? design.mimeType : undefined,
              contentBase64: String(design.contentBase64 || ''),
              source: 'MANUAL_UPLOAD',
            },
            actor
          );
        }
      } catch (err) {
        // The cable and its design file go in together: without the file, take the new line out again.
        await deleteInquiryLine(inquiry.id, added.id, actor).catch(() => undefined);
        throw err;
      }
    }
    // The cable's specs (read from its file or typed by the engineer) and its tolerance go on the line.
    const fileName = designRef ? designRef.fileName : design ? String(design.fileName || '') : null;
    await writeAddedLineSpec(added.id, body, actor, fileName);
    await recordTechnicalActivity(inquiry.id, actor, 'CABLE_ADDED', `Line ${added.lineNumber} added (${source.toLowerCase()}): ${description}, ${fmtMetres(length)}.`);
    return { id: added.id, lineNumber: added.lineNumber };
  }
  const materialNumber = typeof body.materialNumber === 'string' ? body.materialNumber.trim() : '';
  // Only an active, approved (or imported) cable this quotation's customer may see: shared, or that customer's own.
  const visibility = cableVisibilityWhere(inquiry.customerMasterId ? [inquiry.customerMasterId] : []);
  const cable = materialNumber
    ? await prisma.cableMaster.findFirst({
        // A cable waiting for approval, or rejected, is never put on a quotation line.
        where: {
          AND: [
            { materialNumber, status: 'ACTIVE', approvalStatus: { in: [...QUOTABLE_CABLE_APPROVAL_STATUSES] } },
            ...(visibility ? [visibility as Prisma.CableMasterWhereInput] : []),
          ],
        },
        select: { id: true },
      })
    : null;
  if (!cable) {
    // Read with the same visibility: another customer's cable answers like a number that does not exist.
    const known = materialNumber
      ? await prisma.cableMaster.findFirst({
          where: { AND: [{ materialNumber }, ...(visibility ? [visibility as Prisma.CableMasterWhereInput] : [])] },
          select: { approvalStatus: true },
        })
      : null;
    const unapproved = known && !isQuotableCableApproval(known.approvalStatus) ? known : null;
    if (unapproved) {
      throw new QuotationFlowError(
        cableWaitsAfterImport(unapproved.approvalStatus) ? cableNotCostedReason(materialNumber, unapproved.approvalStatus)! : `Cable ${materialNumber} is ${unapproved.approvalStatus === 'REJECTED' ? 'rejected' : 'not approved yet'} in the Cable Master, so it cannot be added to a quotation.`,
        'VALIDATION_FAILED'
      );
    }
    throw new QuotationFlowError('Choose a cable from the Cable Master.', 'VALIDATION_FAILED');
  }
  const added = await addInquiryLine(inquiry.id, { materialNumber, requestedLengthMeters: length, requestedQuantity: 1 }, actor);
  await writeAddedLineSpec(added.id, { tolerancePercent: body.tolerancePercent }, actor, null);
  await recordTechnicalActivity(inquiry.id, actor, 'CABLE_ADDED', `Line ${added.lineNumber} added: ${materialNumber}, ${fmtMetres(length)}.`);
  return { id: added.id, lineNumber: added.lineNumber };
}

export async function deleteTechnicalOfficeLine(inquiryId: string, lineId: string, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await deleteInquiryLine(line.inquiryId, lineId, actor);
  await recordTechnicalActivity(line.inquiryId, actor, 'CABLE_DELETED', `Line ${line.lineNumber} deleted${line.materialNumber ? ` (${line.materialNumber})` : ''}.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

/**
 * Reorder the cables of this version (no new version). The line number is the cable's position, the
 * same way Sales and Eland reorder lines, so the grid, Costing and the PDF all read one order. Drums,
 * files, tolerance and notes are kept by line id and move with their cable.
 */
export async function reorderTechnicalOfficeLines(inquiryId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const prisma = prismaOrThrow();
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const ids = Array.isArray(body.lineIds) ? body.lineIds.map((v) => String(v)) : null;
  if (!ids || ids.length === 0) throw new QuotationFlowError('Send every cable line in its new order.', 'VALIDATION_FAILED');
  const before = await prisma.commercialInquiryLine.findMany({
    where: { inquiryId: inquiry.id },
    orderBy: { lineNumber: 'asc' },
    select: { id: true, lineNumber: true },
  });
  const sameSet = before.length === ids.length && new Set(ids).size === ids.length && before.every((l) => ids.includes(l.id));
  if (!sameSet) throw new QuotationFlowError('The list changed since you opened it. Reload and move the cable again.', 'INVALID_STATE');
  const moves = ids
    .map((id, index) => ({ from: before.find((l) => l.id === id)!.lineNumber, to: index + 1 }))
    .filter((m) => m.from !== m.to);
  if (moves.length === 0) return getTechnicalOfficeQuotation(inquiry.id, actor);
  await reorderInquiryLines(inquiry.id, ids, actor);
  await recordTechnicalActivity(
    inquiry.id,
    actor,
    'LINES_REORDERED',
    `Cables reordered: ${moves.map((m) => `line ${m.from} → line ${m.to}`).join(', ')}.`
  );
  return getTechnicalOfficeQuotation(inquiry.id, actor);
}

/** Recalculate: works out the drums for the line only when the engineer asks (never on open). */
export async function recalculateTechnicalOfficeLine(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  // R13-14.6: the cable's approved drum ranks before the best fit, when it holds the length. A plan set by hand is left to the automatic
  // path, which refuses it.
  const length = parseAutoOptimizeTotalLength(body.totalLengthM);
  const byHand = inquiryDrumSchedulePlanSource(parseInquiryDrumSchedule(line.drumSchedule)) === 'MANUAL';
  const tolerance = toleranceOf(body.cableTolerancePercent, line);
  const { use, misfit } = length != null && !byHand ? await approvedChoice(line, length, tolerance) : NO_APPROVED;
  let done: string;
  if (use && length != null) {
    done = await saveApprovedDrums(line, use, length, tolerance, actor);
  } else {
    try {
      const result = await autoOptimizeInquiryLineDrumSchedule(line.inquiryId, lineId, { totalLengthM: body.totalLengthM, cableTolerancePercent: body.cableTolerancePercent }, actor);
      done = withMisfit(result.summary?.expression ?? 'saved', misfit);
    } catch (e) {
      if (misfit && e instanceof Error) throw new QuotationFlowError(`${misfit} ${e.message}`, 'VALIDATION_FAILED');
      throw e;
    }
  }
  await recordTechnicalActivity(line.inquiryId, actor, 'DRUMS_RECALCULATED', `Line ${line.lineNumber}: drums recalculated, ${done}.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export interface DrumSuggestion {
  lineId: string;
  totalLengthM: number;
  cableTolerancePercent: number;
  rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number; drumTolerancePercent: number }>;
  summary: { drumCount: number; totalLengthM: number; expression: string };
  warnings: string[];
  /** R13-14.6: set when the drums are the cable's approved default and not the best fit. */
  source?: 'APPROVED_CABLE_DRUMS';
}

interface ApprovedChoice {
  /** The approved drum, when it is the one to use. */
  use: ApprovedDrumSuggestion | null;
  /** Why the cable's approved drum is not used, in the capacity rule's words; null when it is, or there is none. */
  misfit: string | null;
}

const NO_APPROVED: ApprovedChoice = { use: null, misfit: null };

/** R13-14.6: the cable's approved drum for this length and + tolerance: to use, or why not (then the best fit is taken). */
async function approvedChoice(line: DrumLine & { inquiryId: string }, lengthM: number, tolerancePercent: number): Promise<ApprovedChoice> {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: line.inquiryId }, select: { id: true, commercialMetadata: true } });
  const cable = line.materialNumber ? await prisma.cableMaster.findUnique({ where: { materialNumber: line.materialNumber }, select: { diameter: true, weight: true, voltage: true } }) : null;
  const engineering = technicalLineEngineering({ masterDiameterMm: cable?.diameter, masterWeightKgPerKm: cable?.weight, configurationPayload: line.configurationPayload, description: line.cableDescription ?? null });
  const approved = (await approvedDrumsOfLines(prisma, inquiry, [{ id: line.id, materialNumber: line.materialNumber, engineering, productionLimitM: productionLengthLimitM({ ...engineering, voltage: cable?.voltage }) }])).get(line.id);
  if (!approved) return NO_APPROVED;
  const misfit = approvedDrumMisfit(approved, lengthM, tolerancePercent);
  return { use: misfit ? null : approved, misfit };
}

/** The + tolerance typed for this call, else the line's. */
function toleranceOf(typed: unknown, line: DrumLine): number {
  const n = Number(typed);
  return typed != null && typed !== '' && Number.isFinite(n) && n >= 0 ? n : effectiveLineTolerance(line).plusPercent;
}

/** A Recalculate message that also says why the approved drum was passed over. */
const withMisfit = (done: string, misfit: string | null) => (misfit ? `${done}. ${misfit.replace(/\.$/, '')}` : done);

const drumExpression = (rows: ReadonlyArray<{ noOfDrums: number; cuttingLengthM: number }>) => rows.map((r) => `${r.noOfDrums} × ${r.cuttingLengthM} m`).join(' + ');

/** Recalculate with the cable's approved drum: saved as an automatic plan, the way the best fit is. Returns what was done, in words. */
async function saveApprovedDrums(line: { id: string; inquiryId: string }, approved: ApprovedDrumSuggestion, lengthM: number, tolerancePercent: number, actor: RequestActor): Promise<string> {
  const rows = approvedDrumRows(approved, lengthM).map((r) => ({ ...r, drumTolerancePercent: tolerancePercent }));
  await confirmInquiryDrumSchedule(line.inquiryId, line.id, { rows, cableTolerancePercent: tolerancePercent, planSource: 'AUTO' }, actor);
  return `${drumExpression(rows)} on ${approved.drumCode}, ${APPROVED_DRUM_SOURCE_WORDS}`;
}

type DrumLine = {
  id: string;
  materialNumber: string | null;
  cableDescription?: string | null;
  drumSchedule: unknown;
  cableTolerancePercent: unknown;
  configurationPayload?: unknown;
};

/**
 * Diameter and weight the drum engine may use for a line: the Cable Master's, else the diameter and weight
 * the line itself carries (a custom cable). An estimate from the description is not enough to save drums.
 */
async function knownLineEngineering(line: DrumLine): Promise<{ diameterMm: number; weightKgPerKm: number; voltage: string | null } | null> {
  const cable = line.materialNumber
    ? await prismaOrThrow().cableMaster.findUnique({ where: { materialNumber: line.materialNumber }, select: { diameter: true, weight: true, voltage: true } })
    : null;
  const engineering = technicalLineEngineering({
    masterDiameterMm: cable?.diameter,
    masterWeightKgPerKm: cable?.weight,
    configurationPayload: line.configurationPayload,
    description: line.cableDescription ?? null,
  });
  return engineeringIsKnown(engineering) ? { diameterMm: engineering.diameterMm, weightKgPerKm: engineering.weightKgPerKm, voltage: cable?.voltage ?? null } : null;
}

const NO_ENGINEERING_MESSAGE = 'This cable has no diameter or weight (Cable Master or the line), so drums cannot be proposed.';

/** The drums the optimizer proposes for one cable and length. Reads only; nothing is saved. */
async function proposeDrums(line: DrumLine & { inquiryId?: string }, totalLengthInput: unknown, toleranceInput: unknown): Promise<DrumSuggestion> {
  const totalLengthM = parseAutoOptimizeTotalLength(totalLengthInput);
  if (totalLengthM == null) throw new QuotationFlowError('Enter a required length above zero first.', 'VALIDATION_FAILED');
  // R13-14.6: the cable's approved drum ranks before the best fit, when it holds the length.
  const tolerance = toleranceOf(toleranceInput, line);
  const { use, misfit } = line.inquiryId ? await approvedChoice({ ...line, inquiryId: line.inquiryId }, totalLengthM, tolerance) : NO_APPROVED;
  if (use) {
    const rows = approvedDrumRows(use, totalLengthM).map((r) => ({ ...r, drumTolerancePercent: tolerance }));
    return {
      lineId: line.id,
      totalLengthM,
      cableTolerancePercent: tolerance,
      rows,
      summary: { drumCount: rows.reduce((n, r) => n + r.noOfDrums, 0), totalLengthM, expression: drumExpression(rows) },
      warnings: [],
      source: 'APPROVED_CABLE_DRUMS',
    };
  }
  const engineering = await knownLineEngineering(line);
  if (!engineering) throw new QuotationFlowError(misfit ? `${misfit} ${NO_ENGINEERING_MESSAGE}` : NO_ENGINEERING_MESSAGE, 'VALIDATION_FAILED');
  const allowedDrumCodes = await allowedDrumCodesForLine(prismaOrThrow(), line.id);
  const { cableTolerancePercent, built } = buildAutoDrumProposal({
    drums: await listDrums(),
    allowedDrumCodes,
    diameterMm: engineering.diameterMm,
    weightKgKm: engineering.weightKgPerKm,
    totalLengthM,
    // The line's tolerance is the tolerance of its drums (1 % when nobody set it); a value typed for this
    // call still wins.
    toleranceOverride: toleranceInput ?? effectiveLineTolerance(line).plusPercent,
    storedTolerancePercent: parseInquiryDrumSchedule(line.drumSchedule)?.cableTolerancePercent,
    lineTolerancePercent: line.cableTolerancePercent,
    maxPieceM: productionLengthLimitM(engineering),
  });
  if (built.ok === false) throw new QuotationFlowError(misfit ? `${misfit} ${built.reason}` : built.reason, 'VALIDATION_FAILED');
  return {
    lineId: line.id,
    totalLengthM,
    cableTolerancePercent,
    rows: built.rows.map((r) => ({ drumCode: r.drumCode, noOfDrums: r.noOfDrums, cuttingLengthM: r.cuttingLengthM, drumTolerancePercent: r.drumTolerancePercent })),
    summary: built.summary,
    warnings: misfit ? [misfit, ...built.warnings] : built.warnings,
  };
}

/**
 * Suggest (dry run) for the cutting popup: the proposed drums for the length the engineer typed.
 * Nothing is saved; the popup saves only when the engineer presses Save.
 */
export async function suggestTechnicalOfficeDrums(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  return proposeDrums(line, body.totalLengthM ?? num(line.requestedLengthMeters), body.cableTolerancePercent);
}

export interface RecalculateLineResult {
  lineId: string;
  lineNumber: number;
  status: 'UPDATED' | 'KEPT' | 'SKIPPED' | 'FAILED';
  message: string;
}

/**
 * One Recalculate for the whole quotation: every cable whose drums were not set by hand gets the drums
 * the optimizer proposes for its required length. Drums the engineer saved by hand are kept.
 */
export async function recalculateTechnicalOfficeQuotation(inquiryId: string, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const lines = await prismaOrThrow().commercialInquiryLine.findMany({
    where: { inquiryId: inquiry.id },
    orderBy: { lineNumber: 'asc' },
    select: {
      id: true,
      lineNumber: true,
      materialNumber: true,
      cableDescription: true,
      requestedLengthMeters: true,
      drumSchedule: true,
      cableTolerancePercent: true,
      configurationPayload: true,
    },
  });
  const results: RecalculateLineResult[] = [];
  for (const line of lines) {
    const base = { lineId: line.id, lineNumber: line.lineNumber };
    const schedule = parseInquiryDrumSchedule(line.drumSchedule);
    if (inquiryDrumSchedulePlanSource(schedule) === 'MANUAL') {
      results.push({ ...base, status: 'KEPT', message: 'Drums set by hand were kept.' });
      continue;
    }
    const length = num(line.requestedLengthMeters);
    // R13-14.6: the cable's approved drum ranks before the best fit, when it holds the length.
    const { use, misfit } = length && length > 0 ? await approvedChoice({ ...line, inquiryId: inquiry.id }, length, effectiveLineTolerance(line).plusPercent) : NO_APPROVED;
    if (use) {
      try {
        results.push({ ...base, status: 'UPDATED', message: await saveApprovedDrums({ id: line.id, inquiryId: inquiry.id }, use, length!, effectiveLineTolerance(line).plusPercent, actor) });
      } catch (e) {
        results.push({ ...base, status: 'FAILED', message: e instanceof Error ? e.message : 'The drums could not be worked out.' });
      }
      continue;
    }
    if (!line.materialNumber && !(await knownLineEngineering(line))) {
      results.push({ ...base, status: 'SKIPPED', message: 'Not in the Cable Master and no diameter or weight on the line: set the drums by hand.' });
      continue;
    }
    if (!length || length <= 0) {
      results.push({ ...base, status: 'SKIPPED', message: 'No required length.' });
      continue;
    }
    try {
      // The line's tolerance (1 % when nobody set it) is the tolerance of its drums.
      const cableTolerancePercent = effectiveLineTolerance(line).plusPercent;
      if (line.materialNumber) {
        const done = await autoOptimizeInquiryLineDrumSchedule(inquiry.id, line.id, { totalLengthM: length, cableTolerancePercent }, actor);
        results.push({ ...base, status: 'UPDATED', message: withMisfit(done.summary?.expression ?? 'Drums updated.', misfit) });
      } else {
        // A custom cable: the same engine with the diameter and weight the line carries.
        const proposal = await proposeDrums(line, length, cableTolerancePercent);
        await confirmInquiryDrumSchedule(inquiry.id, line.id, { rows: proposal.rows, cableTolerancePercent, planSource: 'AUTO' }, actor);
        results.push({ ...base, status: 'UPDATED', message: proposal.summary.expression });
      }
    } catch (e) {
      const failed = e instanceof Error ? e.message : 'The drums could not be worked out.';
      results.push({ ...base, status: 'FAILED', message: misfit ? `${misfit} ${failed}` : failed });
    }
  }
  const updated = results.filter((r) => r.status === 'UPDATED').length;
  await recordTechnicalActivity(
    inquiry.id,
    actor,
    'DRUMS_RECALCULATED',
    `Drums recalculated for the quotation: ${updated} of ${lines.length} cable${lines.length === 1 ? '' : 's'} updated.`
  );
  return { results, technical: await getTechnicalOfficeQuotation(inquiry.id, actor) };
}

export async function uploadTechnicalOffer(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  precheckTechnicalOfferRole(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  // The Technical Office, or Costing when an approved Urgent request deferred the upload; either way the owner only.
  const writer = await requireTechnicalOfferWriter(actor, line.inquiryId);
  assertWritable(line.inquiry, actor);
  await upsertInquiryLineAttachment(
    lineId,
    {
      kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER,
      fileName: String(body.fileName || ''),
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      contentBase64: String(body.contentBase64 || ''),
      source: 'MANUAL_UPLOAD',
    },
    actor,
    { roleChecked: writer === 'COSTING_FOR_URGENT' }
  );
  await recordTechnicalActivity(line.inquiryId, actor, 'TDS_UPLOADED', `Line ${line.lineNumber}: technical offer ${String(body.fileName || '')} uploaded.`);
  if (writer !== 'COSTING_FOR_URGENT') {
    await stageLineTds(lineId, body, actor).catch((err) => {
      throw new QuotationFlowError(`Line ${line.lineNumber}: the TDS is saved on the quotation, but it will not enter the Cable Master with the cable. ${err instanceof Error ? err.message : ''}`.trim(), 'CONFLICT');
    });
  }
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function removeTechnicalOffer(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  precheckTechnicalOfferRole(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  const writer = await requireTechnicalOfferWriter(actor, line.inquiryId);
  assertWritable(line.inquiry, actor);
  if (writer !== 'COSTING_FOR_URGENT') await unstageLineTds(lineId, (await getInquiryLineAttachmentContent(lineId, attachmentId, { only: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER })).content, actor);
  await deleteInquiryLineAttachment(lineId, attachmentId, actor, LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, { roleChecked: writer === 'COSTING_FOR_URGENT' });
  await recordTechnicalActivity(line.inquiryId, actor, 'TDS_REMOVED', `Line ${line.lineNumber}: technical offer removed.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function readTechnicalOffer(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  await assertLineOfInquiry(inquiryId, lineId);
  // The technical offer, or any other file of the line (a design file), but never the Costing-only Technical Sheet.
  return getInquiryLineAttachmentContent(lineId, attachmentId, { exclude: LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET });
}

/** R13-14.3: the approved TDS the line shows, before and after Release. Only that PDF, never a BOM. */
export async function readApprovedTds(inquiryId: string, lineId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  const tds = (await shownApprovedTds(prismaOrThrow(), line.inquiryId, [line])).get(line.id)?.tds;
  if (!tds) throw new QuotationFlowError('This line has no approved TDS.', 'NOT_FOUND');
  const { content } = await readStoredFile({ userType: 'internal', name: 'approved-tds-reader' } as RequestActor, tds.storedFileId);
  return { fileName: tds.fileName, mimeType: 'application/pdf', content };
}

/** Costing-only Technical Sheet / BOM uploaded by the Technical Office (hidden from Sales). */
function requireTechSheetViewer(actor: RequestActor) {
  if (!actorMaySeeCostingTechnicalSheet(actor)) {
    throw new QuotationFlowError('Technical Sheet / BOM files are restricted to Technical Office and Costing only.', 'FORBIDDEN');
  }
}

export async function uploadTechnicalSheet(inquiryId: string, lineId: string, body: Record<string, unknown>, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await upsertInquiryLineAttachment(
    lineId,
    {
      kind: LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET,
      fileName: String(body.fileName || ''),
      mimeType: typeof body.mimeType === 'string' ? body.mimeType : undefined,
      contentBase64: String(body.contentBase64 || ''),
      source: 'MANUAL_UPLOAD',
    },
    actor
  );
  await recordTechnicalActivity(line.inquiryId, actor, 'TECH_SHEET_UPLOADED', `Line ${line.lineNumber}: costing technical sheet ${String(body.fileName || '')} uploaded.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function removeTechnicalSheet(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  requireEngineer(actor);
  const line = await assertLineOfInquiry(inquiryId, lineId);
  assertWritable(line.inquiry, actor);
  await deleteInquiryLineAttachment(lineId, attachmentId, actor, LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET);
  await recordTechnicalActivity(line.inquiryId, actor, 'TECH_SHEET_REMOVED', `Line ${line.lineNumber}: costing technical sheet removed.`);
  return getTechnicalOfficeQuotation(line.inquiryId, actor);
}

export async function readTechnicalSheet(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  requireTechSheetViewer(actor);
  await assertLineOfInquiry(inquiryId, lineId);
  return getInquiryLineAttachmentContent(lineId, attachmentId, { only: LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET });
}

/** The files Sales attached (the customer's request), read-only for the Technical Office. */
export async function listQuotationFiles(inquiryId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  return listInquiryAttachments(inquiryId, actor);
}

export async function readQuotationFile(inquiryId: string, attachmentId: string, actor: RequestActor) {
  await requireContentViewer(actor, inquiryId);
  return getInquiryAttachmentContent(inquiryId, attachmentId, actor);
}

/** Cable search for Add Cable: technical fields only. */
export async function searchTechnicalCables(search: unknown, actor: RequestActor) {
  requireEngineer(actor);
  const text = typeof search === 'string' ? search.trim() : '';
  if (text.length < 2) return { cables: [], adverse: { status: adverseCableSourceEnabled() ? 'ready' : 'not_connected' } };
  const prisma = prismaOrThrow();
  const rows = await prisma.cableMaster.findMany({
    // The catalog's own filter: active, GLOBAL cables only (no customer's private cables), test cables left out.
    where: cableSearchWhere({ q: text, customerMasterIds: [] }),
    take: 20,
    orderBy: { materialNumber: 'asc' },
    select: { materialNumber: true, itemCode: true, description: true, voltage: true, conductor: true, conductorSize: true, cores: true, diameter: true, weight: true },
  });
  const adverse = await lookupAdverseCable(text);
  return {
    cables: rows.map((r) => ({ ...withCableConstructionFill(r), diameter: num(r.diameter), weight: num(r.weight) })),
    adverse: { status: adverse.status === 'not_connected' ? 'not_connected' : adverse.status },
  };
}

/** A design file kept on a custom cable line (or any file of the line), for download. */
export async function readTechnicalLineFile(inquiryId: string, lineId: string, attachmentId: string, actor: RequestActor) {
  return readTechnicalOffer(inquiryId, lineId, attachmentId, actor);
}

// The quotation's versions (the activity list reads every version). The chat itself lives in quotationChatService.ts.
async function chatScope(inquiryId: string) {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, versionNo: true, inquiryGroupKey: true, customerId: true, customerMasterId: true, inquiryNumber: true },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  const versions = inquiry.inquiryGroupKey
    ? await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: inquiry.inquiryGroupKey }, select: { id: true, versionNo: true } })
    : [{ id: inquiry.id, versionNo: inquiry.versionNo }];
  return { inquiry, versions };
}


// -------------------------------------------------------------------------------------------------
// Activity: the technical changes made on the quotation (cables, drums, TDS, containers), every version.

export interface TechnicalActivityItem {
  id: string;
  at: string;
  versionNo: number | null;
  actorName: string | null;
  action: string;
  message: string | null;
}

export async function listTechnicalActivity(inquiryId: string, actor: RequestActor): Promise<{ items: TechnicalActivityItem[] }> {
  requireViewer(actor);
  const { versions } = await chatScope(inquiryId);
  const versionOf = new Map(versions.map((v) => [v.id, v.versionNo]));
  const rows = await prismaOrThrow().auditEvent.findMany({
    where: { entity: AUDIT_ENTITY, entityId: { in: versions.map((v) => v.id) } },
    orderBy: { at: 'desc' },
    take: 300,
    select: { id: true, at: true, entityId: true, actorName: true, action: true, message: true },
  });
  return {
    items: rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      versionNo: versionOf.get(r.entityId) ?? null,
      actorName: r.actorName,
      action: r.action,
      message: r.message,
    })),
  };
}
