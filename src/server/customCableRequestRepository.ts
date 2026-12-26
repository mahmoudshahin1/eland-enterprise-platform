/**
 * Custom cable request lifecycle (Customer → Technical Office → Costing → Sales → Customer).
 *
 * The state machine and its role guards live in domain/customCableWorkflow (pure, tested). This module
 * applies the transitions to the database, creates the customer-only Cable Master + BOM the Technical
 * Office assigns, links the approved cable to the inquiry line, and notifies the receiving role by
 * in-app bell AND email after each committed transition (a delivery failure never rolls it back).
 */

import { setCableVersionContext } from './cableVersions/cableVersionContext';
import { repinLinesOfPendingCable } from './cableVersions/cableVersionService';
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import { offerWithCustomerNumber } from './customerPageDetails';
import type { RequestActor } from './auth';
import { appendServerAudit } from './serverAudit';
import { assertCanAccessInquiryOwnership } from './rbac';
import { notifySalesOwnersCopy, notifyWorkflowTransition } from './workflowNotificationService';
import { findSalesCustomerIds, findSalesOwnerUserIds, resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope, technicalOfficeRequestWhere } from './technicalOfficeVisibilityWhere';
import {
  acquireDepartmentHierarchyLock,
  getTechnicalOfficeDelegationScope,
  lockRequestsOrderedTx,
  lockUsersOrderedTx,
} from './orgHierarchyConcurrency';
import { resolveServerDelegationContextForRequest } from './delegationRepository';
import { assertEnglishOnlyText } from '../domain/englishOnlyValidation';
import {
  customCableActorFrom,
  customCableCustomerStatusLabel,
  customCableIsApprovedForUse,
  isCustomCableState,
  tcrStatusForCustomCableState,
  transitionCustomCable,
  type CustomCableAction,
  type CustomCableState,
} from '../domain/customCableWorkflow';
import { describeCableConstruction, type CableParameterSelections } from '../domain/cableParameterRules';
import { CABLE_VISIBILITY_CUSTOMER_ONLY } from '../domain/cableVisibility';
import { missingRequiredMappingAttributes } from '../domain/cableConfigurator/mappingCompleteness';
import { diffQuotationRevisions, type RevisionDiff, type RevisionLine } from '../domain/quotationRevisionDiff';
import { reviseV2Quotation } from './v2QuotationRepository';
import { normalizeBomStage, validateCustomCableBom } from '../domain/customCableBom';
import { CABLE_ATTRIBUTE_KEYS, type CableAttributes } from '../domain/cableWorkbook';
import { findCablesWithIdenticalBom } from './bomIdenticalRepository';
import { listAssignableEngineers } from './orgStructureAdminRepository';
import { appendInternalComment } from './requestCommentRepository';
import { updateRequestIfUnchanged } from './customCableAtomicTransition';
import { approveCustomCableForCosting } from './governanceRepository';
import { autoCostVipRequest, isVipProcess } from './vipAutoCostService';
import { stampSalesReceived } from './salesReceivedStamp';
import type { WorkflowNotificationContext } from '../domain/workflowNotificationPlan';
import { customerOwnerKeys, customerOwnsRequest } from '../domain/customerCableRequestView';
import { INQUIRY_VERSION_REF_SELECT, inquiryVersionRef, type InquiryVersionRef } from './inquiryVersionRef';
import { recordRemovedTds, removeTdsOfPreviousCable } from './lineTdsOnCableChange';
import {
  assertMaySalesReturnCustomCable,
  assertMaySalesReturnCustomCableInTx,
  isCustomCableSalesReturn,
  type SalesReturnGrant,
} from './customCableSalesReturnAccess';

type CodedError = Error & { code: string; details?: unknown };

function fail(
  code: 'NOT_FOUND' | 'VALIDATION_FAILED' | 'INVALID_STATE' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_HOLDER' | 'NOT_IN_TEAM',
  message: string,
  details?: unknown
): never {
  const err = new Error(message) as CodedError;
  err.code = code;
  if (details !== undefined) err.details = details;
  throw err;
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) {
    const err = new Error('Database is not configured.') as CodedError;
    err.code = 'DB_UNAVAILABLE';
    throw err;
  }
  return prisma;
}

const MATERIAL_NUMBER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,39}$/;

export interface CustomCableBomInput {
  rawMaterialCode: string;
  consumption: number;
  uom: string;
  /** Process stage; the same raw material may repeat in different stages. */
  stage?: string;
}

export interface CustomCableWarning {
  code: 'IDENTICAL_BOM';
  materialNumber: string;
}

export interface CreateCustomCableInput {
  materialNumber: string;
  outerDiameterMm: number;
  weightKgKm: number;
  bomLines: CustomCableBomInput[];
  /** Reviewed values from the engineering workbook; each falls back to the customer's configured value. */
  description?: string;
  itemCode?: string;
  specificationCode?: string;
  attributes?: CableAttributes;
  /** Workbook columns with no dedicated field, kept on the request so they can be reviewed and exported. */
  parameters?: Record<string, string>;
}

/** Trims reviewed attributes and drops blanks and unknown keys. */
function cleanAttributes(input: unknown): CableAttributes {
  const source = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(
    CABLE_ATTRIBUTE_KEYS.map((key) => [key, String(source[key] ?? '').trim().slice(0, 200)] as const).filter(([, v]) => v)
  );
}

function cleanParameters(input: unknown): Record<string, string> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(
    Object.entries(input as Record<string, unknown>)
      .slice(0, 80)
      .map(([k, v]) => [k.trim().slice(0, 80), String(v ?? '').trim().slice(0, 500)] as const)
      .filter(([k, v]) => k && v)
  );
}

const requestInclude = {
  inquiry: { select: { id: true, inquiryNumber: true, customerName: true, customerMasterId: true, customerId: true, ...INQUIRY_VERSION_REF_SELECT } },
  inquiryLine: {
    select: {
      id: true,
      lineNumber: true,
      materialNumber: true,
      cableDescription: true,
      requestedQuantity: true,
      requestedLengthMeters: true,
      costingCalculationId: true,
      costingReadinessStatus: true,
    },
  },
  assignedTo: { select: { fullName: true } },
} satisfies Prisma.TechnicalOfficeRequestInclude;

type RequestRow = Prisma.TechnicalOfficeRequestGetPayload<{ include: typeof requestInclude }>;

export interface CustomCableRequestView {
  id: string;
  requestNumber: string;
  state: CustomCableState;
  inquiryId: string | null;
  inquiryNumber: string | null;
  customerName: string | null;
  lineId: string | null;
  lineNumber: number | null;
  description: string;
  requestedLengthMeters: number | null;
  requestedQuantity: number | null;
  configuration: unknown;
  holderUserId: string | null;
  /** Full name of the assigned engineer (holder), for every viewer. */
  holderName: string | null;
  createdMaterialNumber: string | null;
  lastReason: string | null;
  lineCosted: boolean;
  /** VIP_FAST_TRACK | STANDARD_WORKFLOW snapshot (null for requests created before the org phase). */
  processCode: string | null;
  approvedByUserName: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Item 16: the inquiry version the request belongs to (for the shared VersionLabel). */
  inquiryVersion: InquiryVersionRef | null;
  /** Item 16: who sent the request to the Technical Office (the requester recorded on the request). */
  sentByName: string | null;
}

function toView(row: RequestRow): CustomCableRequestView {
  return {
    id: row.id,
    requestNumber: row.requestNumber,
    state: row.customCableState as CustomCableState,
    inquiryId: row.inquiryId,
    inquiryNumber: row.inquiry?.inquiryNumber ?? null,
    customerName: row.inquiry?.customerName ?? row.customer ?? null,
    lineId: row.inquiryLineId,
    lineNumber: row.inquiryLine?.lineNumber ?? null,
    description: row.inquiryLine?.cableDescription || row.freeTextSpecification || row.reason,
    requestedLengthMeters: row.inquiryLine ? Number(row.inquiryLine.requestedLengthMeters) : null,
    requestedQuantity: row.inquiryLine ? Number(row.inquiryLine.requestedQuantity) : null,
    configuration: row.configuration,
    holderUserId: row.assignedToUserId,
    holderName: row.assignedTo?.fullName ?? null,
    createdMaterialNumber: row.createdMaterialNumber,
    lastReason: row.lastReason,
    lineCosted: Boolean(row.inquiryLine?.costingCalculationId),
    processCode: row.processCode,
    approvedByUserName: row.approvedByUserName,
    approvedAt: row.approvedAt ? row.approvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    inquiryVersion: inquiryVersionRef(row.inquiry),
    sentByName: row.requesterName ?? null,
  };
}

/** Internal queue for Technical Office / Costing / Sales (each sees the states of its own stage). */
export async function listCustomCableRequests(
  actor: RequestActor,
  filter: { stage?: 'technical_office' | 'costing' | 'sales' | 'all'; inquiryId?: string; coworkerUserId?: string } = {}
): Promise<CustomCableRequestView[]> {
  const capabilities = customCableActorFrom(actor);
  const stage = filter.stage || 'all';
  const stateGroups: Record<'technical_office' | 'costing' | 'sales', CustomCableState[]> = {
    technical_office: ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'],
    costing: ['COSTING_IN_PROGRESS', 'COSTING_APPROVAL'],
    sales: ['SALES_READY', 'CUSTOMER_NOTIFIED', 'CUSTOMER_APPROVED'],
  };
  const allowed = new Set<CustomCableState>();
  if (capabilities.canWorkTechnicalOffice || capabilities.canApproveCustomCable) stateGroups.technical_office.forEach((s) => allowed.add(s));
  if (capabilities.canWorkCosting) stateGroups.costing.forEach((s) => allowed.add(s));
  if (capabilities.canWorkSales) stateGroups.sales.forEach((s) => allowed.add(s));
  if (allowed.size === 0) fail('UNAUTHORIZED', 'Your role cannot view custom cable requests.');

  let wanted = [...allowed];
  if (stage !== 'all') wanted = wanted.filter((s) => stateGroups[stage].includes(s));
  if (wanted.length === 0) fail('UNAUTHORIZED', 'Your role cannot view custom cable requests for this stage.');

  // Each stage keeps its own states; the Technical Office stage is additionally scoped by the org structure,
  // and Sales also sees (read-only) every open request of the customers its Sales teams own.
  const stageClauses: Prisma.TechnicalOfficeRequestWhereInput[] = [];
  const wantedFor = (group: 'technical_office' | 'costing' | 'sales') => wanted.filter((s) => stateGroups[group].includes(s));
  if (wantedFor('technical_office').length > 0) {
    const [visibility, delegationScope] = await Promise.all([
      resolveActorVisibility(actor),
      getTechnicalOfficeDelegationScope(actor.id),
    ]);
    stageClauses.push({
      AND: [
        // The Technical Office workbench also lists (read-only) what happened after approval or rejection,
        // inside the same org scope: an engineer still only sees assigned or actively delegated requests.
        { customCableState: { in: [...wantedFor('technical_office'), ...(stage === 'technical_office' ? TECHNICAL_OFFICE_FOLLOW_UP_STATES : [])] } },
        technicalOfficeRequestWhere(visibility, filter.coworkerUserId, delegationScope),
      ],
    });
  }
  if (wantedFor('costing').length > 0) stageClauses.push({ customCableState: { in: wantedFor('costing') } });
  if (wantedFor('sales').length > 0) {
    const ownCustomerIds = await findSalesCustomerIds(capabilities.userId);
    stageClauses.push({
      OR: [
        { customCableState: { in: wantedFor('sales') } },
        ...(ownCustomerIds.length > 0
          ? [{ customCableState: { in: [...OPEN_STATES_FOR_SALES_VIEW] }, customerId: { in: ownCustomerIds } }]
          : []),
      ],
    });
  }
  const rows = await requirePrisma().technicalOfficeRequest.findMany({
    where: {
      OR: stageClauses,
      ...(filter.inquiryId ? { inquiryId: filter.inquiryId } : {}),
    },
    include: requestInclude,
    // Newest 200, returned oldest first (queue order), so history never pushes new requests off the list.
    orderBy: { createdAt: 'desc' },
    take: 200,
  });
  return rows.reverse().map(toView);
}

/** States after the Technical Office hand-off, shown read-only in its workbench (Approved / Returned-Rejected pills). */
const TECHNICAL_OFFICE_FOLLOW_UP_STATES: readonly CustomCableState[] = [
  'COSTING_IN_PROGRESS',
  'COSTING_APPROVAL',
  'SALES_READY',
  'CUSTOMER_NOTIFIED',
  'REJECTED',
];

/** Non-terminal states Sales may follow (read-only) for the customers its Sales team owns. */
const OPEN_STATES_FOR_SALES_VIEW: readonly CustomCableState[] = [
  'SUBMITTED_TO_TO',
  'TO_IN_REVIEW',
  'CABLE_CREATED',
  'RETURNED_TO_TO',
  'COSTING_IN_PROGRESS',
  'COSTING_APPROVAL',
];

export interface CustomerCableLineStatus {
  requestId: string;
  lineId: string;
  lineNumber: number;
  state: CustomCableState;
  /** Customer-facing label only — no internal notes, holders, BOM or costs. */
  label: string;
  materialNumber: string | null;
  /** Drum optimization is available once the Technical Office has created and approved the cable. */
  drumOptimizationAvailable: boolean;
}

/** Customer-safe status of the custom cable lines on one inquiry (ownership enforced). */
export async function listCustomerCableLineStatuses(inquiryId: string, actor: RequestActor): Promise<CustomerCableLineStatus[]> {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, customerId: true, customerMasterId: true },
  });
  if (!inquiry) fail('NOT_FOUND', `Inquiry ${inquiryId} not found.`);
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  const rows = await prisma.technicalOfficeRequest.findMany({
    where: { inquiryId: inquiry.id, customCableState: { not: null } },
    include: requestInclude,
    orderBy: { createdAt: 'asc' },
  });
  return rows
    .filter((row) => row.inquiryLine && isCustomCableState(row.customCableState))
    .map((row) => {
      const state = row.customCableState as CustomCableState;
      const approvedForUse = customCableIsApprovedForUse(state);
      return {
        requestId: row.id,
        lineId: row.inquiryLine!.id,
        lineNumber: row.inquiryLine!.lineNumber,
        state,
        label: customCableCustomerStatusLabel(state),
        materialNumber: approvedForUse ? row.inquiryLine!.materialNumber : null,
        drumOptimizationAvailable: approvedForUse && Boolean(row.inquiryLine!.materialNumber),
      };
    });
}

async function loadRequest(requestId: string): Promise<RequestRow> {
  const row = await requirePrisma().technicalOfficeRequest.findFirst({
    where: { OR: [{ id: requestId }, { requestNumber: requestId }] },
    include: requestInclude,
  });
  if (!row) fail('NOT_FOUND', `Custom cable request ${requestId} not found.`);
  if (!isCustomCableState(row.customCableState)) {
    fail('INVALID_STATE', `Request ${row.requestNumber} is not a custom cable request.`);
  }
  return row;
}

/** Actions that belong to the Technical Office stage: the org-structure scope applies to them. */
const TECHNICAL_OFFICE_ACTIONS: readonly CustomCableAction[] = [
  'take',
  'assign',
  'release',
  'mark_cable_created',
  'approve',
  'return_to_engineer',
  'reject',
  'cancel',
];

async function assertTechnicalOfficeScope(row: RequestRow, actor: RequestActor): Promise<void> {
  const [visibility, delegationScope] = await Promise.all([
    resolveActorVisibility(actor),
    getTechnicalOfficeDelegationScope(actor.id),
  ]);
  assertRequestInScope(visibility, row, delegationScope);
}

/** One request, only when the actor's stage and scope allow them to see it (otherwise NOT_FOUND). */
export async function getCustomCableRequest(requestId: string, actor: RequestActor): Promise<CustomCableRequestView> {
  const row = await loadRequest(requestId);
  const capabilities = customCableActorFrom(actor);
  const state = row.customCableState as CustomCableState;
  let visible = false;
  if (capabilities.canWorkTechnicalOffice || capabilities.canApproveCustomCable) {
    visible = (await resolveActorVisibility(actor)).kind === 'unrestricted';
    if (!visible) {
      try {
        await assertTechnicalOfficeScope(row, actor);
        visible = true;
      } catch {
        visible = false;
      }
    }
  }
  if (!visible && capabilities.canWorkCosting && (state === 'COSTING_IN_PROGRESS' || state === 'COSTING_APPROVAL')) visible = true;
  if (!visible && capabilities.canWorkSales) {
    visible =
      state === 'SALES_READY' ||
      state === 'CUSTOMER_NOTIFIED' ||
      (row.customerId !== null && (await findSalesCustomerIds(capabilities.userId)).includes(row.customerId));
  }
  if (!visible) fail('NOT_FOUND', `Custom cable request ${row.requestNumber} not found.`);
  return toView(row);
}

function selectionsOf(row: RequestRow): CableParameterSelections | null {
  const config = (row.configuration || {}) as Record<string, unknown>;
  const selections = config.engineeringSelections;
  return selections && typeof selections === 'object' ? (selections as CableParameterSelections) : null;
}

/** Construction line of the requested cable, for notifications. */
function constructionOf(row: RequestRow): string | null {
  const selections = selectionsOf(row);
  return (selections ? describeCableConstruction(selections) : '') || row.freeTextSpecification || row.inquiryLine?.cableDescription || null;
}

/**
 * Technical Office creates (or re-creates, while unapproved) the customer-only Cable Master and its
 * BOM for the request. Holder or manager only; the cable is NOT usable by anyone else until a manager approves.
 */
export async function createCustomCableMaster(requestId: string, input: CreateCustomCableInput, actor: RequestActor) {
  const capabilities = customCableActorFrom(actor);
  const prisma = requirePrisma();
  const row = await loadRequest(requestId);
  await assertTechnicalOfficeScope(row, actor);
  const state = row.customCableState as CustomCableState;
  if (state === 'CABLE_CREATED') {
    fail('CONFLICT', 'Technical editing is suspended while awaiting Tech Lead approval.');
  }
  // rc7: the manager works directly on an unassigned pool request (no Take); everyone else needs it in review.
  const managerDirect = capabilities.canApproveCustomCable && (state === 'SUBMITTED_TO_TO' || state === 'RETURNED_TO_TO') && row.assignedToUserId == null;
  if (state !== 'TO_IN_REVIEW' && !managerDirect) fail('INVALID_STATE', 'The cable can only be created while the request is in review.');
  const isHolder = capabilities.canWorkTechnicalOffice && row.assignedToUserId === capabilities.userId;
  const activeDelegation =
    !isHolder && !capabilities.canApproveCustomCable && state === 'TO_IN_REVIEW'
      ? await resolveServerDelegationContextForRequest(prisma, actor.id, row)
      : null;
  if (!isHolder && !capabilities.canApproveCustomCable && !activeDelegation) {
    fail('FORBIDDEN', 'Only the holder, an authorized active delegate, or a Technical Office manager can create the cable.');
  }

  const materialNumber = String(input.materialNumber || '').trim();
  if (!MATERIAL_NUMBER_PATTERN.test(materialNumber)) {
    fail('VALIDATION_FAILED', 'Material number must be 1–40 letters, digits, dots or dashes and start with a letter or digit.');
  }
  if (!(Number(input.outerDiameterMm) > 0) || !(Number(input.weightKgKm) > 0)) {
    fail('VALIDATION_FAILED', 'Outer diameter (mm) and weight (kg/km) must be greater than zero.');
  }
  const bom = Array.isArray(input.bomLines) ? input.bomLines : [];
  const bomCheck = validateCustomCableBom(bom);
  if (bomCheck.ok === false) fail('VALIDATION_FAILED', bomCheck.message);
  const rawMaterials = await prisma.rawMaterial.findMany({
    where: { code: { in: bom.map((l) => String(l.rawMaterialCode).trim()) } },
    select: { code: true },
  });
  const known = new Set(rawMaterials.map((r) => r.code.toUpperCase()));
  const unknown = bom.filter((l) => !known.has(String(l.rawMaterialCode).trim().toUpperCase())).map((l) => l.rawMaterialCode);
  if (unknown.length > 0) fail('VALIDATION_FAILED', `Raw material not in master data: ${unknown.join(', ')}.`);

  const existing = await prisma.cableMaster.findUnique({ where: { materialNumber } });
  if (existing && existing.materialNumber !== row.createdMaterialNumber) {
    fail('VALIDATION_FAILED', `Material number ${materialNumber} already exists in Cable Master.`);
  }
  if (existing && existing.approvalStatus === 'APPROVED') {
    fail('INVALID_STATE', 'This cable is already approved and can no longer be edited.');
  }
  if (!row.customerId) fail('VALIDATION_FAILED', 'The request has no customer; a customer-only cable needs an owner.');

  const selections = selectionsOf(row);
  const reviewed = cleanAttributes(input.attributes);
  const parameters = cleanParameters(input.parameters);
  const description =
    String(input.description || '').trim().slice(0, 500) ||
    (selections ? describeCableConstruction(selections) : '') ||
    row.inquiryLine?.cableDescription ||
    `Custom cable ${materialNumber}`;
  const itemCode = String(input.itemCode || '').trim().slice(0, 80) || materialNumber;
  const structured = selections || {};
  const requestedConductor = structured.conductorMaterial
    ? String(structured.conductorMaterial).toUpperCase().startsWith('AL') ? 'Aluminium' : 'Copper'
    : '';
  // The engineer's reviewed workbook values win; the customer's configuration fills what the file does not hold.
  const attributeColumns = {
    family: reviewed.family || structured.family || null,
    voltage: reviewed.voltage || structured.voltage || null,
    conductor: reviewed.conductor || requestedConductor || null,
    conductorSize: reviewed.conductorSize || structured.conductorSize || null,
    cores: reviewed.cores || structured.cores || null,
    insulation: reviewed.insulation || structured.insulation || null,
    screen: reviewed.screen || structured.screenType || null,
    armour: reviewed.armour || structured.armour || null,
    sheath: reviewed.sheath || structured.sheathing || null,
    standard: reviewed.standard || structured.standard || null,
    sheathColour: reviewed.sheathColour || null,
    coreColour: reviewed.coreColour || null,
  };
  const cableData = {
    itemCode,
    customerCode: row.inquiry?.customerId || row.customerId,
    description,
    ...attributeColumns,
    diameter: new Prisma.Decimal(Number(input.outerDiameterMm)),
    weight: new Prisma.Decimal(Number(input.weightKgKm)),
    uom: 'M',
    approvalStatus: 'PENDING_TO_APPROVAL',
    visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY,
    ownerCustomerId: row.customerId,
    sourceBatch: `CUSTOM:${row.requestNumber}`,
    updatedBy: actor.name || actor.email || null,
  };

  await prisma.$transaction(async (tx) => {
    await setCableVersionContext(tx, { by: actor.name || actor.email || null, reason: `Custom cable request ${row.requestNumber}`, batch: `CUSTOM:${row.requestNumber}` });
    if (existing) {
      await tx.cableMaster.update({ where: { materialNumber }, data: cableData });
      await repinLinesOfPendingCable(tx, materialNumber);
      await tx.cableBomLine.deleteMany({ where: { cableMaterialNumber: materialNumber } });
    } else {
      await tx.cableMaster.create({ data: { materialNumber, ...cableData, createdBy: actor.name || actor.email || null } });
    }
    await tx.cableBomLine.createMany({
      data: bom.map((line) => ({
        cableMaterialNumber: materialNumber,
        rawMaterialCode: String(line.rawMaterialCode).trim(),
        consumption: new Prisma.Decimal(Number(line.consumption)),
        uom: String(line.uom).toLowerCase(),
        bomVersion: 1,
        processStage: normalizeBomStage(line.stage),
      })),
    });
    // The attributes (engineering mapping) are filled inside the request: a draft is created, and a draft that
    // already exists takes the reviewed values. A mapping in review or approved is never overwritten here.
    const mapping = await tx.cableEngineeringMapping.findFirst({
      where: { materialNumber, isCurrent: true },
      select: { id: true, status: true },
    });
    if (!mapping) {
      await tx.cableEngineeringMapping.create({
        data: {
          materialNumber,
          status: 'DRAFT',
          mappingStatus: 'PARTIAL',
          dataSource: `Custom cable request ${row.requestNumber}`,
          ...attributeColumns,
          attributes: {},
          createdBy: actor.name || actor.email || null,
        },
      });
    } else if (mapping.status === 'DRAFT') {
      await tx.cableEngineeringMapping.update({ where: { id: mapping.id }, data: attributeColumns });
    }
    const configuration = (row.configuration && typeof row.configuration === 'object' ? row.configuration : {}) as Record<string, unknown>;
    await tx.technicalOfficeRequest.update({
      where: { id: row.id },
      data: {
        createdMaterialNumber: materialNumber,
        configuration: {
          ...configuration,
          importedCable: { specificationCode: String(input.specificationCode || '').trim().slice(0, 80), parameters },
        } as Prisma.InputJsonValue,
      },
    });
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: row.id,
        fromCanonicalStatus: row.canonicalStatus,
        toCanonicalStatus: row.canonicalStatus,
        fromDisplayStatus: row.displayStatus,
        toDisplayStatus: row.displayStatus,
        changedByUserId: actor.id,
        changedByUserName: actor.name || actor.email,
        notes: `Created customer-only cable ${materialNumber} with ${bom.length} BOM line(s)`,
      },
    });
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CableMaster',
    entityId: materialNumber,
    action: existing ? 'UPDATE_CUSTOM_CABLE' : 'CREATE_CUSTOM_CABLE',
    newValue: { requestNumber: row.requestNumber, visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY, bomLineCount: bom.length },
    message: `Technical Office created customer-only cable ${materialNumber} for ${row.requestNumber}`,
  });

  // A BOM identical to another cable's is a warning that shows the pair; it never blocks.
  const identical = await findCablesWithIdenticalBom(materialNumber).catch(() => [] as string[]);
  const warnings: CustomCableWarning[] = identical.map((other) => ({ code: 'IDENTICAL_BOM', materialNumber: other }));
  return { request: toView(await loadRequest(row.id)), warnings };
}

export function buildAssignmentEventMetadata(params: {
  fromState?: CustomCableState | null;
  toState?: CustomCableState | null;
  holderUserId: string | null;
  previousHolderUserId: string | null;
}): Prisma.InputJsonObject {
  return {
    action: 'assign',
    ...(params.fromState ? { fromState: params.fromState } : {}),
    ...(params.toState ? { toState: params.toState } : {}),
    holderUserId: params.holderUserId,
    previousHolderUserId: params.previousHolderUserId,
  };
}

export async function notifyTechnicalOfficeAssignment(params: {
  context: WorkflowNotificationContext;
  actorId: string;
  previousHolderUserId: string | null;
  nextHolderUserId: string | null;
  notifyFn?: typeof notifyWorkflowTransition;
}): Promise<void> {
  const notify = params.notifyFn ?? notifyWorkflowTransition;
  if (params.nextHolderUserId && params.nextHolderUserId !== params.actorId) {
    await notify('TO_ASSIGNED_TO_ENGINEER', {
      ...params.context,
      engineerUserId: params.nextHolderUserId,
    });
  }
  if (
    params.previousHolderUserId &&
    params.previousHolderUserId !== params.nextHolderUserId &&
    params.previousHolderUserId !== params.actorId
  ) {
    await notify('TO_REASSIGNED_FROM_ENGINEER', {
      ...params.context,
      engineerUserId: params.nextHolderUserId,
      previousEngineerUserId: params.previousHolderUserId,
    });
  }
}

/**
 * Legacy Technical Office assignment bridge (T7): routes PATCH /requests/:id/status
 * assignment writes through the same TechnicalOfficeRequestEvent + notification path as
 * `transitionCustomCableRequest('assign')`, without forcing legacy rows (`customCableState == null`)
 * through the custom-cable state machine.
 */
export async function applyLegacyRequestAssignment(params: {
  requestId: string;
  assigneeUserId: string;
  actor: RequestActor;
  notes?: string | null;
}) {
  const prisma = requirePrisma();
  const row = await loadRequest(params.requestId);
  const previousHolderUserId = row.assignedToUserId ?? null;
  const actorName = params.actor.name || params.actor.email || null;
  const trimmedNotes = (params.notes || '').trim();
  const notes = trimmedNotes ? `assign: ${trimmedNotes}` : 'assign';

  const updated = await prisma.$transaction(async (tx) => {
    await tx.technicalOfficeRequest.update({
      where: { id: row.id },
      data: { assignedToUserId: params.assigneeUserId },
    });
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: row.id,
        fromCanonicalStatus: row.canonicalStatus,
        toCanonicalStatus: row.canonicalStatus,
        fromDisplayStatus: row.displayStatus,
        toDisplayStatus: row.displayStatus,
        changedByUserId: params.actor.id,
        changedByUserName: actorName,
        notes,
        metadata: buildAssignmentEventMetadata({
          holderUserId: params.assigneeUserId,
          previousHolderUserId,
        }),
      },
    });
    return tx.technicalOfficeRequest.findUnique({
      where: { id: row.id },
      include: { events: { orderBy: { createdAt: 'desc' } } },
    });
  });

  await appendServerAudit({
    actorId: params.actor.id,
    actorName,
    entity: 'TechnicalOfficeRequest',
    entityId: row.requestNumber,
    action: 'LEGACY_TCR_ASSIGN',
    oldValue: { assignedToUserId: previousHolderUserId },
    newValue: { assignedToUserId: params.assigneeUserId },
    message: `Technical Office request ${row.requestNumber}: assigned to ${params.assigneeUserId}`,
  });

  await notifyTechnicalOfficeAssignment({
    context: {
      inquiryId: row.inquiry?.id ?? row.inquiryId,
      inquiryNumber: row.inquiry?.inquiryNumber,
      customerName: row.inquiry?.customerName,
      customerMasterId: row.inquiry?.customerMasterId ?? row.customerId,
      materialNumber: row.createdMaterialNumber,
      lineNumber: row.inquiryLine?.lineNumber,
      requestId: row.id,
      requestNumber: row.requestNumber,
      constructionDescription: constructionOf(row),
      reason: trimmedNotes || null,
      engineerUserId: params.assigneeUserId,
      previousEngineerUserId: previousHolderUserId,
    },
    actorId: params.actor.id,
    previousHolderUserId,
    nextHolderUserId: params.assigneeUserId,
  });

  return updated;
}

/** Applies one workflow action. Guards live in the pure state machine; this adds data preconditions + effects. */
export async function transitionCustomCableRequest(
  requestId: string,
  action: CustomCableAction,
  input: { reason?: string; assigneeUserId?: string },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const row = await loadRequest(requestId);
  const capabilities = customCableActorFrom(actor);
  if (TECHNICAL_OFFICE_ACTIONS.includes(action)) {
    const [visibility, delegationScope] = await Promise.all([
      resolveActorVisibility(actor),
      getTechnicalOfficeDelegationScope(actor.id),
    ]);
    assertRequestInScope(visibility, row, delegationScope);
    // Supervisors (team position, not an RBAC role) distribute work like the Tech Lead; plain engineers never do.
    if (capabilities.canWorkTechnicalOffice && visibility.kind !== 'own') capabilities.canDistributeWork = true;
  }
  const current = { state: row.customCableState as CustomCableState, holderUserId: row.assignedToUserId, processCode: row.processCode };
  // Customers may only act on requests of their own organization (another one's is reported as missing).
  if (actor.userType === 'customer') {
    const refs = [row.customerId, row.inquiry?.customerId ?? null, row.inquiry?.customerMasterId ?? null];
    if (!customerOwnsRequest(customerOwnerKeys(actor), refs)) fail('NOT_FOUND', `Custom cable request ${requestId} not found.`);
  }

  if (action === 'mark_cable_created' && !row.createdMaterialNumber) {
    fail('VALIDATION_FAILED', 'Create the cable and assign its BOM before submitting it for approval.');
  }
  if (action === 'mark_cable_created') {
    const mapping = await prisma.cableEngineeringMapping.findFirst({
      where: { materialNumber: row.createdMaterialNumber!, isCurrent: true },
      select: { family: true, voltage: true, standard: true, conductor: true, conductorSize: true, cores: true, insulation: true, screen: true, armour: true, sheath: true },
    });
    const missing = missingRequiredMappingAttributes(mapping);
    if (missing.length > 0) {
      fail('VALIDATION_FAILED', `Complete the cable attributes before submitting it for approval. Missing: ${missing.join(', ')}.`);
    }
  }
  if (action === 'approve') {
    const bomCount = row.createdMaterialNumber
      ? await prisma.cableBomLine.count({ where: { cableMaterialNumber: row.createdMaterialNumber } })
      : 0;
    if (!row.createdMaterialNumber || bomCount === 0) fail('VALIDATION_FAILED', 'The cable and its BOM must exist before approval.');
  }
  if (action === 'notify_customer' && row.inquiryLineId) {
    const quoted = await prisma.commercialQuotation.findFirst({
      where: { inquiryId: row.inquiryId ?? undefined, isCurrent: true, lines: { some: { inquiryLineId: row.inquiryLineId } } },
      select: { id: true },
    });
    if (!quoted) {
      fail('VALIDATION_FAILED', 'Add this cable to the current quotation (create the next version) before notifying the customer.');
    }
  }
  if (action === 'complete_costing' && !row.inquiryLine?.costingCalculationId) {
    fail('VALIDATION_FAILED', 'Run costing for this line before completing it.');
  }

  if (action === 'assign') {
    const visibility = await resolveActorVisibility(actor);
    capabilities.supervisedEngineerIds = visibility.kind === 'teams' ? [...visibility.engineerUserIds] : [];
    // Managers too may only assign active members of a Technical Office team (never an arbitrary user).
    if (input.assigneeUserId) {
      const assignable = await listAssignableEngineers(actor);
      if (!assignable.some((e) => e.userId === input.assigneeUserId)) {
        fail('VALIDATION_FAILED', 'Choose an active engineer of a Technical Office team.');
      }
    }
  }

  if (action === 'cancel' && input.reason) {
    assertEnglishOnlyText(input.reason, 'Cancellation reason');
  }
  if (action === 'reject' && input.reason) {
    assertEnglishOnlyText(input.reason, 'Rejection reason');
  }
  if (action === 'return_to_engineer' && input.reason) {
    assertEnglishOnlyText(input.reason, 'Return reason');
  }

  const delegationContext =
    action === 'mark_cable_created'
      ? await resolveServerDelegationContextForRequest(prisma, actor.id, row)
      : null;

  const result = transitionCustomCable(current, action, capabilities, { reason: input.reason, assigneeUserId: input.assigneeUserId }, delegationContext);
  if (result.ok === false) {
    fail(
      result.code === 'INVALID_STATE' || result.code === 'NOT_HOLDER'
        ? result.code
        : result.code === 'FORBIDDEN' || result.code === 'NOT_IN_TEAM'
          ? result.code
          : 'VALIDATION_FAILED',
      result.message,
      { code: result.code }
    );
  }

  // B2 review: the drawer's Sales returns follow the Sales workbench's owner rule (holder, Sales manager / administrator,
  // or on an unheld inquiry a rep whose team owns the customer); refused with 403 before anything is written.
  const salesReturnGrant: SalesReturnGrant | null = isCustomCableSalesReturn(action)
    ? await assertMaySalesReturnCustomCable(row.inquiryId, actor)
    : null;

  const next = result.next;
  const status = tcrStatusForCustomCableState(next.state);
  const reason = (input.reason || '').trim() || null;
  const actorName = actor.name || actor.email || null;
  let removedTds: string[] = [];

  await prisma.$transaction(async (tx) => {
    await acquireDepartmentHierarchyLock(tx, ['Technical Office'], 'SHARED');
    await lockUsersOrderedTx(tx, [actor.id, next.holderUserId, current.holderUserId]);
    // The inquiry before the request row, the order the Sales workbench's own return locks them in.
    if (salesReturnGrant) await assertMaySalesReturnCustomCableInTx(tx, salesReturnGrant);
    await lockRequestsOrderedTx(tx, [row.id]);
    // Guarded write first: when someone else changed the request since it was read, nothing below runs.
    await updateRequestIfUnchanged(tx, row, action, {
      customCableState: next.state,
      canonicalStatus: status.canonical,
      displayStatus: status.display,
      assignedToUserId: next.holderUserId,
      lastReason: reason ?? row.lastReason,
      ...(action === 'assign' ? { assignedByUserId: actor.id ?? null } : {}),
      ...(action === 'cancel' ? { cancelledAt: new Date(), cancelledByUserId: actor.id ?? null, cancelReason: reason } : {}),
      ...(action === 'approve' ? { approvedByUserName: actorName, approvedAt: new Date() } : {}),
    });
    if (action === 'approve' && row.createdMaterialNumber) {
      await tx.cableMaster.update({
        where: { materialNumber: row.createdMaterialNumber },
        data: { approvalStatus: 'APPROVED', updatedBy: actorName },
      });
      if (row.inquiryLineId) {
        // The line may have been given another cable while this one waited: the TDS on it is that cable's.
        const { materialNumber: replaced } = await tx.commercialInquiryLine.findUniqueOrThrow({ where: { id: row.inquiryLineId }, select: { materialNumber: true } });
        if (replaced && replaced !== row.createdMaterialNumber) removedTds = await removeTdsOfPreviousCable(tx, row.inquiryLineId);
        await tx.commercialInquiryLine.update({
          where: { id: row.inquiryLineId },
          data: {
            materialNumber: row.createdMaterialNumber,
            cableAuthorityStatus: 'EXISTING_CABLE',
            status: 'CABLE_VALIDATED',
            costingReadinessStatus: 'NOT_READY',
          },
        });
        await tx.designBom.updateMany({
          where: { sourceInquiryLineId: row.inquiryLineId, status: { not: 'REJECTED' } },
          data: { status: 'APPROVED' },
        });
      }
    }
    if (action === 'reject' && row.inquiryLineId) {
      await tx.designBom.updateMany({
        where: { sourceInquiryLineId: row.inquiryLineId },
        data: { status: 'REJECTED' },
      });
      await tx.inquiryLineCableMatch.updateMany({
        where: { inquiryLineId: row.inquiryLineId, status: { in: ['SUGGESTED', 'LINKED'] } },
        data: { status: 'REJECTED' },
      });
    }
    // A cable the customer withdrew leaves the inquiry: its line is cancelled with it.
    if (action === 'customer_cancel' && row.inquiryLineId) {
      await tx.commercialInquiryLine.update({ where: { id: row.inquiryLineId }, data: { status: 'CANCELLED' } });
    }
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: row.id,
        fromCanonicalStatus: row.canonicalStatus,
        toCanonicalStatus: status.canonical,
        fromDisplayStatus: row.displayStatus,
        toDisplayStatus: status.display,
        changedByUserId: actor.id,
        changedByUserName: actorName,
        notes: reason ? `${action}: ${reason}` : action,
        metadata:
          action === 'assign'
            ? buildAssignmentEventMetadata({
                fromState: current.state,
                toState: next.state,
                holderUserId: next.holderUserId,
                previousHolderUserId: current.holderUserId,
              })
            : {
                action,
                fromState: current.state,
                toState: next.state,
                holderUserId: next.holderUserId,
                ...(delegationContext && delegationContext.delegateUserId === actor.id
                  ? {
                      executedViaDelegation: true,
                      delegationId: delegationContext.delegationId,
                      workOwnerUserId: delegationContext.workOwnerUserId,
                      createdByUserId: delegationContext.createdByUserId,
                    }
                  : {}),
              },
      },
    });
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName,
    entity: 'TechnicalOfficeRequest',
    entityId: row.requestNumber,
    action: `CUSTOM_CABLE_${action.toUpperCase()}`,
    oldValue: { state: current.state },
    newValue: { state: next.state },
    message: `Custom cable ${row.requestNumber}: ${current.state} → ${next.state}`,
  });
  if (row.inquiryLineId) await recordRemovedTds(row.inquiryLineId, removedTds, actor);

  // The Tech Lead's return reason is kept in the internal comments so the engineer sees it in the thread.
  if (action === 'return_to_engineer' && reason) {
    await appendInternalComment(row, `Returned to engineer: ${reason}`, actor).catch((err) => {
      console.warn('[custom-cable] return comment not recorded (transition kept)', row.requestNumber, err);
    });
  }

  // Tech Lead approval makes the cable costable: approve its engineering mapping and publish its BOM as governed
  // lines (gates 1-2). Post-commit and non-fatal: a failure here simply leaves the costing gates blocked.
  if (action === 'approve' && row.createdMaterialNumber) {
    await approveCustomCableForCosting(row.createdMaterialNumber, actor, row.requestNumber).catch((err) => {
      console.error('[custom-cable] mapping/BOM approval for costing failed (approval kept)', row.requestNumber, err);
    });
  }

  if (next.state === 'SALES_READY') await stampSalesReceived(row.inquiryId);

  // After commit: in-app + email to the receiving role. Never throws and never rolls the transition back.
  if (result.event || action === 'assign') {
    const context: WorkflowNotificationContext = {
      inquiryId: row.inquiry?.id ?? row.inquiryId,
      inquiryNumber: row.inquiry?.inquiryNumber,
      customerName: row.inquiry?.customerName,
      customerMasterId: row.inquiry?.customerMasterId ?? row.customerId,
      materialNumber: row.createdMaterialNumber,
      lineNumber: row.inquiryLine?.lineNumber,
      requestId: row.id,
      requestNumber: row.requestNumber,
      constructionDescription: constructionOf(row),
      reason,
      engineerUserId: next.holderUserId,
      ...(action === 'assign' ? { previousEngineerUserId: current.holderUserId } : {}),
    };
    if (action === 'assign') {
      await notifyTechnicalOfficeAssignment({
        context,
        actorId: actor.id,
        previousHolderUserId: current.holderUserId,
        nextHolderUserId: next.holderUserId,
      });
    } else if (result.event) {
      await notifyWorkflowTransition(result.event, context);
      // The customer's Sales owners get an information copy of the main handoffs.
      if ((result.event === 'TO_TO_COSTING' || result.event === 'COSTING_TO_SALES') && row.customerId) {
        const salesOwnerUserIds = await findSalesOwnerUserIds(row.customerId).catch(() => []);
        await notifySalesOwnersCopy(result.event, { ...context, salesOwnerUserIds });
      }
      // VIP fast track: cost the approved cable right away (never throws; falls back to the Costing queue on any block).
      if (action === 'approve' && isVipProcess(row.processCode)) {
        await autoCostVipRequest({ requestId: row.id, actor, context });
      }
    }
  }

  return toView(await loadRequest(row.id));
}

/**
 * Sales: creates the next quotation version (V1 → V2) containing every custom cable that Costing has
 * completed and that is not yet quoted. V1 is marked SUPERSEDED; V2 is the version that continues.
 */
export async function reviseQuotationWithReadyCustomCables(inquiryId: string, actor: RequestActor) {
  const capabilities = customCableActorFrom(actor);
  if (!capabilities.canWorkSales) fail('UNAUTHORIZED', 'Only Sales can revise the quotation with newly ready cables.');
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true },
  });
  if (!inquiry) fail('NOT_FOUND', `Inquiry ${inquiryId} not found.`);
  const ready = await prisma.technicalOfficeRequest.findMany({
    where: { inquiryId: inquiry.id, customCableState: 'SALES_READY', inquiryLineId: { not: null } },
    select: { inquiryLineId: true },
  });
  const lineIds = ready.map((r) => r.inquiryLineId).filter((id): id is string => Boolean(id));
  if (lineIds.length === 0) fail('VALIDATION_FAILED', 'No costed custom cable is waiting to be added to the quotation.');
  const revised = await reviseV2Quotation(inquiry.id, actor, { additionalInquiryLineIds: lineIds });
  return { quotationId: revised.id, quotationNumber: revised.quotationNumber, versionNo: revised.versionNo, addedLineCount: lineIds.length };
}

export interface QuotationRevisionDiffView {
  current: { quotationNumber: string; versionNo: number };
  previous: { versionNo: number } | null;
  diff: RevisionDiff | null;
}

function toRevisionLines(lines: Array<{
  inquiryLineId: string | null;
  lineNumber: number;
  materialNumber: string | null;
  itemDescription: string;
  quantity: Prisma.Decimal;
  lengthMeters: Prisma.Decimal;
}>): RevisionLine[] {
  return lines.map((l) => ({
    inquiryLineId: l.inquiryLineId,
    lineNumber: l.lineNumber,
    materialNumber: l.materialNumber,
    description: l.itemDescription,
    quantity: Number(l.quantity),
    lengthMeters: Number(l.lengthMeters),
    lineTotal: null,
  }));
}

/** "Changes vs previous version" for the current quotation of an inquiry (customer-safe: no costs, BOM or prices). */
export async function getQuotationRevisionDiff(inquiryId: string, actor: RequestActor): Promise<QuotationRevisionDiffView | null> {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: { id: true, customerId: true, customerMasterId: true },
  });
  if (!inquiry) fail('NOT_FOUND', `Inquiry ${inquiryId} not found.`);
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  const current = await prisma.commercialQuotation.findFirst({
    where: { inquiryId: inquiry.id, isCurrent: true },
    orderBy: { versionNo: 'desc' },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!current) return null;
  const previous = current.supersedesQuotationId
    ? await prisma.commercialQuotation.findUnique({
        where: { id: current.supersedesQuotationId },
        include: { lines: { orderBy: { lineNumber: 'asc' } } },
      })
    : null;
  return {
    current: { quotationNumber: offerWithCustomerNumber(actor, current).quotationNumber, versionNo: current.versionNo },
    previous: previous ? { versionNo: previous.versionNo } : null,
    diff: previous ? diffQuotationRevisions(toRevisionLines(previous.lines), toRevisionLines(current.lines)) : null,
  };
}
