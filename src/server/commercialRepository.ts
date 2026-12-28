import { assertNotCostedPerDrum } from './multipliedCosting';
import { assertContainerTakesLoad } from './containerChoiceOnCalculate';
import { outOfDateCosting } from '../domain/costingOutOfDate';
import { assertCableOpenToCustomer } from './customerCatalogScope';
import { offerLineDrumCount, offerLineQuantity } from '../domain/orderLengthPlan';
import { resolveInquiryProcess } from './inquiryProcessRepository';
import { QUOTATION_FREIGHT_META_KEY } from '../domain/costing/quotationFreight';
import { assertMayViewLineCostBreakdown } from './lineCostingAccess';
import { Prisma, InquiryStatus, InquiryLineStatus, QuotationStatus } from '@prisma/client';
import { lineToleranceLocksDrumTolerance, resolveLineTolerance } from '../domain/drumScheduleSummary';
import { applyCostingOverrides, type CostingInputOverrides } from './costing/costingInputOverrides';
import { getPrisma } from './db';
import { isDemoFallbackAllowed } from './demoMode';
import { allocateNextNumber, allocateNextNumberTx } from './numberSequenceService';
import { CREATED_BY_USER_ID_KEY } from '../domain/quotationSalesOwner';
import { inquiryNumberSequenceFor, isSalesQuotationRecord, legacyInquiryNumbers, recordNoun } from '../domain/salesQuotationNumber';
import { lockSalesOfferNumberTx, nextOfferVersionNo, salesQuotationOfferIdentity } from './salesQuotationOfferNumber';
import { legacyNumberWhere } from './legacyInquiryNumber';
import { appendAudit } from '../platform/audit/auditLogService';
import { evaluatePersistedCable, listDrums } from './masterDataRepository';
import { sendToTechnicalOffice } from './customCableRequestService';
import { prismaCustomCableRequestDeps } from './customCableRequestDeps';
import type { ConfiguratorSelections } from '../domain/cableConfigurator/cableConfiguratorFields';
import { isGovernedDrumSelection } from '../domain/drumPlanService';
import { DEFAULT_ASSUMED_CLEARANCE_MM, optimizeDrumPlan } from '../domain/drumOptimizationService';
import { autoDrumScheduleFromPlan, parseAutoOptimizeTotalLength } from '../domain/inquiryAutoDrumSchedule';
import { notifyWorkflowTransition } from './workflowNotificationService';
import {
  canEditInquiryDrumScheduleInPlace,
  inquiryDrumSchedulePlanSource,
  inquiryDrumScheduleRowsEquivalent,
  parseInquiryDrumSchedule,
  type InquiryDrumPlanSource,
} from '../domain/inquiryDrumSchedule';
import {
  buildConfirmedVersionADrumSchedule,
  evaluateVersionADrumScheduleConfirm,
} from '../domain/versionADrumScheduleConfirm';
import { evaluateCableCostingReadiness } from './governanceRepository';
import { executeCostingForInquiryLine } from './costingOrchestrationService';
import {
  copyCableMasterAttachmentsToLine,
  copyLineAttachmentsToLine,
  linesMissingTechnicalOffer,
} from './attachmentRepository';
import { buildCostingRequestFromInquiryLine } from '../services/costingRequestService';
import {
  collectInquirySubmitHeaderCodes,
  formatInquirySubmitHeaderMessage,
} from '../services/inquiryHeaderFormService';
import { notifyInquirySubmitted as notifyInquirySubmittedLegacy } from './notificationService';
import { notifyStandardWorkflowEvent } from './standardWorkflowNotifications';
import { assertCanAccessInquiryOwnership } from './rbac';
import { issue } from '../platform/errors/domainError';
import { RequestActor } from './auth';
import { readStoredFile, writeStoredFile } from './fileStorage';
import {
  isInquirySentOrSubmitted,
  CUSTOMER_NEVER_WRITES_METADATA_KEYS,
  CUSTOMER_V2_EDITABLE_METADATA_KEYS,
  STAFF_PRICED_METADATA_KEYS,
  lockedHeaderFieldChanged,
  portalInquiryHeaderLocked,
  isRevisionWorthyHeaderPatch,
  keepServerOwnedPortalMetadata,
  portalInquiryEditable,
  portalLifecycleFromInquiry,
} from '../domain/inquiryPortalLifecycle';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { onPathMetadata, ordinaryRequestGoesOnPath, readRequestFiles } from './customerRequestHandOver';
import { isCustomerRequestOnPath } from '../domain/customerRequest';
import { assertInquiryVersionWritable, assertMayChangeLines, assertVersionPriceable, quotationFlowLockedReason, technicalOfficeWorksOnRequest } from './inquiryVersionGuard';
import {
  DEFAULT_INQUIRY_FILE_VISIBILITY,
  inquiryFileDepartmentOf,
  inquiryFileViewerOf,
  inquiryFileVisibleTo,
  type InquiryFileViewer,
  isInquiryFileVisibilityValue,
  mayChooseFileVisibility,
  mayRemoveInquiryFile,
  type InquiryFileVisibilityValue,
} from '../domain/inquiryFileVisibility';
import { FLOW_LOCK_META_KEY } from '../domain/quotationFlow';
import { INQUIRY_LOCKED_LINE, inquiryEditBlockedReason } from '../domain/inquiryVersioning';
import { lookupCustomerMasterId, resolveCustomerMasterIdForActor, assertCustomerBusinessScope } from './customerScope';
import { customerOwnershipKeys } from './customerScopeGuard';
import { assertCustomerActiveForQuoting } from './customerCompanyStatus';
import { applyMarketMetalSourceOnUpdate, applySystemMarketMetalDefaultsOnCreate } from '../domain/marketMetalPriceDefaults';
import { assertInquiryMetalOverridePatchAllowed } from '../domain/inquiryMetalOverridePolicy';
import {
  getEffectiveCreateTimeMarketMetalDefaults,
  requiredMetalsForStoredInquiry,
  snapshotMissingInquiryMetalPrices,
} from './marketMetalPriceDefaultRepository';
import {
  AddInquiryLineInput,
  CreateInquiryInput,
  CreateQuotationInput,
  UpdateInquiryInput,
  UpdateInquiryLineInput,
} from '../domain/commercialDomain';
import {
  applyInquiryProcessToMetadata,
  commercialMetadataRecord,
  preserveImmutableInquiryProcess,
  inquiryProcessForCreator,
  stripClientInquiryProcessOverrides,
} from '../domain/inquiryProcessResolver';
import { appendServerAudit } from './serverAudit';
import {
  cancelReasonProblem,
  isCancelRequestPending,
  normalizeCancelReason,
  salesOrderExistsForCancel,
} from '../domain/inquiryCancelRequest';
import { assertStandardSubmitAllowed, canSubmitInquiry, getInquiryProcessCode } from '../domain/inquiryProcessCommands';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import {
  inquiryLineCableIdentityChanged,
  nextInquiryLineMaterialNumber,
} from '../domain/inquiryLineCableSelection';
import {
  noteVipFastTrackWorkflowBoundary,
  startStandardInquiryWorkflow,
} from './workflowRuntimeRepository';
import { defaultNewInquiryIncoterm } from '../domain/globalIncotermMaster';
import { stampSalesReceived } from './salesReceivedStamp';
import { recordRemovedTds, removeTdsOfPreviousCable } from './lineTdsOnCableChange';
import { issuedOfferNumber, realQuotationNumber } from '../domain/quotationDraftNumber';
import { pendingCableOnLine, readLineNewCable, withServerLineNewCable, withoutLineNewCable } from '../domain/cableLibrary/lineNewCable';
import { removeOrphanQuotationCableQuietly } from './cableLibrary/quotationNewCableBinding';
import { assertSalesOfferOwner } from './salesOfferOwnerGuard';
import { allowedDrumCodesForLine } from './packing/linePackingResolve';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { resolveInquiryFreight, vipFreightBasis } from '../domain/inquiryGrandTotal';
import { loadFreightCoverage } from './freightCoverageLoader';
import { productionLengthLimitM } from '../domain/v2CuttingLengthService';

/** A JSON column value: a missing or null payload is stored as JSON null. */
function jsonOrNull(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue);
}

const inquiryLineAttachmentSelect = {
  id: true,
  kind: true,
  fileName: true,
  mimeType: true,
  byteSize: true,
  source: true,
  uploadedBy: true,
  createdAt: true,
} as const;

const inquiryLineAttachmentsInclude = {
  attachments: {
    orderBy: { kind: 'asc' as const },
    select: inquiryLineAttachmentSelect,
  },
} as const;

async function fetchInquiryLineWithAttachments(lineId: string) {
  const prisma = requirePrisma();
  return prisma.commercialInquiryLine.findUnique({
    where: { id: lineId },
    include: inquiryLineAttachmentsInclude,
  });
}

async function assertInquirySubmitHeader(inquiry: { id: string; commercialMetadata?: unknown }) {
  const meta = commercialMetadataRecord(inquiry.commercialMetadata);
  const requiredMetals = await requiredMetalsForStoredInquiry(inquiry.id);
  const codes = collectInquirySubmitHeaderCodes({
    copperPriceRate: meta.copperPriceRate,
    aluminiumPriceRate: meta.aluminiumPriceRate,
    requiredMetals,
  });
  if (codes.length === 0) return;
  const err = new Error(formatInquirySubmitHeaderMessage(codes)) as Error & {
    code: string;
    codes: string[];
  };
  err.code = codes.length === 1 ? codes[0] : 'METAL_PRICE_REQUIRED';
  err.codes = codes;
  throw err;
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

function positiveNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function metricsFromDrumSchedule(schedule: ReturnType<typeof parseInquiryDrumSchedule>): {
  requestedQuantity: number | null;
  requestedLengthMeters: number | null;
  cuttingLengthMeters: number | null;
  drumType: string | null;
} {
  const rows = schedule?.rows || [];
  let drums = 0;
  let length = 0;
  const cuttings = new Set<number>();
  let firstCutting: number | null = null;
  let firstCode: string | null = null;
  for (const row of rows) {
    const count = Math.floor(Number(row.noOfDrums));
    const cutting = Number(row.cuttingLengthM);
    const code = String(row.drumCode || '').trim();
    if (!(count > 0) || !(cutting > 0) || !code) continue;
    drums += count;
    length += count * cutting;
    cuttings.add(cutting);
    if (firstCutting == null) firstCutting = cutting;
    if (!firstCode) firstCode = code;
  }
  return {
    requestedQuantity: drums > 0 ? drums : null,
    requestedLengthMeters: length > 0 ? length : null,
    cuttingLengthMeters: cuttings.size > 0 ? firstCutting : null,
    drumType: firstCode,
  };
}

function resolveRequestedLengthMeters(
  input: {
    requestedQuantity?: unknown;
    requestedLengthMeters?: unknown;
    cuttingLengthMeters?: unknown;
    drumSchedule?: unknown;
  },
  fallbackLengthMeters: unknown
): number {
  const quantity = positiveNumber(input.requestedQuantity);
  const cuttingLength = positiveNumber(input.cuttingLengthMeters);

  let scheduleSum = 0;
  let distinctCuttings = 0;
  if (input.drumSchedule) {
    const parsed = parseInquiryDrumSchedule(input.drumSchedule);
    if (parsed?.rows?.length) {
      const cuttings = new Set<number>();
      scheduleSum = parsed.rows.reduce((acc, row) => {
        const drums = positiveNumber(row.noOfDrums);
        const cutting = positiveNumber(row.cuttingLengthM);
        if (drums == null || cutting == null) return acc;
        cuttings.add(cutting);
        return acc + drums * cutting;
      }, 0);
      distinctCuttings = cuttings.size;
    }
  }

  if (distinctCuttings > 1 && scheduleSum > 0) return scheduleSum;
  if (quantity != null && cuttingLength != null) return quantity * cuttingLength;
  if (scheduleSum > 0) return scheduleSum;
  return positiveNumber(input.requestedLengthMeters) ?? positiveNumber(fallbackLengthMeters) ?? 1000;
}

// ==========================================
// 1. INQUIRY DOMAIN METHODS
// ==========================================

export async function createInquiry(
  input: CreateInquiryInput,
  actor: RequestActor
) {
  const prisma = requirePrisma();

  let customerId: string;
  let customerMasterId: string | null = null;
  let customerName: string | null;
  if (actor.userType === 'customer') {
    assertCustomerBusinessScope(actor);
    // Never honor client customerId / customerName. Bind to the authenticated CustomerUser master.
    customerMasterId = await resolveCustomerMasterIdForActor(actor);
    customerId = actor.customerCode || actor.customerId || actor.id || actor.email || 'u-cust-default';
    customerName = null;
  } else if (input.customerMasterId) {
    // Sales-led RFQ for a chosen customer: the customer must exist; never fall back to the actor.
    const chosen = await prisma.customer.findUnique({ where: { id: String(input.customerMasterId) } });
    if (!chosen) {
      throw issue('NOT_FOUND', `Customer ${input.customerMasterId} was not found in Customer Master.`);
    }
    customerMasterId = chosen.id;
    customerId = chosen.code || chosen.id;
    customerName = null;
  } else {
    customerId = input.customerId || actor.id || actor.email || 'u-cust-default';
    customerMasterId = (await lookupCustomerMasterId(customerId)) || (await resolveCustomerMasterIdForActor(actor));
    customerName = input.customerName || null;
  }
  // A6: no new inquiry / RFQ / quotation for an INACTIVE company (409 "Activate customer before quoting").
  await assertCustomerActiveForQuoting(prisma, customerMasterId);

  // What the server writes on a quotation (its state, acceptance, cancel request, prices…) is never taken from the screen, on create as on an edit.
  const strippedInputMetadata = keepServerOwnedPortalMetadata(
    {},
    stripClientInquiryProcessOverrides(commercialMetadataRecord(input.commercialMetadata))
  );
  if (actor.userType === 'customer') for (const key of CUSTOMER_NEVER_WRITES_METADATA_KEYS) delete strippedInputMetadata[key];
  const systemMetalDefaults = await getEffectiveCreateTimeMarketMetalDefaults();
  const baseMetadata = applySystemMarketMetalDefaultsOnCreate(strippedInputMetadata, systemMetalDefaults);
  // Item 15: a sales-created inquiry runs the Standard path for every customer; a customer's own inquiry
  // keeps the customer's process. The configuration channel below still follows the customer, as before.
  const customerProcess = await resolveInquiryProcess(customerMasterId);
  const resolvedProcess = inquiryProcessForCreator(actor.userType, customerProcess);

  // Every inquiry tier shares the canonical yearly sequence and allocates inside
  // the same transaction as the document insert.
  let inquiryNumber = '';
  let groupKey = input.customerReference || inquiryNumber;

  const commercialMetadata = applyInquiryProcessToMetadata(baseMetadata, resolvedProcess);
  // Owner rules match the creator by id (item 0).
  commercialMetadata[CREATED_BY_USER_ID_KEY] = actor.id ?? null;
  if (actor.userType !== 'customer' && input.customerMasterId) {
    commercialMetadata.originChannel = 'SALES_RFQ';
    commercialMetadata.createdOnBehalfBy = actor.name || actor.email || actor.id || 'user';
  }
  // VIP Fast Track and explicit Standard assignments enter the V2 configuration path.
  // SYSTEM_DEFAULT Version A creates stay off that channel and keep the existing submit contract.
  if (
    customerProcess.processCode === 'VIP_FAST_TRACK' ||
    (customerProcess.processCode === 'STANDARD_WORKFLOW' && customerProcess.source !== 'SYSTEM_DEFAULT')
  ) {
    commercialMetadata.workflowChannel = 'V2_CONFIGURATION';
  }
  const activeIncoterms = await prisma.incoterm.findMany({
    where: { active: true },
    select: { code: true, name: true, active: true },
  });
  let customerPreferenceIncoterm: string | null = null;
  let masterCurrency: string | null = null;
  let masterPaymentTerms: string | null = null;
  let masterDeliveryTerms: string | null = null;
  let masterContact: string | null = null;
  if (customerMasterId) {
    const customer = await prisma.customer.findUnique({
      where: { id: customerMasterId },
      include: { paymentTerm: true, contacts: { where: { active: true }, orderBy: { isPrimary: 'desc' } } },
    });
    if (customer) {
      customerPreferenceIncoterm = customer.defaultIncoterm ?? null;
      masterCurrency = customer.defaultCurrency || null;
      masterPaymentTerms = customer.paymentTerm?.name || customer.paymentTerms || null;
      masterDeliveryTerms = customer.deliveryTerms || null;
      if (!customerName) customerName = customer.name.trim() || customer.legalName?.trim() || null;
      const primary = customer.contacts.find((c) => c.isPrimary && c.active) || customer.contacts[0];
      masterContact = primary?.name || null;
      const contactPhone = primary?.phone || primary?.mobile;
      if (contactPhone) commercialMetadata.contactPhone = contactPhone;
    }
  }
  commercialMetadata.portalLifecycle = 'OPEN';
  // Only Costing's own step writes the freight.
  delete commercialMetadata[QUOTATION_FREIGHT_META_KEY];
  if (!customerName) customerName = actor.userType === 'customer' ? actor.name || 'Customer' : 'Energya Client';
  const incoterms = defaultNewInquiryIncoterm({
    explicitIncoterm: input.incoterms,
    customerPreferenceIncoterm,
    activeMaster: activeIncoterms,
  });

  const inquiry = await prisma.$transaction(async (tx) => {
    // Item 6: a Sales quotation is numbered QUO…, a customer's inquiry INQ….
    inquiryNumber = (await allocateNextNumberTx(tx, inquiryNumberSequenceFor(commercialMetadata), new Date())).value;
    // The inquiry number is the stable parent key; a shared customer reference must not merge two inquiries.
    groupKey = inquiryNumber;
    commercialMetadata.displayInquiryNumber = inquiryNumber;
    return tx.commercialInquiry.create({
      data: {
      inquiryNumber,
      customerId,
      customerMasterId,
      customerName,
      contactPerson: input.contactPerson || masterContact || actor.name || null,
      customerReference: input.customerReference || null,
      inquiryDate: input.inquiryDate ? new Date(input.inquiryDate) : new Date(),
      requestedDeliveryDate: input.requestedDeliveryDate ? new Date(input.requestedDeliveryDate) : null,
      currency: (input.currency || masterCurrency || 'USD').toUpperCase(),
      incoterms,
      paymentTerms: input.paymentTerms || masterPaymentTerms,
      deliveryTerms: input.deliveryTerms || masterDeliveryTerms,
      projectName: input.projectName || null,
      status: 'DRAFT',
      notes: input.notes || null,
      salesAgent: input.salesAgent || null,
      quotationOwner: input.quotationOwner || actor.name || actor.email || null,
      commercialMetadata: commercialMetadata as Prisma.InputJsonValue,
      inquiryGroupKey: groupKey,
      versionNo: 1,
      isCurrent: true,
      createdBy: actor.name || actor.email || 'user',
      modifiedBy: actor.name || actor.email || 'user',
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: true },
    });
  });

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'CREATE',
    newValue: {
      inquiryNumber: inquiry.inquiryNumber,
      customerId,
      customerName,
      inquiryProcessCode: resolvedProcess.processCode,
      inquiryProcessSource: resolvedProcess.source,
    },
    message: `Created commercial inquiry ${inquiry.inquiryNumber} for ${customerName}`,
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'INQUIRY_PROCESS_ASSIGNED',
    newValue: {
      customerMasterId,
      inquiryProcessCode: resolvedProcess.processCode,
      inquiryProcessSource: resolvedProcess.source,
    },
    message: `Assigned inquiry process ${resolvedProcess.processCode} (${resolvedProcess.source}) on create`,
  });

  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'CommercialInquiry',
        entityId: inquiry.inquiryNumber,
        action: 'CREATE',
        newValue: { inquiryNumber: inquiry.inquiryNumber, customerId, customerName },
        message: `Created commercial inquiry ${inquiry.inquiryNumber} for ${customerName}`,
      },
    });
  }

  return inquiry;
}

const PORTAL_LIFECYCLE_FILTERS = new Set(['OPEN', 'NOT_SUBMITTED', 'CANCELED', 'ACCEPTED']);

function jsonLifecycleEquals(value: string): Prisma.CommercialInquiryWhereInput {
  return { commercialMetadata: { path: ['portalLifecycle'], equals: value } };
}

function jsonLifecycleMissing(): Prisma.CommercialInquiryWhereInput {
  return {
    OR: [
      { commercialMetadata: { equals: Prisma.DbNull } },
      { commercialMetadata: { equals: Prisma.JsonNull } },
      { commercialMetadata: { path: ['portalLifecycle'], equals: Prisma.AnyNull } },
    ],
  };
}

function portalLifecycleWhere(status: string): Prisma.CommercialInquiryWhereInput {
  if (status === 'OPEN') {
    return {
      OR: [jsonLifecycleEquals('OPEN'), { AND: [{ status: 'DRAFT' }, jsonLifecycleMissing()] }],
    };
  }
  if (status === 'CANCELED') {
    return {
      OR: [jsonLifecycleEquals('CANCELED'), { AND: [{ status: 'CANCELLED' }, jsonLifecycleMissing()] }],
    };
  }
  if (status === 'ACCEPTED') {
    return {
      OR: [jsonLifecycleEquals('ACCEPTED'), { AND: [{ status: 'CLOSED' }, jsonLifecycleMissing()] }],
    };
  }
  return {
    OR: [
      jsonLifecycleEquals('NOT_SUBMITTED'),
      {
        AND: [
          {
            status: {
              in: [
                'SUBMITTED',
                'UNDER_REVIEW',
                'ENGINEERING_REVIEW',
                'ENGINEERING_BLOCKED',
                'READY_FOR_COMMERCIAL',
                'QUOTED',
              ],
            },
          },
          jsonLifecycleMissing(),
        ],
      },
    ],
  };
}

export type InquiryListFilter = {
  customerId?: string;
  customerIds?: string[];
  customerMasterIds?: string[];
  status?: string;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  isCurrent?: boolean;
  page?: number;
  pageSize?: number;
  sortBy?: 'inquiryDate' | 'updatedAt' | 'customerName' | 'status';
  sortDir?: 'asc' | 'desc';
  /** What the reader may see at all (salesRecordScope.ts); null or absent: everything. */
  salesScope?: Prisma.CommercialInquiryWhereInput | null;
};

export function inquiryListWhere(filter?: InquiryListFilter): Prisma.CommercialInquiryWhereInput {
  const andList: Prisma.CommercialInquiryWhereInput[] = filter?.salesScope ? [filter.salesScope] : [];

  // P4: a customer filter that was asked for but is empty is denied (403), never dropped.
  const owned = customerOwnershipKeys(filter);
  if (owned) {
    const or: Prisma.CommercialInquiryWhereInput[] = [];
    if (owned.customerIds.length) or.push({ customerId: { in: owned.customerIds } });
    if (owned.customerMasterIds.length) or.push({ customerMasterId: { in: owned.customerMasterIds } });
    andList.push({ OR: or });
  } else if (filter?.customerId) {
    andList.push({ customerId: filter.customerId });
  }
  if (filter?.status && filter.status !== 'ALL') {
    andList.push(
      PORTAL_LIFECYCLE_FILTERS.has(filter.status)
        ? portalLifecycleWhere(filter.status)
        : { status: filter.status as InquiryStatus }
    );
  }
  if (filter?.isCurrent !== undefined) andList.push({ isCurrent: filter.isCurrent });
  if (filter?.dateFrom) {
    const from = new Date(filter.dateFrom);
    if (!Number.isNaN(from.getTime())) andList.push({ inquiryDate: { gte: from } });
  }
  if (filter?.dateTo) {
    const to = new Date(filter.dateTo);
    if (!Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      andList.push({ inquiryDate: { lte: to } });
    }
  }
  if (filter?.q) {
    const legacy = legacyNumberWhere(filter.q);
    andList.push({
      OR: [
        { inquiryNumber: { contains: filter.q, mode: 'insensitive' } },
        { customerName: { contains: filter.q, mode: 'insensitive' } },
        { customerReference: { contains: filter.q, mode: 'insensitive' } },
        { projectName: { contains: filter.q, mode: 'insensitive' } },
        // Item 6: the old INQ number of a renumbered Sales quotation still finds it.
        ...(legacy ? [legacy] : []),
      ],
    });
  }

  return andList.length ? { AND: andList } : {};
}

export async function listInquiries(filter?: InquiryListFilter) {
  const prisma = getPrisma();
  if (!prisma) {
    if (!isDemoFallbackAllowed()) {
      throw new Error('PostgreSQL is not configured or not reachable.');
    }
    return {
      total: 0,
      page: Math.max(1, filter?.page || 1),
      pageSize: Math.min(100, Math.max(1, filter?.pageSize || 25)),
      inquiries: [],
    };
  }
  const where = inquiryListWhere(filter);
  const page = Math.max(1, filter?.page || 1);
  const pageSize = Math.min(100, Math.max(1, filter?.pageSize || 25));
  const sortBy = filter?.sortBy || 'updatedAt';
  const sortDir = filter?.sortDir || 'desc';

  const [total, rows] = await prisma.$transaction([
    prisma.commercialInquiry.count({ where }),
    prisma.commercialInquiry.findMany({
      where,
      include: {
        lines: { orderBy: { lineNumber: 'asc' } },
        quotations: { where: { isCurrent: true } },
      },
      orderBy: { [sortBy]: sortDir },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
  ]);

  return { total, page, pageSize, inquiries: rows };
}

/**
 * One inquiry with its cables, quotations and files. `viewer` is who the reply is for (inquiryFileViewerOf(actor)): the
 * file list follows the same rule as the file list endpoint. A caller that gives no viewer gets no files at all.
 */
export async function getInquiryById(id: string, viewer?: InquiryFileViewer) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id }, { inquiryNumber: id }] },
    include: {
      lines: {
        orderBy: { lineNumber: 'asc' },
        include: inquiryLineAttachmentsInclude,
      },
      quotations: { orderBy: [{ quotationNumber: 'asc' }, { versionNo: 'desc' }] },
      attachments: { orderBy: { createdAt: 'desc' }, select: inquiryFileListSelect },
    },
  });
  if (!inquiry) return inquiry;
  inquiry.attachments = viewer ? await inquiryFilesVisibleTo(inquiry.id, inquiry.attachments, viewer) : [];
  // A calculated draft whose cables, drums or priced header changed goes back to Draft before anyone reads it.
  const { settleStaleInquiryCalculation } = await import('./inquiryPortalLifecycleRepository');
  const settled = await settleStaleInquiryCalculation(inquiry);
  if (settled !== inquiry) inquiry.commercialMetadata = settled.commercialMetadata;
  const materialNumbers = inquiry.lines
    .map((line) => line.materialNumber)
    .filter((value): value is string => Boolean(value));
  const cables = materialNumbers.length
    ? await prisma.cableMaster.findMany({
        where: { materialNumber: { in: materialNumbers } },
        select: { materialNumber: true, conductor: true, voltage: true, conductorSize: true },
      })
    : [];
  // Cable Master is the source of the line's Voltage / Conductor / Size columns.
  const cableByMaterial = new Map(cables.map((cable) => [cable.materialNumber, cable]));
  const withConductor = {
    ...inquiry,
    lines: inquiry.lines.map((line) => {
      const cable = line.materialNumber ? cableByMaterial.get(line.materialNumber) : undefined;
      return {
        ...line,
        conductor: cable?.conductor ?? null,
        voltage: cable?.voltage ?? null,
        conductorSize: cable?.conductorSize ?? null,
      };
    }),
  };
  const { attachInquiryCommercialPricing } = await import('./commercialLinePricingAttach');
  return attachInquiryCommercialPricing(withConductor);
}

export async function addInquiryLine(
  inquiryId: string,
  input: AddInquiryLineInput,
  actor: { id?: string; name?: string; email?: string; userType?: string; customerId?: string; customerMasterIds?: string[] }
) {
  const prisma = requirePrisma();
  await assertCableOpenToCustomer(actor, input.materialNumber);
  const { inquiry } = await resolveMutableInquiryForEdit(inquiryId, actor as RequestActor, {
    isLineWrite: true,
    reason: 'Inquiry line added after calculation/submission',
  });

  const nextLineNumber = inquiry.lines.length > 0 ? Math.max(...inquiry.lines.map((l) => l.lineNumber)) + 1 : 1;
  const requestedQuantity = positiveNumber(input.requestedQuantity) ?? 1;
  const cuttingLengthMeters = positiveNumber(input.cuttingLengthMeters);
  const requestedLengthMeters = resolveRequestedLengthMeters(
    {
      requestedQuantity,
      requestedLengthMeters: input.requestedLengthMeters,
      cuttingLengthMeters,
      drumSchedule: input.drumSchedule,
    },
    1000
  );

  // Path A (existing Cable Master) vs Path B (configured custom cable → Send to Technical Office)
  let cableAuthorityStatus = 'CONFIGURATION_REQUIRED';
  let authoritativeMaterialNumber = input.materialNumber || null;
  let cableDescription = input.cableDescription || 'Custom Cable';
  const technicalOfficeRequestId: string | null = null;
  let costingReadinessStatus = 'NOT_READY';
  let materialCost: number | null = null;
  let costingRunId: string | null = null;
  let lineStatus: InquiryLineStatus = 'DRAFT';

  // PATH A — Existing Cable Master Selection
  if (input.materialNumber) {
    const decision = await evaluatePersistedCable(
      { materialNumber: input.materialNumber },
      { customerMasterIds: actor.userType === 'customer' ? actor.customerMasterIds ?? [] : null }
    );
    cableAuthorityStatus = decision.code;

    if (decision.code === 'EXISTING_CABLE' && decision.cable) {
      authoritativeMaterialNumber = decision.cable.materialNumber;
      cableDescription = decision.cable.description || cableDescription;
      lineStatus = 'CABLE_VALIDATED';

      // Check Costing Feasibility for Path A
      const readiness = await evaluateCableCostingReadiness(authoritativeMaterialNumber);
      if (readiness.length > 0) {
        costingReadinessStatus = readiness[0].overallStatus;
        if (readiness[0].overallStatus === 'READY_FOR_COSTING') {
          lineStatus = 'COSTING_READY';
        }
      }
    }
  } else if (input.configurationPayload) {
    // PATH B — a configured custom cable. There is one way to create a cable request: "Send to Technical Office"
    // (validation, catalog-match check, TCR number, line + request in one transaction, Technical Office notified).
    const payload = input.configurationPayload as Record<string, unknown>;
    const selections = (payload.engineeringSelections && typeof payload.engineeringSelections === 'object'
      ? payload.engineeringSelections
      : payload) as ConfiguratorSelections;
    const sent = await sendToTechnicalOffice(
      actor,
      inquiry.id,
      {
        selections,
        requesterName: actor.name || actor.email || '',
        requesterEmail: actor.email || '',
        company: inquiry.customerName,
        notes: input.notes,
        // rc8: the line's total metres, and drums × cutting only when the customer planned them.
        totalLengthMeters: requestedLengthMeters,
        drums: cuttingLengthMeters ? requestedQuantity : undefined,
        cuttingLengthMeters: cuttingLengthMeters ?? undefined,
        requestAnyway: Boolean(input.forceCustomCable),
      },
      prismaCustomCableRequestDeps
    );
    return (await fetchInquiryLineWithAttachments(sent.lineId)) || prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: sent.lineId } });
  }

  const line = await prisma.commercialInquiryLine.create({
    data: {
      inquiryId: inquiry.id,
      lineNumber: nextLineNumber,
      materialNumber: authoritativeMaterialNumber,
      customerCode: input.customerCode || null,
      itemCode: input.itemCode || null,
      cableDescription,
      requestedQuantity,
      quantityUom: input.quantityUom || 'KM',
      requestedLengthMeters,
      cuttingLengthMeters,
      drumType: input.drumType?.trim() || null,
      cableTolerancePercent:
        input.cableTolerancePercent != null ? input.cableTolerancePercent : null,
      drumSchedule: input.drumSchedule
        ? (input.drumSchedule as unknown as Prisma.InputJsonValue)
        : null,
      // A new line never carries a new-cable record from the client: only the Technical Office build writes one.
      configurationPayload: (withoutLineNewCable(input.configurationPayload) as unknown as Prisma.InputJsonValue) || null,
      cableAuthorityStatus,
      technicalOfficeRequestId,
      costingReadinessStatus,
      costingRunId,
      materialCost,
      materialCostCurrency: inquiry.currency || 'USD',
      status: lineStatus,
      notes: input.notes || null,
    },
  });

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiryLine',
    entityId: line.id,
    action: 'CREATE',
    newValue: { inquiryNumber: inquiry.inquiryNumber, lineNumber: nextLineNumber, cableAuthorityStatus },
    message: `Added Line #${nextLineNumber} to Inquiry ${inquiry.inquiryNumber} (${cableAuthorityStatus})`,
  });

  if (authoritativeMaterialNumber) {
    await copyCableMasterAttachmentsToLine(line.id, authoritativeMaterialNumber, actor);
  }

  if (authoritativeMaterialNumber && costingReadinessStatus === 'READY_FOR_COSTING') {
    try {
      const calculated = await calculateInquiryLineCost(inquiry.id, line.id, actor, { allowSubmitted: false });
      const withAttachments = await fetchInquiryLineWithAttachments(calculated.line.id);
      return withAttachments || calculated.line;
    } catch (err) {
      const blocking = (err as Error & { blockingReasons?: string[] }).blockingReasons;
      await prisma.commercialInquiryLine.update({
        where: { id: line.id },
        data: {
          costingReadinessStatus: 'NOT_READY',
          status: blocking?.length ? 'COSTING_NOT_READY' : line.status,
        },
      });
    }
  }

  const withAttachments = await fetchInquiryLineWithAttachments(line.id);
  return withAttachments || line;
}

export async function submitInquiry(
  inquiryId: string,
  actor: { id?: string; name?: string; email?: string; userType?: string; customerId?: string }
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  assertStandardSubmitAllowed(inquiry);
  // Technical Office path: a version on the path is submitted or priced only after release.
  assertVersionPriceable(inquiry);

  // V2 configuration inquiries cannot fall through to the Version A submit contract.
  // Version A inquiries (workflowChannel is not V2_CONFIGURATION) keep that contract.
  if (isV2InquiryMetadata(inquiry.commercialMetadata)) {
    const { submitV2Inquiry } = await import('./v2InquiryConfigurationRepository');
    await submitV2Inquiry(inquiry.id, actor as RequestActor);
    return getInquiryById(inquiry.id, inquiryFileViewerOf(actor));
  }

  if (inquiry.lines.length === 0) {
    const err = new Error('Cannot submit an inquiry with zero line items.');
    (err as Error & { code: string }).code = 'EMPTY_INQUIRY';
    throw err;
  }

  if (inquiry.status !== 'DRAFT' && inquiry.status !== 'UNDER_REVIEW') {
    const err = new Error(`Inquiry ${inquiry.inquiryNumber} cannot be submitted from status ${inquiry.status}.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }

  inquiry.commercialMetadata = (await snapshotMissingInquiryMetalPrices(inquiry.id)) as typeof inquiry.commercialMetadata;
  await assertInquirySubmitHeader(inquiry);

  const stillMissing = inquiry.lines.filter((line) => line.materialNumber && !line.costingCalculationId);
  if (stillMissing.length > 0) {
    const lineNos = stillMissing.map((l) => l.lineNumber).join(', ');
    const err = new Error(
      `Calculation required before submit. Run Calculate Cost for line(s): ${lineNos}.`
    );
    (err as Error & { code: string; lineNumbers?: number[] }).code = 'CALCULATION_REQUIRED';
    (err as Error & { lineNumbers?: number[] }).lineNumbers = stillMissing.map((l) => l.lineNumber);
    throw err;
  }

  const missingTechnicalOffer = await linesMissingTechnicalOffer(inquiry.id);
  if (missingTechnicalOffer.length > 0) {
    const lineNos = missingTechnicalOffer.join(', ');
    const err = new Error(
      `Technical Offer attachment required before submit for line(s): ${lineNos}.`
    );
    (err as Error & { code: string; lineNumbers?: number[] }).code = 'TECHNICAL_OFFER_REQUIRED';
    (err as Error & { lineNumbers?: number[] }).lineNumbers = missingTechnicalOffer;
    throw err;
  }

  const refreshed = await prisma.commercialInquiry.findFirst({
    where: { id: inquiry.id },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  const updated = await prisma.commercialInquiry.update({
    where: { id: inquiry.id },
    data: { status: 'SUBMITTED', modifiedBy: actor.name || actor.email || inquiry.modifiedBy },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: true },
  });

  await stampSalesReceived(inquiry.id);

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'SUBMIT',
    oldValue: { status: inquiry.status },
    newValue: { status: 'SUBMITTED', lineCount: refreshed?.lines.length || inquiry.lines.length },
    message: `Submitted commercial inquiry ${inquiry.inquiryNumber} with ${inquiry.lines.length} lines`,
  });

  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'CommercialInquiry',
        entityId: inquiry.inquiryNumber,
        action: 'SUBMIT',
        oldValue: { status: inquiry.status },
        newValue: { status: 'SUBMITTED' },
        message: `Submitted commercial inquiry ${inquiry.inquiryNumber}`,
      },
    });
  }

  await notifyInquirySubmittedLegacy({
    inquiryNumber: inquiry.inquiryNumber,
    customerName: inquiry.customerName,
    lineCount: inquiry.lines.length,
    submittedBy: actor.name || actor.email || 'user',
  });
  await notifyStandardWorkflowEvent({
    eventCode: 'INQUIRY_SUBMITTED',
    title: `Inquiry submitted: ${inquiry.inquiryNumber}`,
    message: `${inquiry.customerName} submitted ${inquiry.lines.length} line(s).`,
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    customerMasterId: inquiry.customerMasterId,
    notifyRole: 'SALES_MANAGER',
  });

  await startStandardInquiryWorkflow(
    {
      id: updated.id,
      inquiryNumber: updated.inquiryNumber,
      customerMasterId: updated.customerMasterId,
      commercialMetadata: updated.commercialMetadata,
    },
    actor as RequestActor
  );

  try {
    const { runStandardWorkflowAfterSubmit } = await import('./standardWorkflowOrchestrator');
    await runStandardWorkflowAfterSubmit(updated.id, actor as RequestActor);
  } catch (err) {
    console.warn('[standard-workflow] post-submit orchestrator stopped at gate', err);
  }

  return updated;
}

/**
 * Customer sends the (calculated) inquiry to Sales. Server-authoritative replacement for the old
 * browser-written "submittedToSales" metadata: it submits the inquiry when still a draft (so every
 * submit rule applies), records the hand-off on the inquiry, audits it, and notifies Sales by
 * in-app bell AND email. Notification failure never rolls the hand-off back. Idempotent.
 */
export async function sendInquiryToSales(
  inquiryId: string,
  input: { fulfillmentType?: unknown },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const found = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!found) {
    const err = new Error(`Inquiry ${inquiryId} not found.`) as Error & { code: string };
    err.code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, found.customerId, found.customerMasterId);

  const fulfillmentType = input.fulfillmentType === 'SALES_AGREEMENT' ? 'SALES_AGREEMENT' : 'DIRECT_ORDER';
  const existingMeta = (found.commercialMetadata || {}) as Record<string, unknown>;
  if (existingMeta.submittedToSales === true) {
    return { inquiry: await getInquiryById(found.id, inquiryFileViewerOf(actor)), alreadySent: true };
  }
  await assertNotCostedPerDrum(prisma, found);
  const isVip = getInquiryProcessCode(found) === 'VIP_FAST_TRACK';
  // An ordinary customer's own request: a file alone is enough, and the Technical Office adds the cables from it.
  const ordinaryRequest = !isVip && !isSalesQuotationRecord(found.commercialMetadata);
  if (found.lines.length === 0 && !ordinaryRequest) {
    const err = new Error('Add at least one cable line before sending the inquiry to Sales.') as Error & { code: string };
    err.code = 'EMPTY_INQUIRY';
    throw err;
  }
  if (isVip) {
    // The customer approves what Calculate priced: the current version, calculated, with nothing changed since.
    const { settleStaleInquiryCalculation } = await import('./inquiryPortalLifecycleRepository');
    const settled = await settleStaleInquiryCalculation(found);
    if (found.isCurrent === false || portalLifecycleFromInquiry(settled) !== 'NOT_SUBMITTED') {
      const err = new Error(
        found.isCurrent === false
          ? 'This is an earlier version. Open the current version to send it to Sales.'
          : 'Calculate the inquiry first: the cables, drums or terms changed after the last Calculate.'
      ) as Error & { code: string };
      err.code = 'INVALID_STATE';
      throw err;
    }
  }

  let onPath = false;
  if (ordinaryRequest) {
    onPath = await ordinaryRequestGoesOnPath(found, () => submitInquiry(found.id, actor));
  } else if (canSubmitInquiry(found) && (found.status === 'DRAFT' || found.status === 'UNDER_REVIEW')) {
    // Only Standard Workflow inquiries submit here (calculation done, technical offer, header).
    // VIP Fast Track inquiries stay DRAFT until quotation Issue (D-A) and proceed directly to Sales hand-off.
    await submitInquiry(found.id, actor);
  }

  const sentAt = new Date().toISOString();
  // The sea freight the VIP approves with this hand-off; the offer issues this figure.
  let approvedFreight: Record<string, unknown> | null = null;
  if (isVip) {
    const meta = (existingMeta || {}) as Record<string, unknown>;
    const quotation = await prisma.commercialQuotation.findFirst({
      where: { inquiryId: found.id, isCurrent: true },
      include: { lines: { include: { pricingSnapshot: true } } },
    });
    const inquiryLines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: found.id }, select: { id: true } });
    const offer = await prisma.financialOfferSnapshot.findFirst({
      where: { inquiryId: found.id, isCurrent: true },
      select: { shipmentTotal: true, warningsJson: true, shipmentLines: { select: { shipmentGroupId: true, shipmentCostSnapshotId: true, groupTotal: true, typeLines: { select: { containerQuantity: true } } } } },
    });
    const coverage = (await loadFreightCoverage(prisma, [{
      id: found.id,
      lineIds: inquiryLines.map((l) => l.id),
      pricedLines: (quotation?.lines ?? []).filter((l) => l.inquiryLineId).map((l) => ({ inquiryLineId: l.inquiryLineId as string, pricedCalculationId: l.pricingSnapshot?.v2CostingCalculationId ?? null })),
      offer,
    }])).get(found.id);
    const basis = vipFreightBasis(meta);
    const incoterm = typeof meta.incoterms === 'string' && meta.incoterms ? meta.incoterms : (found as { incoterms?: string | null }).incoterms;
    approvedFreight = { ...basis, total: resolveInquiryFreight({ ...basis, freightCoverage: coverage, incoterm }).freightTotal };
  }
  const { reserveVipQuotationNumberTx } = await import('./v2QuotationRepository');
  const withPath = (metadata: Record<string, unknown>) => (onPath ? onPathMetadata(metadata, found.id) : metadata);
  // One transaction: the hand-off and, for VIP, the quotation number reserved on the draft offer
  // (the number shows on the offer once Sales issues it). Re-sending keeps the reserved number.
  const reservedQuotation = await prisma.$transaction(async (tx) => {
    const current = await tx.commercialInquiry.findUnique({ where: { id: found.id } });
    const reserved = isVip
      ? await reserveVipQuotationNumberTx(tx, {
          id: found.id,
          versionNo: found.versionNo || 1,
          supersedesInquiryId: found.supersedesInquiryId,
        })
      : null;
    await tx.commercialInquiry.update({
      where: { id: found.id },
      data: {
        commercialMetadata: withPath({
          ...(((current?.commercialMetadata || existingMeta) as Record<string, unknown>) || {}),
          requestedFulfillmentType: fulfillmentType,
          submittedToSales: true,
          ...(approvedFreight ? { vipApprovedFreight: approvedFreight } : {}),
          submittedToSalesAt: sentAt,
          productionStatus: 'AWAITING_SALES_SIGN_OFF',
        }) as Prisma.InputJsonValue,
        modifiedBy: actor.name || actor.email || found.modifiedBy,
      },
    });
    return reserved;
  });
  if (reservedQuotation?.reserved) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialQuotation',
      entityId: `${reservedQuotation.quotationNumber}-V${reservedQuotation.versionNo}`,
      action: 'QUOTATION_NUMBER_RESERVED',
      newValue: {
        quotationId: reservedQuotation.quotationId,
        quotationNumber: reservedQuotation.quotationNumber,
        versionNo: reservedQuotation.versionNo,
        inquiryNumber: found.inquiryNumber,
      },
      message: `Reserved quotation number ${reservedQuotation.quotationNumber} V${reservedQuotation.versionNo} for ${found.inquiryNumber} (not issued yet)`,
    });
  }

  await stampSalesReceived(found.id);
  if (onPath) await readRequestFiles(found.id, actor);

  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: found.inquiryNumber,
    action: 'SEND_TO_SALES',
    newValue: { fulfillmentType, submittedToSalesAt: sentAt, lineCount: found.lines.length },
    message: `Customer sent inquiry ${found.inquiryNumber} to Sales (${fulfillmentType})`,
  });

  // After the commit: in-app + email. Never throws; never rolls the hand-off back.
  const notification = await notifyWorkflowTransition('CUSTOMER_TO_SALES', {
    inquiryId: found.id,
    inquiryNumber: found.inquiryNumber,
    customerName: found.customerName,
    customerMasterId: found.customerMasterId,
  });

  return { inquiry: await getInquiryById(found.id, inquiryFileViewerOf(actor)), alreadySent: false, notification };
}

async function loadMutableInquiry(inquiryId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  if (inquiry.status === 'CANCELLED' || inquiry.status === 'CLOSED') {
    const err = new Error(`${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber} is ${inquiry.status} and cannot be modified.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  if (!inquiry.isCurrent) {
    const err = new Error(`${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber} is not the current version.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  if (portalLifecycleFromInquiry(inquiry) === 'ACCEPTED') {
    const err = new Error(INQUIRY_LOCKED_LINE);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  const flowLock = quotationFlowLockedReason(inquiry, actor);
  if (flowLock) {
    const err = new Error(flowLock);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  return inquiry;
}

async function resolveMutableInquiryForEdit(
  inquiryId: string,
  actor: RequestActor,
  options: { isLineWrite: boolean; headerPatch?: UpdateInquiryInput; reason: string }
) {
  const inquiry = await loadMutableInquiry(inquiryId, actor);
  if (options.isLineWrite) assertMayChangeLines(inquiry, actor);
  if (!isInquirySentOrSubmitted(inquiry) || technicalOfficeWorksOnRequest(inquiry, actor)) {
    if (inquiry.status !== 'DRAFT' && inquiry.status !== 'UNDER_REVIEW') {
      const err = new Error(`${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber} must be in DRAFT to edit header/lines.`);
      (err as Error & { code: string }).code = 'INVALID_STATE';
      throw err;
    }
    return {
      inquiry,
      revised: false,
      priorLines: inquiry.lines,
      allowInPlaceCosmeticOnly: false,
    };
  }
  if (!options.isLineWrite && !isRevisionWorthyHeaderPatch(inquiry, (options.headerPatch || {}) as Record<string, unknown>)) {
    return {
      inquiry,
      revised: false,
      priorLines: inquiry.lines,
      allowInPlaceCosmeticOnly: true,
    };
  }
  // An edit never creates a version. A calculated or submitted version is refused instead;
  // Copy to new version (copyInquiryToNewVersion) is the only way to change it.
  const err = new Error(
    inquiryEditBlockedReason(inquiry) ||
      `${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber} is calculated or submitted. Copy it to a new version to change anything.`
  );
  (err as Error & { code: string }).code = 'INVALID_STATE';
  throw err;
}

function findTargetLineAfterRevision<T extends { id: string; lineNumber: number }>(
  inquiryLines: T[],
  priorLines: Array<{ id: string; lineNumber: number }>,
  lineId: string,
  revised: boolean
): T | undefined {
  if (!revised) return inquiryLines.find((l) => l.id === lineId);
  const prior = priorLines.find((l) => l.id === lineId);
  return prior ? inquiryLines.find((l) => l.lineNumber === prior.lineNumber) : undefined;
}

export async function updateInquiry(
  inquiryId: string,
  input: UpdateInquiryInput,
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const { inquiry, allowInPlaceCosmeticOnly } = await resolveMutableInquiryForEdit(inquiryId, actor, {
    isLineWrite: false,
    headerPatch: input,
    reason: 'Inquiry header edited after calculation/submission',
  });

  // A VIP version sent to Sales keeps what was priced: an in-place save there may change notes or the PO
  // reference, never the port, the container or other priced terms kept in the metadata.
  if (allowInPlaceCosmeticOnly && getInquiryProcessCode(inquiry) === 'VIP_FAST_TRACK') {
    // The customer's header is fixed whole; staff may still correct contact details and notes in place,
    // but not the priced terms kept in the metadata.
    const priced =
      actor.userType === 'customer'
        ? lockedHeaderFieldChanged(
            inquiry as unknown as Record<string, unknown>,
            input as unknown as Record<string, unknown>
          )
        : lockedHeaderFieldChanged(
            inquiry as unknown as Record<string, unknown>,
            { commercialMetadata: input.commercialMetadata } as unknown as Record<string, unknown>,
            STAFF_PRICED_METADATA_KEYS
          );
    const before = commercialMetadataRecord(inquiry.commercialMetadata);
    const after = input.commercialMetadata !== undefined ? commercialMetadataRecord(input.commercialMetadata) : null;
    const containerChanged =
      after != null &&
      (['preferredContainerType', 'preferredContainerCount'] as const).some(
        (key) => key in after && String(after[key] ?? '') !== String(before[key] ?? '')
      );
    if (priced || containerChanged) {
      const err = new Error(
        `V${inquiry.versionNo || 1} was approved and sent to Sales. Press Edit to make a new version for any change.`
      ) as Error & { code: string };
      err.code = 'INVALID_STATE';
      throw err;
    }
  }

  if (actor.userType === 'customer' && portalInquiryHeaderLocked(inquiry)) {
    const changed = lockedHeaderFieldChanged(
      inquiry as unknown as Record<string, unknown>,
      input as unknown as Record<string, unknown>
    );
    if (changed) {
      const err = new Error(
        'The header was fixed when this inquiry was approved and sent to Sales. Only the cable lines can change in this version.'
      ) as Error & { code: string; field?: string };
      err.code = 'INVALID_STATE';
      err.field = changed;
      throw err;
    }
  }

  let baseCommercialMetadata: Record<string, unknown> | undefined;
  if (input.commercialMetadata !== undefined) {
    const existingMeta = commercialMetadataRecord(inquiry.commercialMetadata);
    const picked = commercialMetadataRecord(input.commercialMetadata).preferredContainerType;
    if (picked !== undefined && picked !== existingMeta.preferredContainerType) await assertContainerTakesLoad(inquiry.id, picked);
    // The screen's copy of server-owned keys (lifecycle, calculation, acceptance…) may be stale: keep the stored ones.
    const incomingMeta = keepServerOwnedPortalMetadata(
      existingMeta,
      stripClientInquiryProcessOverrides(commercialMetadataRecord(input.commercialMetadata))
    );
    const currentQuote = await prisma.commercialQuotation.findFirst({
      where: { inquiryId: inquiry.id, isCurrent: true },
      select: { issuedAt: true },
    });
    assertInquiryMetalOverridePatchAllowed({
      processCode: getInquiryProcessCode(inquiry),
      existingMeta,
      incomingMeta,
      quotationIssued: currentQuote?.issuedAt != null,
    });
    baseCommercialMetadata = preserveImmutableInquiryProcess(
      existingMeta,
      applyMarketMetalSourceOnUpdate(existingMeta, incomingMeta)
    );
    if (actor.userType === 'customer') {
      // A customer save keeps what the server priced; on a fixed header it keeps the header as approved.
      const customerSentVip = allowInPlaceCosmeticOnly && getInquiryProcessCode(inquiry) === 'VIP_FAST_TRACK';
      if (customerSentVip || portalInquiryHeaderLocked(inquiry)) {
        // A fixed header keeps the stored metadata whole. On the new version the customer may still pick the
        // container; on a version sent to Sales nothing in the metadata changes in place.
        const merged: Record<string, unknown> = { ...existingMeta };
        if (!customerSentVip) {
          for (const key of CUSTOMER_V2_EDITABLE_METADATA_KEYS) {
            if (key in incomingMeta) merged[key] = incomingMeta[key];
          }
        }
        baseCommercialMetadata = merged;
      } else {
        const merged: Record<string, unknown> = { ...baseCommercialMetadata };
        for (const key of CUSTOMER_NEVER_WRITES_METADATA_KEYS) {
          if (key in existingMeta) merged[key] = existingMeta[key];
          else delete merged[key];
        }
        baseCommercialMetadata = merged;
      }
    }
  }

  // A draft keeps its lifecycle here. When the save changes what Calculate priced (currency, Incoterms,
  // terms, port, metal prices, freight), the calculation reads as stale and getInquiryById moves the
  // draft back to Draft until the customer recalculates (settleStaleInquiryCalculation).
  const nextCommercialMetadata = baseCommercialMetadata;

  // On the customer's new version made after Approve & Send to Sales, the header stays as approved.
  const customerHeaderFixed = actor.userType === 'customer' && portalInquiryHeaderLocked(inquiry);
  // Technical Office path: a Take, Return or Release may have committed while this save was in flight.
  // Lock the row, check the path lock as it is now, and keep the stored lock (the source of truth).
  const updated = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
    const fresh = await tx.commercialInquiry.findUnique({ where: { id: inquiry.id }, select: { id: true, commercialMetadata: true } });
    // With no metadata in the save, write back what is stored now, not the copy read at the start.
    const storedMetadata = fresh ? fresh.commercialMetadata : inquiry.commercialMetadata;
    if (fresh) {
      const flowReason = quotationFlowLockedReason(fresh, actor);
      if (flowReason) {
        const err = new Error(flowReason) as Error & { code: string };
        err.code = 'INVALID_STATE';
        throw err;
      }
      if (nextCommercialMetadata) {
        const freshMeta = commercialMetadataRecord(fresh.commercialMetadata);
        for (const key of [FLOW_LOCK_META_KEY, QUOTATION_FREIGHT_META_KEY]) {
          if (key in freshMeta) nextCommercialMetadata[key] = freshMeta[key];
          else delete nextCommercialMetadata[key];
        }
      }
    }
    return tx.commercialInquiry.update({
    where: { id: inquiry.id },
    data: allowInPlaceCosmeticOnly
      ? {
          contactPerson:
            actor.userType === 'customer' ? inquiry.contactPerson : input.contactPerson ?? inquiry.contactPerson,
          customerReference: input.customerReference ?? inquiry.customerReference,
          notes: input.notes ?? inquiry.notes,
          salesAgent: actor.userType === 'customer' ? inquiry.salesAgent : input.salesAgent ?? inquiry.salesAgent,
          quotationOwner:
            actor.userType === 'customer' ? inquiry.quotationOwner : input.quotationOwner ?? inquiry.quotationOwner,
          commercialMetadata:
            nextCommercialMetadata !== undefined
              ? (nextCommercialMetadata as Prisma.InputJsonValue)
              : storedMetadata === null
                ? Prisma.JsonNull
                : storedMetadata,
          modifiedBy: actor.name || actor.email || inquiry.modifiedBy,
        }
      : {
          ...(input.customerName !== undefined && actor.userType !== 'customer'
            ? { customerName: input.customerName }
            : {}),
          contactPerson: input.contactPerson ?? inquiry.contactPerson,
          customerReference: input.customerReference ?? inquiry.customerReference,
          inquiryDate:
            input.inquiryDate && !customerHeaderFixed ? new Date(input.inquiryDate) : inquiry.inquiryDate,
          requestedDeliveryDate: input.requestedDeliveryDate
            ? new Date(input.requestedDeliveryDate)
            : inquiry.requestedDeliveryDate,
          currency: input.currency ? input.currency.toUpperCase() : inquiry.currency,
          incoterms: input.incoterms ?? inquiry.incoterms,
          paymentTerms: input.paymentTerms ?? inquiry.paymentTerms,
          deliveryTerms: input.deliveryTerms ?? inquiry.deliveryTerms,
          projectName: input.projectName ?? inquiry.projectName,
          notes: input.notes ?? inquiry.notes,
          salesAgent: customerHeaderFixed ? inquiry.salesAgent : input.salesAgent ?? inquiry.salesAgent,
          quotationOwner: customerHeaderFixed ? inquiry.quotationOwner : input.quotationOwner ?? inquiry.quotationOwner,
          commercialMetadata:
            nextCommercialMetadata !== undefined
              ? (nextCommercialMetadata as Prisma.InputJsonValue)
              : storedMetadata === null
                ? Prisma.JsonNull
                : storedMetadata,
          modifiedBy: actor.name || actor.email || inquiry.modifiedBy,
        },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: { where: { isCurrent: true } } },
    });
  });

  if (input.incoterms !== undefined) {
    const nextCode = String(input.incoterms || '').trim() || null;
    await prisma.containerShipmentGroup.updateMany({
      where: { inquiryId: inquiry.id, status: 'ACTIVE' },
      data: { incotermCode: nextCode },
    });
  }

  // Handle Contract / Order Submission Notifications
  if (nextCommercialMetadata) {
    const meta = nextCommercialMetadata as Record<string, any>;
    const prevMeta = commercialMetadataRecord(inquiry.commercialMetadata);
    const quoteNo = realQuotationNumber(updated.quotations?.[0]) || inquiry.inquiryNumber;
    // What the customer reads: the offer's number once it is issued, the inquiry's before.
    const customerNo = issuedOfferNumber(updated.quotations?.[0]) || inquiry.inquiryNumber;

    // 1. Customer submitted contract to Sales
    if (meta.submittedToSales === true && (!prevMeta.submittedToSales || meta.submittedToSalesAt !== prevMeta.submittedToSalesAt)) {
      const fType =
        meta.requestedFulfillmentType === 'SALES_AGREEMENT'
          ? 'Sales Agreement'
          : 'Direct Sales Order';

      try {
        const { createUserNotification } = await import('./userNotificationService');
        await createUserNotification({
          roleCode: 'SALES_MANAGER',
          title: `New VIP Order Submitted: ${inquiry.inquiryNumber}`,
          message: `Customer ${inquiry.customerName || 'VIP Customer'} submitted contract [${fType}] for quotation ${quoteNo}. Awaiting Sales review and release to production floor.`,
          eventCode: 'COMMERCIAL_ORDER_SUBMITTED_TO_SALES',
          entityType: 'COMMERCIAL_INQUIRY',
          entityId: inquiry.id,
        });

        if (inquiry.customerMasterId) {
          const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
          await notifyStandardWorkflowEvent({
            eventCode: 'COMMERCIAL_ORDER_SUBMITTED_TO_SALES',
            title: `Order Transmitted to Sales: ${customerNo}`,
            message: `Your contract request (${fType}) has been transmitted to Sales. You will receive an instant notification as soon as it is released to the Production Floor.`,
            inquiryId: inquiry.id,
            inquiryNumber: inquiry.inquiryNumber,
            customerMasterId: inquiry.customerMasterId,
            notifyCustomer: true,
          });
        }
      } catch (notifErr) {
        console.warn('Failed to dispatch submitted-to-sales notification:', notifErr);
      }
    }

    // 2. Sales approved contract and released to production
    if (
      meta.commercialApprovalStatus === 'APPROVED' &&
      prevMeta.commercialApprovalStatus !== 'APPROVED'
    ) {
      try {
        if (inquiry.customerMasterId) {
          const { notifyStandardWorkflowEvent } = await import('./standardWorkflowNotifications');
          await notifyStandardWorkflowEvent({
            eventCode: 'COMMERCIAL_ORDER_APPROVED',
            title: 'Contract Approved & Released to Production Floor',
            message: `Sales approved quotation ${customerNo}! Your order has officially been released to the Production Floor for cable manufacturing.`,
            inquiryId: inquiry.id,
            inquiryNumber: inquiry.inquiryNumber,
            customerMasterId: inquiry.customerMasterId,
            notifyCustomer: true,
          });
        }
      } catch (notifErr) {
        console.warn('Failed to dispatch approved-by-sales notification:', notifErr);
      }
    }
  }

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'UPDATE',
    newValue: { inquiryNumber: inquiry.inquiryNumber, status: updated.status },
    message: `Updated commercial inquiry ${inquiry.inquiryNumber}`,
  });

  return updated;
}

type CancelInquiryRow = NonNullable<Awaited<ReturnType<ReturnType<typeof requirePrisma>['commercialInquiry']['findFirst']>>>;

function cancelCodedError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

/** A CONFIRMED (not cancelled) sales order is linked to the inquiry or to one of its quotations. */
async function hasConfirmedSalesOrder(inquiryId: string, quotationIds: string[]): Promise<boolean> {
  const prisma = requirePrisma();
  const found = await prisma.epcSalesOrder.findFirst({
    where: {
      status: 'CONFIRMED',
      OR: [{ inquiryId }, ...(quotationIds.length > 0 ? [{ quotationId: { in: quotationIds } }] : [])],
    },
    select: { id: true },
  });
  return Boolean(found);
}

/**
 * Cancels the inquiry and its sales orders (the cancel logic used both by a direct cancel and by Sales confirming a
 * customer's cancel request). `reason` is kept on commercialMetadata.cancelNote. When the inquiry had reached Sales and
 * the customer asked for it, the Sales request closes as "Cancelled by the customer" with that reason and stays visible.
 */
export async function applyInquiryCancellation(
  inquiry: CancelInquiryRow,
  actor: RequestActor,
  options: { reason: string | null; byCustomer: boolean; cancelRequest?: Record<string, unknown> | null }
) {
  const prisma = requirePrisma();
  const quotations = await prisma.commercialQuotation.findMany({
    where: { inquiryId: inquiry.id },
    select: { id: true },
  });
  const quotationIds = quotations.map((row) => row.id);
  const closesSalesRequest = options.byCustomer && Boolean(inquiry.salesReceivedAt);
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    const meta =
      inquiry.commercialMetadata && typeof inquiry.commercialMetadata === 'object' && !Array.isArray(inquiry.commercialMetadata)
        ? (inquiry.commercialMetadata as Record<string, unknown>)
        : {};
    const nextMeta: Record<string, unknown> = { ...meta };
    if (options.reason) nextMeta.cancelNote = options.reason;
    if (options.cancelRequest !== undefined) nextMeta.cancelRequest = options.cancelRequest;
    const next = await tx.commercialInquiry.update({
      where: { id: inquiry.id },
      data: {
        status: 'CANCELLED',
        modifiedBy: actor.name || actor.email || inquiry.modifiedBy,
        commercialMetadata: nextMeta as Prisma.InputJsonValue,
        ...(closesSalesRequest
          ? {
              salesOutcome: 'CANCELLED_BY_CUSTOMER',
              salesOutcomeReason: options.reason,
              salesClosedAt: now,
            }
          : {}),
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: { where: { isCurrent: true } } },
    });
    await tx.epcSalesOrder.updateMany({
      where: {
        status: { not: 'CANCELLED' },
        OR: [
          { inquiryId: inquiry.id },
          ...(quotationIds.length > 0 ? [{ quotationId: { in: quotationIds } }] : []),
        ],
      },
      data: { status: 'CANCELLED' },
    });
    return next;
  });

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'CANCEL',
    oldValue: { status: inquiry.status },
    newValue: { status: 'CANCELLED', reason: options.reason },
    message: `Cancelled commercial inquiry ${inquiry.inquiryNumber}${options.reason ? `. Reason: ${options.reason}` : ''}`,
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'CANCEL',
    oldValue: { status: inquiry.status },
    newValue: { status: 'CANCELLED', cancelNote: options.reason, salesRequestClosed: closesSalesRequest },
    message: `Cancelled ${inquiry.inquiryNumber}${options.reason ? `. Reason: ${options.reason}` : ''}`,
  }).catch((err) => console.warn('[cancel] audit failed', inquiry.inquiryNumber, err));

  try {
    const { markInquiryCanceledMetadata } = await import('./inquiryPortalLifecycleRepository');
    await markInquiryCanceledMetadata(inquiry.id, actor);
  } catch {
    // The status write already succeeded. The display label still maps CANCELLED to Canceled.
  }

  return updated;
}

/**
 * Cancel an inquiry. Customers must give a reason (at least CANCEL_REASON_MIN_LENGTH characters).
 * Before a sales order exists the inquiry is cancelled at once. Once one exists a customer can only ask: the request
 * waits for Sales on commercialMetadata.cancelRequest (status PENDING) and the inquiry is not cancelled yet.
 */
export async function cancelInquiry(inquiryId: string, actor: RequestActor, input: { reason?: unknown } = {}) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  if (inquiry.status === 'CANCELLED') {
    return prisma.commercialInquiry.findFirst({
      where: { id: inquiry.id },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: { where: { isCurrent: true } } },
    });
  }

  const byCustomer = actor.userType === 'customer';
  // Owner decision (16 Dec): an older version is read-only history for everyone; the newest version is cancelled.
  if (inquiry.isCurrent === false) {
    throw cancelCodedError('Only the current version can be cancelled. Open the latest version to cancel it.', 'INVALID_STATE');
  }
  const reason = normalizeCancelReason(input.reason) || null;
  if (byCustomer) {
    const problem = cancelReasonProblem(input.reason);
    if (problem) throw cancelCodedError(problem, 'VALIDATION_FAILED');
  }
  if (isCancelRequestPending(inquiry.commercialMetadata)) {
    throw cancelCodedError('A cancel request is already waiting for Sales.', 'INVALID_STATE');
  }

  const quotationIds = (
    await prisma.commercialQuotation.findMany({ where: { inquiryId: inquiry.id }, select: { id: true } })
  ).map((row) => row.id);
  const orderExists = salesOrderExistsForCancel(inquiry.commercialMetadata, await hasConfirmedSalesOrder(inquiry.id, quotationIds));

  if (byCustomer && orderExists) {
    const requestedAt = new Date().toISOString();
    const cancelRequest = {
      requestedAt,
      requestedBy: actor.name || actor.email || 'customer',
      requestedById: actor.id ?? null,
      reason: reason as string,
      status: 'PENDING',
      decidedAt: null,
      decidedBy: null,
      replyReason: null,
    };
    const updated = await prisma.$transaction(async (tx) => {
      const locked = await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id } });
      if (locked.status === 'CANCELLED') throw cancelCodedError('This inquiry is already cancelled.', 'INVALID_STATE');
      if (isCancelRequestPending(locked.commercialMetadata)) {
        throw cancelCodedError('A cancel request is already waiting for Sales.', 'INVALID_STATE');
      }
      const meta =
        locked.commercialMetadata && typeof locked.commercialMetadata === 'object' && !Array.isArray(locked.commercialMetadata)
          ? (locked.commercialMetadata as Record<string, unknown>)
          : {};
      return tx.commercialInquiry.update({
        where: { id: inquiry.id },
        data: { commercialMetadata: { ...meta, cancelRequest } as Prisma.InputJsonValue },
        include: { lines: { orderBy: { lineNumber: 'asc' } }, quotations: { where: { isCurrent: true } } },
      });
    });
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialInquiry',
      entityId: inquiry.inquiryNumber,
      action: 'CANCEL_REQUESTED',
      newValue: { cancelRequest },
      message: `Customer asked to cancel ${inquiry.inquiryNumber} after its sales order was created. Reason: ${reason}`,
    }).catch((err) => console.warn('[cancel-request] audit failed', inquiry.inquiryNumber, err));
    await notifyWorkflowTransition('CUSTOMER_CANCEL_REQUESTED', {
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      customerName: inquiry.customerName,
      customerMasterId: inquiry.customerMasterId,
      reason,
    }).catch((err) => console.warn('[cancel-request] Sales notification failed', inquiry.inquiryNumber, err));
    return updated;
  }

  const updated = await applyInquiryCancellation(inquiry, actor, { reason, byCustomer });
  if (byCustomer && inquiry.salesReceivedAt) {
    await notifyWorkflowTransition('CUSTOMER_CANCELLED_INQUIRY', {
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      customerName: inquiry.customerName,
      customerMasterId: inquiry.customerMasterId,
      reason,
    }).catch((err) => console.warn('[cancel] Sales notification failed', inquiry.inquiryNumber, err));
  }
  return updated;
}

/**
 * Staff "Copy to new version" (POST /api/inquiries/:id/new-version). It runs through the same
 * copyInquiryToNewVersion path as the customer revision, so there is one way a version is created.
 * A new version gets a new inquiry number, as before, except on the Technical Office path, where every
 * version keeps the quotation's first number with -Vn.
 */
export async function createInquiryRevision(inquiryId: string, actor: RequestActor, reason?: string) {
  return copyInquiryToNewVersion(inquiryId, actor, { mode: 'STAFF', reason, numbering: 'ALLOCATE' });
}

export async function listInquiryVersions(inquiryId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  // The customer reference is free text shared by unrelated inquiries, so it never names an inquiry.
  const groupKey = inquiry.inquiryGroupKey || inquiry.inquiryNumber;
  const rows = await prisma.commercialInquiry.findMany({
    // Versions of one inquiry always belong to its customer; a row of another customer that
    // happens to share an old key is never part of this inquiry.
    where: { inquiryGroupKey: groupKey, customerId: inquiry.customerId },
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      // Tells the customer's view whether the offer went out; without it the prices would not be hidden.
      quotations: { select: { id: true, quotationNumber: true, status: true, isCurrent: true, issuedAt: true } },
    },
    // Newest first: every version list reads this order.
    orderBy: [{ versionNo: 'desc' }, { createdAt: 'desc' }],
  });
  return rows.filter((row) => {
    if (row.id === inquiry.id) return true;
    try {
      assertCanAccessInquiryOwnership(actor, row.customerId, row.customerMasterId);
      return true;
    } catch {
      return false;
    }
  });
}

export async function updateInquiryLine(
  inquiryId: string,
  lineId: string,
  input: UpdateInquiryLineInput,
  actor: RequestActor
) {
  const prisma = requirePrisma();
  await assertCableOpenToCustomer(actor, input.materialNumber);
  const { inquiry, revised, priorLines } = await resolveMutableInquiryForEdit(inquiryId, actor, {
    isLineWrite: true,
    reason: 'Inquiry line updated after calculation/submission',
  });
  const target = findTargetLineAfterRevision(inquiry.lines, priorLines, lineId, revised);
  const lineNotFound = () => {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    return err;
  };
  if (!target) throw lineNotFound();

  // The quotation row is locked (the same lock Release, the new-cable build and its approval take) and the line
  // read again under it: the material number and the new-cable record written back come from the line as it is
  // now, so an edit that raced an approval or a build does not put back what was read before.
  const { line, updated, removedTds } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiry.id} FOR UPDATE`;
    const line = await tx.commercialInquiryLine.findFirst({ where: { id: target.id, inquiryId: inquiry.id } });
    if (!line) throw lineNotFound();

    const existingSchedule = parseInquiryDrumSchedule(line.drumSchedule);
    // UX-1b: never clear a MANUAL customer drum plan via length/header PATCH.
    const clearingSchedule = input.drumSchedule !== undefined && input.drumSchedule == null;
    const preserveManualSchedule =
      clearingSchedule && inquiryDrumSchedulePlanSource(existingSchedule) === 'MANUAL';
    if (
      !canEditInquiryDrumScheduleInPlace(existingSchedule) &&
      input.drumSchedule !== undefined &&
      !preserveManualSchedule
    ) {
      const nextSchedule = parseInquiryDrumSchedule(input.drumSchedule);
      const scheduleChanged =
        !inquiryDrumScheduleRowsEquivalent(existingSchedule?.rows, nextSchedule?.rows) ||
        nextSchedule?.lifecycleStatus !== 'CONFIRMED';
      if (scheduleChanged) assertInquiryVersionWritable(inquiry, actor);
      if (scheduleChanged && !portalInquiryEditable(inquiry) && !technicalOfficeWorksOnRequest(inquiry, actor)) {
        const err = new Error(
          'Confirmed drum plan cannot be edited in place. Create a new version to supersede it.'
        );
        (err as Error & { code: string }).code = 'INVALID_STATE';
        throw err;
      }
    }

    const costingFieldsChanged =
      input.materialNumber !== undefined ||
      input.requestedQuantity !== undefined ||
      input.requestedLengthMeters !== undefined ||
      input.cuttingLengthMeters !== undefined ||
      input.drumType !== undefined ||
      input.cableTolerancePercent !== undefined ||
      input.drumSchedule !== undefined;
    const nextMaterialNumber = nextInquiryLineMaterialNumber(input.materialNumber, line.materialNumber);
    const cableIdentityChanged = inquiryLineCableIdentityChanged(line.materialNumber, nextMaterialNumber);
    const scheduleMetrics =
      input.drumSchedule !== undefined ? metricsFromDrumSchedule(parseInquiryDrumSchedule(input.drumSchedule)) : null;
    const requestedQuantity = scheduleMetrics?.requestedQuantity ?? input.requestedQuantity ?? line.requestedQuantity;
    const cuttingLengthMeters = scheduleMetrics?.cuttingLengthMeters ?? input.cuttingLengthMeters ?? line.cuttingLengthMeters;
    const requestedLengthMeters = resolveRequestedLengthMeters(
      {
        requestedQuantity,
        requestedLengthMeters: input.requestedLengthMeters ?? line.requestedLengthMeters,
        cuttingLengthMeters,
        drumSchedule: input.drumSchedule !== undefined ? input.drumSchedule : line.drumSchedule,
      },
      line.requestedLengthMeters
    );

    const updated = await tx.commercialInquiryLine.update({
      where: { id: line.id },
      data: {
        materialNumber: nextMaterialNumber,
        customerCode: cableIdentityChanged && input.customerCode === undefined ? null : input.customerCode ?? line.customerCode,
        itemCode: cableIdentityChanged && input.itemCode === undefined ? null : input.itemCode ?? line.itemCode,
        cableDescription: input.cableDescription ?? line.cableDescription,
        requestedQuantity,
        quantityUom: input.quantityUom ?? line.quantityUom,
        requestedLengthMeters,
        cuttingLengthMeters,
        drumType:
          scheduleMetrics?.drumType ??
          (cableIdentityChanged && input.drumType === undefined ? null : input.drumType ?? line.drumType),
        cableTolerancePercent:
          input.cableTolerancePercent !== undefined
            ? input.cableTolerancePercent
            : line.cableTolerancePercent,
        drumSchedule:
          preserveManualSchedule
            ? line.drumSchedule === null
              ? Prisma.JsonNull
              : line.drumSchedule
            : input.drumSchedule !== undefined
              ? input.drumSchedule
                ? (input.drumSchedule as unknown as Prisma.InputJsonValue)
                : Prisma.JsonNull
              : cableIdentityChanged
                ? Prisma.JsonNull
                : line.drumSchedule === null
                  ? Prisma.JsonNull
                  : line.drumSchedule,
        configurationPayload:
          input.configurationPayload !== undefined
            ? // The new-cable record (toNewCable) is the server's: a sent payload neither sets nor erases it, and it
              // goes only when the line's cable changes.
              jsonOrNull(withServerLineNewCable(input.configurationPayload, line.configurationPayload, !cableIdentityChanged))
            : cableIdentityChanged
              ? Prisma.JsonNull
              : line.configurationPayload === null
                ? Prisma.JsonNull
                : line.configurationPayload,
        notes: input.notes ?? line.notes,
        lineNumber: input.lineNumber ?? line.lineNumber,
        ...(cableIdentityChanged
          ? {
              cableAuthorityStatus: 'CONFIGURATION_REQUIRED',
              v2CurrentSnapshotId: null,
              v2CurrentCuttingPlanId: null,
              v2CurrentDrumPlanId: null,
            }
          : {}),
        ...(costingFieldsChanged && inquiry.status === 'DRAFT' ? outOfDateCosting(line) : {}),
      },
    });

    const removedTds = cableIdentityChanged ? await removeTdsOfPreviousCable(tx, line.id) : [];
    await tx.commercialInquiry.update({
      where: { id: inquiry.id },
      data: { modifiedBy: actor.name || actor.email || inquiry.modifiedBy },
    });
    return { line, updated, removedTds };
  });

  // The line left its new cable (it now uses another cable): a cable built on this quotation that no line names
  // any more is taken out again while it still waits for approval.
  const leftNewCable = readLineNewCable(line.configurationPayload);
  if (leftNewCable && !readLineNewCable(updated.configurationPayload)) {
    await removeOrphanQuotationCableQuietly(prisma, inquiry.id, leftNewCable.materialNumber);
  }

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiryLine',
    entityId: updated.id,
    action: 'UPDATE',
    message: `Updated line #${updated.lineNumber} on inquiry ${inquiry.inquiryNumber}`,
  });
  await recordRemovedTds(updated.id, removedTds, actor);

  return updated;
}

export async function confirmInquiryDrumSchedule(
  inquiryId: string,
  lineId: string,
  input: {
    rows?: Array<{
      drumCode: string;
      noOfDrums?: number;
      numberOfDrums?: number;
      cuttingLengthM: number;
      drumTolerancePercent?: number;
      drumTolerancePositivePercent?: number;
      drumToleranceNegativePercent?: number;
    }>;
    cableTolerancePercent?: number;
    /** AUTO = VIP/engine; MANUAL = Cutting & Drums panel. Defaults to MANUAL. */
    planSource?: InquiryDrumPlanSource;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const inquiry = await loadMutableInquiry(inquiryId, actor);
  assertMayChangeLines(inquiry, actor);
  const line = inquiry.lines.find((l) => l.id === lineId);
  if (!line) {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  const stored = parseInquiryDrumSchedule(line.drumSchedule);
  // Phase 6: when the line has a tolerance set, it is every drum line's +/− tolerance, whichever path
  // (the modal, Auto-optimize or VIP Calculate) sends the rows.
  const lineTolerance = resolveLineTolerance({
    cableTolerancePercent: line.cableTolerancePercent == null ? null : Number(line.cableTolerancePercent),
    configurationPayload: (line.configurationPayload as Record<string, unknown> | null) ?? null,
  });
  const lineToleranceLocked = lineToleranceLocksDrumTolerance(lineTolerance);
  const rawIncomingRows = Array.isArray(input.rows)
    ? input.rows.map((row) => ({
        drumCode: String(row.drumCode || '').trim(),
        noOfDrums: Math.floor(Number(row.numberOfDrums ?? row.noOfDrums)),
        cuttingLengthM: Number(row.cuttingLengthM),
        drumTolerancePercent: Number(row.drumTolerancePercent ?? 0) || 0,
        ...(row.drumTolerancePositivePercent != null || row.drumToleranceNegativePercent != null
          ? {
              drumTolerancePositivePercent: Number(
                row.drumTolerancePositivePercent ?? row.drumTolerancePercent ?? 0
              ),
              drumToleranceNegativePercent: Number(
                row.drumToleranceNegativePercent ?? row.drumTolerancePercent ?? 0
              ),
            }
          : {}),
      }))
    : stored?.rows || [];
  const incomingRows = lineToleranceLocked
    ? rawIncomingRows.map((row) => {
        const plus = lineTolerance.plusPercent ?? 0;
        const minus = lineTolerance.minusPercent ?? plus;
        return { ...row, drumTolerancePercent: plus, drumTolerancePositivePercent: plus, drumToleranceNegativePercent: minus };
      })
    : rawIncomingRows;
  const cableTolerancePercent =
    input.cableTolerancePercent != null && Number.isFinite(Number(input.cableTolerancePercent))
      ? Number(input.cableTolerancePercent)
      : stored?.cableTolerancePercent ?? Number(line.cableTolerancePercent ?? 1);

  const draftSchedule = {
    cableTolerancePercent,
    rows: incomingRows,
    lifecycleStatus: stored?.lifecycleStatus === 'CONFIRMED' ? ('CONFIRMED' as const) : ('DRAFT' as const),
    versionNo: stored?.versionNo,
    confirmedAt: stored?.confirmedAt,
  };

  const rowsUnchanged = inquiryDrumScheduleRowsEquivalent(stored?.rows, incomingRows);
  if (stored?.lifecycleStatus === 'CONFIRMED' && rowsUnchanged) {
    return { line, schedule: stored, inquiry };
  }
  assertInquiryVersionWritable(inquiry, actor);
  if (!portalInquiryEditable(inquiry) && !technicalOfficeWorksOnRequest(inquiry, actor)) {
    const err = new Error('Confirmed drum plan cannot be edited in place. Create a new version to supersede it.');
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }

  const masters = await prisma.drumMaster.findMany({
    where: { drumCode: { in: incomingRows.map((row) => row.drumCode).filter(Boolean) } },
    select: { drumCode: true },
  });
  const evaluation = evaluateVersionADrumScheduleConfirm({
    inquiryId: inquiry.id,
    lineId: line.id,
    customerScopeValid: true,
    schedule: { ...draftSchedule, lifecycleStatus: 'DRAFT' },
    drumMasterCodes: masters.map((row) => row.drumCode),
  });
  if (!evaluation.canConfirm) {
    const err = new Error(evaluation.issues[0]?.message || 'Drum schedule is not ready to confirm.');
    (err as Error & { code: string; details: unknown }).code = 'VALIDATION_FAILED';
    (err as Error & { code: string; details: unknown }).details = evaluation.issues;
    throw err;
  }

  const planSource: InquiryDrumPlanSource = input.planSource === 'AUTO' ? 'AUTO' : 'MANUAL';
  const confirmed = buildConfirmedVersionADrumSchedule({
    rows: incomingRows,
    cableTolerancePercent,
    versionNo:
      stored?.lifecycleStatus === 'CONFIRMED' ? stored.versionNo || 1 : (stored?.versionNo || 0) + 1,
    confirmedAt: new Date().toISOString(),
    source: planSource,
  });
  const metrics = metricsFromDrumSchedule(confirmed);

  const updated = await prisma.commercialInquiryLine.update({
    where: { id: line.id },
    data: {
      drumSchedule: confirmed as unknown as Prisma.InputJsonValue,
      // Persist schedule cable tolerance on the line for this plan; Cable Master is never written.
      // Phase 6: the line tolerance belongs to the Cables & Requirements table. Confirming a drum
      // plan never writes it (the plan keeps its own value in the schedule JSON), so a line with a
      // tolerance keeps it and a line without one stays without one.
      ...(metrics.requestedQuantity != null ? { requestedQuantity: metrics.requestedQuantity } : {}),
      ...(metrics.requestedLengthMeters != null ? { requestedLengthMeters: metrics.requestedLengthMeters } : {}),
      ...(metrics.cuttingLengthMeters != null ? { cuttingLengthMeters: metrics.cuttingLengthMeters } : {}),
      ...(metrics.drumType ? { drumType: metrics.drumType } : {}),
      ...(inquiry.status === 'DRAFT' ? outOfDateCosting(line) : {}),
    },
  });
  await prisma.commercialInquiry.update({
    where: { id: inquiry.id },
    data: { modifiedBy: actor.name || actor.email || inquiry.modifiedBy },
  });
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiryLine',
    entityId: updated.id,
    action: 'CONFIRM_DRUM_SCHEDULE',
    newValue: {
      inquiryNumber: inquiry.inquiryNumber,
      lineNumber: updated.lineNumber,
      lifecycleStatus: 'CONFIRMED',
      versionNo: confirmed.versionNo,
      physicalDrumCount: evaluation.physicalDrums.length,
    },
    message: `Confirmed Version A drum schedule on ${inquiry.inquiryNumber} line ${updated.lineNumber}`,
  });

  return { line: updated, schedule: confirmed, inquiry };
}

/**
 * The drums the engine proposes for one cable: the same rule for the Technical Office's Suggest (a dry run)
 * and for Auto-optimize / Recalculate (which then confirms it). The tolerance typed for this call wins;
 * otherwise the line's confirmed schedule, then the line, then 1 %.
 */
export function buildAutoDrumProposal(input: {
  drums: Awaited<ReturnType<typeof listDrums>>;
  /** R13-7A: when the cable's packing rules name the reels allowed, only those drums are proposed. Null/absent = every drum. */
  allowedDrumCodes?: readonly string[] | null;
  diameterMm: number;
  weightKgKm: number;
  totalLengthM: number;
  toleranceOverride: unknown;
  storedTolerancePercent: number | null | undefined;
  lineTolerancePercent: unknown;
  /** The longest piece production makes of this cable; left out for VIP. */
  maxPieceM?: number | null;
}) {
  const raw = input.toleranceOverride;
  const override = raw != null && raw !== '' && Number.isFinite(Number(raw)) && Number(raw) >= 0 ? Number(raw) : null;
  const lineTolerance = input.lineTolerancePercent != null && input.lineTolerancePercent !== '' && Number.isFinite(Number(input.lineTolerancePercent)) ? Number(input.lineTolerancePercent) : null;
  const cableTolerancePercent = override ?? input.storedTolerancePercent ?? lineTolerance ?? 1;
  const allowed = input.allowedDrumCodes && input.allowedDrumCodes.length ? new Set(input.allowedDrumCodes) : null;
  const plan = optimizeDrumPlan({
    drums: allowed ? input.drums.filter((d) => allowed.has(d.drumCode)) : input.drums,
    cable: { cableDiameterMm: input.diameterMm, approxWeightKgKm: input.weightKgKm },
    totalOrderLengthM: input.totalLengthM,
    cableTolerancePercent,
    assumeDefaultClearanceMm: DEFAULT_ASSUMED_CLEARANCE_MM,
    maxPieceM: input.maxPieceM,
  });
  return { cableTolerancePercent, built: autoDrumScheduleFromPlan(plan, input.totalLengthM) };
}

/**
 * One-click "Auto-optimize drums": runs the drum optimization engine for the typed total length
 * (cable diameter / weight from Cable Master, drums from Drum Master), then persists and CONFIRMS
 * the resulting schedule through the same Version A confirm path used by the manual panel.
 * Nothing is stored unless the engine returns a valid plan that allocates every requested metre.
 */
export async function autoOptimizeInquiryLineDrumSchedule(
  inquiryId: string,
  lineId: string,
  input: {
    totalLengthM?: unknown;
    /** When set, used for this optimize call only (does not change Cable Master). */
    cableTolerancePercent?: unknown;
    planSource?: InquiryDrumPlanSource;
  },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const inquiry = await loadMutableInquiry(inquiryId, actor);
  assertMayChangeLines(inquiry, actor);
  const line = inquiry.lines.find((l) => l.id === lineId);
  const fail = (code: 'NOT_FOUND' | 'VALIDATION_FAILED' | 'INVALID_STATE', message: string): never => {
    const err = new Error(message) as Error & { code: string };
    err.code = code;
    throw err;
  };
  if (!line) return fail('NOT_FOUND', `Inquiry line ${lineId} not found.`);

  const totalLengthM = parseAutoOptimizeTotalLength(input.totalLengthM);
  if (totalLengthM == null) return fail('VALIDATION_FAILED', 'Enter a total length greater than zero before optimizing drums.');
  if (!line.materialNumber) return fail('VALIDATION_FAILED', 'Select a cable on this line before optimizing drums.');

  const stored = parseInquiryDrumSchedule(line.drumSchedule);
  // This endpoint is the AUTO path; only an explicit MANUAL tag would change that.
  const planSource: InquiryDrumPlanSource = input.planSource === 'MANUAL' ? 'MANUAL' : 'AUTO';
  if (inquiryDrumSchedulePlanSource(stored) === 'MANUAL' && planSource === 'AUTO') {
    return fail('INVALID_STATE', 'A manual drum plan is already confirmed for this line and will not be replaced.');
  }

  const cableMaster = await prisma.cableMaster.findUnique({
    where: { materialNumber: line.materialNumber },
    select: { diameter: true, weight: true, voltage: true },
  });
  const diameter = Number(cableMaster?.diameter);
  const weight = Number(cableMaster?.weight);
  if (!(diameter > 0) || !(weight > 0)) {
    return fail(
      'VALIDATION_FAILED',
      'This cable has no outer diameter or weight in Cable Master, so drums cannot be sized yet.'
    );
  }

  const { cableTolerancePercent, built } = buildAutoDrumProposal({
    drums: await listDrums(),
    allowedDrumCodes: await allowedDrumCodesForLine(prisma, line.id),
    diameterMm: diameter,
    weightKgKm: weight,
    totalLengthM,
    toleranceOverride: input.cableTolerancePercent,
    storedTolerancePercent: stored?.cableTolerancePercent,
    lineTolerancePercent: line.cableTolerancePercent,
    // Costing refuses a longer piece of an ordinary quotation. VIP chooses its drums as before.
    maxPieceM: canCalculateInquiry(inquiry) ? null : productionLengthLimitM({ voltage: cableMaster?.voltage, diameterMm: diameter, weightKgPerKm: weight }),
  });
  if (built.ok === false) return fail('VALIDATION_FAILED', built.reason);

  const confirmed = await confirmInquiryDrumSchedule(
    inquiryId,
    lineId,
    { rows: built.rows, cableTolerancePercent, planSource },
    actor
  );
  return { ...confirmed, summary: built.summary, warnings: built.warnings };
}

function inquiryLineDeleteBlocked(lineNumber: number, detail: string): Error & { code: string } {
  const err = new Error(detail) as Error & { code: string };
  err.code = 'INVALID_STATE';
  return err;
}

export async function deleteInquiryLine(inquiryId: string, lineId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const { inquiry, revised, priorLines } = await resolveMutableInquiryForEdit(inquiryId, actor, {
    isLineWrite: true,
    reason: 'Inquiry line deleted after calculation/submission',
  });
  const line = findTargetLineAfterRevision(inquiry.lines, priorLines, lineId, revised);
  if (!line) {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  const issuedQuoteLine = await prisma.commercialQuotationLine.findFirst({
    where: {
      inquiryLineId: line.id,
      quotation: { status: { in: ['SUBMITTED', 'ACCEPTED', 'REJECTED'] } },
    },
    include: { quotation: { select: { quotationNumber: true, status: true } } },
  });
  if (issuedQuoteLine) {
    throw inquiryLineDeleteBlocked(
      line.lineNumber,
      `Line #${line.lineNumber} cannot be deleted because it is on quotation ${issuedQuoteLine.quotation.quotationNumber} (${issuedQuoteLine.quotation.status}).`
    );
  }

  const offerPins = await prisma.financialOfferProductLine.findMany({
    where: { inquiryLineId: line.id },
    select: { snapshotId: true, snapshot: { select: { isCurrent: true, versionNo: true } } },
  });
  const historicalOffer = offerPins.find((pin) => !pin.snapshot.isCurrent);
  if (historicalOffer) {
    throw inquiryLineDeleteBlocked(
      line.lineNumber,
      `Line #${line.lineNumber} cannot be deleted because it is recorded on financial offer snapshot v${historicalOffer.snapshot.versionNo}. Create a new inquiry version instead.`
    );
  }

  const remaining = inquiry.lines.filter((l) => l.id !== line.id).sort((a, b) => a.lineNumber - b.lineNumber);
  const currentOfferSnapshotIds = [...new Set(offerPins.map((pin) => pin.snapshotId))];

  try {
    await prisma.$transaction(async (tx) => {
      // Clear the Restrict FK first. Current draft offer snapshots are then removed so totals are not left stale.
      await tx.financialOfferProductLine.deleteMany({ where: { inquiryLineId: line.id } });
      if (currentOfferSnapshotIds.length > 0) {
        const shipmentLines = await tx.financialOfferShipmentLine.findMany({
          where: { snapshotId: { in: currentOfferSnapshotIds } },
          select: { id: true },
        });
        if (shipmentLines.length > 0) {
          await tx.financialOfferShipmentTypeLine.deleteMany({
            where: { offerShipmentLineId: { in: shipmentLines.map((row) => row.id) } },
          });
        }
        await tx.financialOfferShipmentLine.deleteMany({
          where: { snapshotId: { in: currentOfferSnapshotIds } },
        });
        await tx.financialOfferProductLine.deleteMany({
          where: { snapshotId: { in: currentOfferSnapshotIds } },
        });
        await tx.financialOfferSnapshot.deleteMany({
          where: { id: { in: currentOfferSnapshotIds } },
        });
      }

      await tx.containerShipmentGroupLine.deleteMany({ where: { inquiryLineId: line.id } });
      await tx.containerShipmentGroup.updateMany({
        where: { inquiryLineId: line.id },
        data: { inquiryLineId: null },
      });
      await tx.commercialQuotationLine.updateMany({
        where: { inquiryLineId: line.id },
        data: { inquiryLineId: null },
      });

      await tx.commercialInquiryLine.delete({ where: { id: line.id } });
      for (const [index, entry] of remaining.entries()) {
        await tx.commercialInquiryLine.update({
          where: { id: entry.id },
          data: { lineNumber: index + 1 },
        });
      }
    });
  } catch (err) {
    const prismaCode =
      err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    if (prismaCode === 'P2003') {
      throw inquiryLineDeleteBlocked(
        line.lineNumber,
        `Line #${line.lineNumber} cannot be deleted because it is still referenced by a commercial snapshot.`
      );
    }
    throw err;
  }

  // A new cable built on the deleted line and still waiting for approval goes with it, once no line names it.
  await removeOrphanQuotationCableQuietly(prisma, inquiry.id, readLineNewCable(line.configurationPayload)?.materialNumber);

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiryLine',
    entityId: line.id,
    action: 'UPDATE',
    message: `Deleted line #${line.lineNumber} from inquiry ${inquiry.inquiryNumber}`,
  });

  return { deleted: true, lineId: line.id, inquiryId: inquiry.id, revised };
}

export async function duplicateInquiryLine(inquiryId: string, lineId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const { inquiry, revised, priorLines } = await resolveMutableInquiryForEdit(inquiryId, actor, {
    isLineWrite: true,
    reason: 'Inquiry line duplicated after calculation/submission',
  });
  const line = findTargetLineAfterRevision(inquiry.lines, priorLines, lineId, revised);
  if (!line) {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  const nextLineNumber = inquiry.lines.length > 0 ? Math.max(...inquiry.lines.map((l) => l.lineNumber)) + 1 : 1;
  // A cable not in the master yet stays with the line it was built on: the copy is a custom cable.
  const leaveCable = pendingCableOnLine(line) !== null;
  const copy = await prisma.commercialInquiryLine.create({
    data: {
      inquiryId: inquiry.id,
      lineNumber: nextLineNumber,
      materialNumber: leaveCable ? null : line.materialNumber,
      // R13-10A: a copied line keeps the cable version of the line it was copied from.
      cableVersionId: leaveCable ? null : line.cableVersionId,
      cableImportRowId: leaveCable ? null : line.cableImportRowId,
      customerCode: line.customerCode,
      itemCode: line.itemCode,
      cableDescription: line.cableDescription,
      requestedQuantity: line.requestedQuantity,
      quantityUom: line.quantityUom,
      requestedLengthMeters: line.requestedLengthMeters,
      cuttingLengthMeters: line.cuttingLengthMeters,
      drumType: line.drumType,
      cableTolerancePercent: line.cableTolerancePercent,
      drumSchedule: line.drumSchedule === null ? Prisma.JsonNull : line.drumSchedule,
      // The copy is a line of its own: the new cable built on the original line stays the original's.
      configurationPayload: line.configurationPayload === null ? Prisma.JsonNull : (withoutLineNewCable(line.configurationPayload) as Prisma.InputJsonValue),
      cableAuthorityStatus: leaveCable ? 'CONFIGURATION_REQUIRED' : line.cableAuthorityStatus,
      technicalOfficeRequestId: line.technicalOfficeRequestId,
      costingReadinessStatus: line.costingReadinessStatus,
      costingRunId: line.costingRunId,
      materialCost: line.materialCost,
      materialCostCurrency: line.materialCostCurrency,
      status: line.status,
      notes: line.notes,
    },
  });

  await copyLineAttachmentsToLine(line.id, copy.id, actor);

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiryLine',
    entityId: copy.id,
    action: 'CREATE',
    message: `Duplicated line #${line.lineNumber} as #${copy.lineNumber} on inquiry ${inquiry.inquiryNumber}`,
  });

  const withAttachments = await fetchInquiryLineWithAttachments(copy.id);
  return withAttachments || copy;
}

export async function reorderInquiryLines(
  inquiryId: string,
  lineIdsInOrder: string[],
  actor: RequestActor
) {
  const { inquiry, revised, priorLines } = await resolveMutableInquiryForEdit(inquiryId, actor, {
    isLineWrite: true,
    reason: 'Inquiry lines reordered after calculation/submission',
  });
  const mappedOrder = revised
    ? lineIdsInOrder.map((oldId) => {
        const prior = priorLines.find((l) => l.id === oldId);
        return prior ? inquiry.lines.find((l) => l.lineNumber === prior.lineNumber)?.id || oldId : oldId;
      })
    : lineIdsInOrder;
  const existingIds = inquiry.lines.map((l) => l.id).sort().join(',');
  const requestedIds = [...mappedOrder].sort().join(',');
  if (existingIds !== requestedIds) {
    const err = new Error('Line order payload must include all inquiry lines exactly once.');
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  const prisma = requirePrisma();
  // The rows are written in id order, not in the new order: two reorders of the same lines at the same
  // moment then lock the rows in the same order and one waits for the other instead of deadlocking.
  // The line numbers saved are the same either way.
  const updates = mappedOrder.map((id, index) => ({ id, lineNumber: index + 1 })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  await prisma.$transaction(
    updates.map(({ id, lineNumber }) =>
      prisma.commercialInquiryLine.update({
        where: { id },
        data: { lineNumber },
      })
    )
  );
  return getInquiryById(inquiry.id, inquiryFileViewerOf(actor));
}

// ==========================================
// 2. QUOTATION DOMAIN METHODS & VERSIONING
// ==========================================

export async function createQuotationFromInquiry(
  input: CreateQuotationInput,
  actor: { id?: string; name?: string; email?: string; userType?: string; customerId?: string; roles?: string[]; role?: string }
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: input.inquiryId }, { inquiryNumber: input.inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${input.inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  // A6: no new quotation for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, inquiry.customerMasterId);
  // Technical Office path: a version on the path is submitted or priced only after release.
  assertVersionPriceable(inquiry);
  // Owner decision (16 Dec): an older version is read-only; a quotation is made from the newest version.
  if (inquiry.isCurrent === false) {
    const err = new Error(inquiryEditBlockedReason(inquiry) || `V${inquiry.versionNo} is an earlier version and is read-only.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }

  if (isV2InquiryMetadata(inquiry.commercialMetadata)) {
    const err = new Error(
      'This inquiry is on the V2 configuration workflow. A legacy quotation cannot be created from commercial fields alone.'
    );
    (err as Error & { code: string }).code = 'CONFIGURATION_REQUIRED';
    throw err;
  }
  // B3: as the V2 Create draft, a Sales quotation's offer is made by its Sales owner (or a Sales manager / administrator).
  await assertSalesOfferOwner(inquiry, actor, 'CREATE_DRAFT');

  if (inquiry.lines.length === 0) {
    const err = new Error('Cannot quote an inquiry with zero lines.');
    (err as Error & { code: string }).code = 'EMPTY_INQUIRY';
    throw err;
  }

  // Aggregate Material Cost from valid lines
  let totalMaterialCost = 0;
  inquiry.lines.forEach((l) => {
    if (l.materialCost != null) {
      totalMaterialCost += Number(l.materialCost);
    }
  });

  const offerData = (quotationNumber: string, offerVersionNo: number): Prisma.CommercialQuotationUncheckedCreateInput => ({
      quotationNumber,
      inquiryId: inquiry.id,
      customerId: inquiry.customerId,
      customerMasterId: inquiry.customerMasterId,
      customerName: inquiry.customerName,
      contactPerson: inquiry.contactPerson,
      versionNo: offerVersionNo,
      isCurrent: true,
      status: 'OPEN',
      currency: (input.currency || inquiry.currency || 'USD').toUpperCase(),
      incoterms: input.incoterms || inquiry.incoterms || null,
      paymentTerms: input.paymentTerms || inquiry.paymentTerms || 'LC at sight',
      deliveryTerms: input.deliveryTerms || inquiry.deliveryTerms || 'CIF Alexandria',
      validUntil: input.validUntil ? new Date(input.validUntil) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      materialCostTotal: totalMaterialCost,
      commercialPricingStatus: 'NOT_CONFIGURED',
      sellingPrice: null, // Strictly Null in Increment 11 (Material Cost is NOT Selling Price)
      quotationOwner: actor.name || actor.email || 'Sales Manager',
      remarks: input.remarks || null,
      createdBy: actor.name || actor.email || 'user',
      lines: {
        create: inquiry.lines.map((l) => ({
          lineNumber: l.lineNumber,
          inquiryLineId: l.id || null,
          materialNumber: l.materialNumber,
          cableVersionId: l.cableVersionId,
          itemDescription: l.cableDescription,
          ...offerLineQuantity(l.requestedLengthMeters),
          drumQuantity: offerLineDrumCount(l),
          lengthMeters: l.requestedLengthMeters,
          customerCableCode: l.customerCode,
          cuttingLengthMeters: l.cuttingLengthMeters,
          drumType: l.drumType,
          costingRunId: l.costingRunId,
          costingCalculationId: l.costingCalculationId,
          materialCost: l.materialCost,
          materialCostCurrency: l.materialCostCurrency || 'USD',
          commercialStatus: l.materialCost != null ? 'MATERIAL_COST_AVAILABLE' : 'MATERIAL_COST_NOT_READY',
          sellingPrice: null,
          notes: l.notes,
        })),
      },
  });
  // Item 6: a Sales quotation's offer carries the quotation's own number (salesQuotationOfferNumber.ts);
  // a customer's (Eland / VIP) inquiry keeps the next QUO_COMMERCIAL number, offer version 1.
  // A Sales quotation's offer number is held while its free version is read and taken, so two offers made
  // at once never pick the same (number, version) and fail on the unique key.
  const quotation =
    (!isSalesQuotationRecord(inquiry.commercialMetadata)
      ? null
      : await prisma.$transaction(async (tx) => {
          const salesOffer = await salesQuotationOfferIdentity(tx, inquiry, { lockIn: tx });
          if (!salesOffer) return null;
          // One current offer per inquiry version: a second Create (a double click) made while the number
          // was held finds the first one's offer here and is refused, not made a second current offer.
          const offerNow = await tx.commercialQuotation.findFirst({
            where: { inquiryId: inquiry.id, isCurrent: true, status: { not: 'SUPERSEDED' } },
            select: { quotationNumber: true, versionNo: true },
          });
          if (offerNow) {
            // The same words whether the offer was made a moment ago (a double click) or long before.
            const err = new Error(
              `This version already has a quotation (${offerNow.quotationNumber}-V${offerNow.versionNo}). Open it, or copy to a new version to quote again.`
            );
            (err as Error & { code: string }).code = 'CONFLICT';
            throw err;
          }
          return tx.commercialQuotation.create({
            data: offerData(salesOffer.quotationNumber, salesOffer.versionNo),
            include: { lines: { orderBy: { lineNumber: 'asc' } }, inquiry: true },
          });
        })) ??
    (await prisma.commercialQuotation.create({
      data: offerData((await allocateNextNumber('QUO_COMMERCIAL', actor)).value, 1),
      include: { lines: { orderBy: { lineNumber: 'asc' } }, inquiry: true },
    }));
  const quotationNumber = quotation.quotationNumber;
  const offerVersionNo = quotation.versionNo;

  // Update inquiry status
  await prisma.commercialInquiry.update({
    where: { id: inquiry.id },
    data: { status: 'QUOTED' },
  });

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: `${quotation.quotationNumber}-V${offerVersionNo}`,
    action: 'CREATE',
    newValue: { quotationNumber, versionNo: offerVersionNo, inquiryNumber: inquiry.inquiryNumber, totalMaterialCost },
    message: `Created Quotation ${quotationNumber} V${offerVersionNo} from ${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber}`,
  });

  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'CommercialQuotation',
        entityId: `${quotation.quotationNumber}-V${offerVersionNo}`,
        action: 'CREATE',
        newValue: { quotationNumber, versionNo: offerVersionNo, inquiryNumber: inquiry.inquiryNumber, totalMaterialCost },
        message: `Created Quotation ${quotationNumber} V${offerVersionNo} from ${recordNoun(inquiry.commercialMetadata)} ${inquiry.inquiryNumber}`,
      },
    });
  }

  return quotation;
}

function quotationJustRevisedError(): Error {
  const err = new Error('This quotation was just revised. Reload to see it.');
  (err as Error & { code: string }).code = 'CONFLICT';
  return err;
}

export async function createQuotationRevision(
  quotationNumber: string,
  updates: Partial<CreateQuotationInput> & { lines?: Array<any> },
  actor: { id?: string; name?: string; email?: string; roles?: readonly string[]; role?: string | null }
) {
  const prisma = requirePrisma();
  const current = await prisma.commercialQuotation.findFirst({
    where: { quotationNumber, isCurrent: true },
    include: { lines: { orderBy: { lineNumber: 'asc' } }, inquiry: true },
    // Item 6: the versions of a Sales quotation share one offer number; the newest version's offer comes first.
    orderBy: [{ inquiry: { isCurrent: 'desc' } }, { versionNo: 'desc' }],
  });

  if (!current) {
    const err = new Error(`Quotation ${quotationNumber} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  // B3: a new version is a new offer draft (the Create draft step): on a Sales quotation its Sales owner (or a Sales
  // manager / administrator) only, before anything is written. A quotation with no inquiry is no Sales quotation.
  if (current.inquiry) await assertSalesOfferOwner(current.inquiry, actor, 'CREATE_DRAFT');
  // A6: no new quotation version for an INACTIVE company.
  await assertCustomerActiveForQuoting(prisma, current.customerMasterId);
  assertVersionPriceable(current.inquiry);
  // Owner decision (16 Dec): the quotation of an older inquiry version is history; revise the newest version's.
  if (current.inquiry && current.inquiry.isCurrent === false) {
    const err = new Error(inquiryEditBlockedReason(current.inquiry) || `V${current.inquiry.versionNo} is an earlier version and is read-only.`);
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }

  // Item 6: under a Sales quotation's number another inquiry version may already hold current + 1, so a
  // Sales offer revision takes the next free version. Customer (Eland / VIP) offers keep current + 1.
  // The number is held while the free version is read and taken (lockSalesOfferNumberTx), as an offer create does.
  const salesOfferRevision = isSalesQuotationRecord(current.inquiry?.commercialMetadata);
  let nextVersionNo = current.versionNo + 1;

  const revised = await prisma.$transaction(async (tx) => {
    if (salesOfferRevision) {
      await lockSalesOfferNumberTx(tx, current.quotationNumber);
    }

    // 1. Mark existing version as SUPERSEDED and isCurrent = false (Immutable historical snapshot).
    // `current` was read before the transaction: only the revision that still finds it current retires it.
    // Two revisions at once then never leave two current offers; the one that lost answers CONFLICT.
    const retired = await tx.commercialQuotation.updateMany({
      where: { id: current.id, isCurrent: true },
      data: { isCurrent: false, status: 'SUPERSEDED' },
    });
    if (retired.count !== 1) throw quotationJustRevisedError();

    if (salesOfferRevision) {
      nextVersionNo = nextOfferVersionNo(
        current.versionNo + 1,
        (await tx.commercialQuotation.findMany({ where: { quotationNumber: current.quotationNumber }, select: { versionNo: true } })).map((row) => row.versionNo)
      );
    }

    // 2. Create new Version V(N+1)
    const newQuotation = await tx.commercialQuotation.create({
      data: {
        quotationNumber: current.quotationNumber,
        inquiryId: current.inquiryId,
        customerId: current.customerId,
        customerMasterId: current.customerMasterId,
        customerName: current.customerName,
        contactPerson: current.contactPerson,
        versionNo: nextVersionNo,
        isCurrent: true,
        supersedesQuotationId: current.id,
        status: 'OPEN',
        currency: updates.currency || current.currency,
        incoterms: updates.incoterms || current.incoterms,
        paymentTerms: updates.paymentTerms || current.paymentTerms,
        deliveryTerms: updates.deliveryTerms || current.deliveryTerms,
        validUntil: updates.validUntil ? new Date(updates.validUntil) : current.validUntil,
        materialCostTotal: current.materialCostTotal,
        commercialPricingStatus: 'NOT_CONFIGURED',
        sellingPrice: null,
        commercialApprovalStatus: 'NOT_SUBMITTED',
        fulfillmentType: null,
        commerciallyApprovedBy: null,
        commerciallyApprovedAt: null,
        billTo: current.billTo,
        shipTo: current.shipTo,
        requestedDeliveryDate: current.requestedDeliveryDate,
        quotationOwner: actor.name || actor.email || current.quotationOwner,
        remarks: updates.remarks || current.remarks,
        createdBy: actor.name || actor.email || 'user',
        lines: {
          create: current.lines.map((l) => ({
            lineNumber: l.lineNumber,
            inquiryLineId: l.inquiryLineId || null,
            materialNumber: l.materialNumber,
            cableVersionId: l.cableVersionId,
            itemDescription: l.itemDescription,
            quantity: l.quantity,
            quantityUom: l.quantityUom,
            lengthMeters: l.lengthMeters,
            customerCableCode: l.customerCableCode,
            configurationId: l.configurationId,
            engineeringRevision: l.engineeringRevision,
            bomVersion: l.bomVersion,
            technicalSpecificationId: l.technicalSpecificationId,
            cuttingLengthMeters: l.cuttingLengthMeters,
            numberOfCuts: l.numberOfCuts,
            drumType: l.drumType,
            drumSize: l.drumSize,
            drumQuantity: l.drumQuantity,
            drumLengthMeters: l.drumLengthMeters,
            drumWeightKg: l.drumWeightKg,
            costingRunId: l.costingRunId,
            costingCalculationId: l.costingCalculationId,
            materialCost: l.materialCost,
            materialCostCurrency: l.materialCostCurrency,
            commercialStatus: l.commercialStatus,
            sellingPrice: null,
            notes: l.notes,
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } }, inquiry: true },
    });

    return newQuotation;
  }).catch((err: unknown) => {
    // A customer (Eland / VIP) revision is not held by the offer lock: if another revision took V(N+1)
    // first, the (number, version) key refuses this one. That is the same conflict, not a server error.
    if ((err as { code?: string })?.code === 'P2002') throw quotationJustRevisedError();
    throw err;
  });

  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialQuotation',
    entityId: `${quotationNumber}-V${nextVersionNo}`,
    action: 'UPDATE',
    oldValue: { quotationNumber, versionNo: current.versionNo, status: current.status },
    newValue: { quotationNumber, versionNo: nextVersionNo, status: 'OPEN' },
    message: `Created Quotation Revision ${quotationNumber} V${nextVersionNo} (supersedes V${current.versionNo})`,
  });

  const prismaAudit = getPrisma();
  if (prismaAudit) {
    await prismaAudit.auditEvent.create({
      data: {
        actorId: actor.id,
        actorName: actor.name || actor.email,
        entity: 'CommercialQuotation',
        entityId: `${quotationNumber}-V${nextVersionNo}`,
        action: 'UPDATE',
        oldValue: { quotationNumber, versionNo: current.versionNo, status: current.status },
        newValue: { quotationNumber, versionNo: nextVersionNo, status: 'OPEN' },
        message: `Created Quotation Revision ${quotationNumber} V${nextVersionNo} (supersedes V${current.versionNo})`,
      },
    });
  }

  return revised;
}

export async function listQuotations(filter?: {
  customerId?: string;
  customerIds?: string[];
  customerMasterIds?: string[];
  status?: string;
  portalStatus?: string;
  isCurrent?: boolean;
  q?: string;
  dateFrom?: string;
  dateTo?: string;
  /** What the reader may see at all (salesRecordScope.ts); null or absent: everything. */
  salesScope?: Prisma.CommercialInquiryWhereInput | null;
}) {
  const prisma = getPrisma();
  if (!prisma) {
    if (!isDemoFallbackAllowed()) {
      throw new Error('PostgreSQL is not configured or not reachable.');
    }
    return [];
  }
  const andList: Prisma.CommercialQuotationWhereInput[] = filter?.salesScope ? [{ inquiry: filter.salesScope }] : [];

  if (filter?.isCurrent !== undefined) andList.push({ isCurrent: filter.isCurrent });
  // P4: a customer filter that was asked for but is empty is denied (403), never dropped.
  const owned = customerOwnershipKeys(filter);
  if (owned) {
    const or: Prisma.CommercialQuotationWhereInput[] = [];
    if (owned.customerIds.length) {
      or.push({ customerId: { in: owned.customerIds } });
      or.push({ inquiry: { customerId: { in: owned.customerIds } } });
    }
    if (owned.customerMasterIds.length) {
      or.push({ customerMasterId: { in: owned.customerMasterIds } });
      or.push({ inquiry: { customerMasterId: { in: owned.customerMasterIds } } });
    }
    andList.push({ OR: or });
  } else if (filter?.customerId) {
    andList.push({ customerId: filter.customerId });
  }
  if (filter?.status && filter.status !== 'ALL') andList.push({ status: filter.status as QuotationStatus });
  if (filter?.portalStatus && PORTAL_LIFECYCLE_FILTERS.has(filter.portalStatus)) {
    andList.push({ inquiry: portalLifecycleWhere(filter.portalStatus) });
  }
  if (filter?.dateFrom) {
    const from = new Date(filter.dateFrom);
    if (!Number.isNaN(from.getTime())) andList.push({ inquiry: { inquiryDate: { gte: from } } });
  }
  if (filter?.dateTo) {
    const to = new Date(filter.dateTo);
    if (!Number.isNaN(to.getTime())) {
      to.setHours(23, 59, 59, 999);
      andList.push({ inquiry: { inquiryDate: { lte: to } } });
    }
  }
  if (filter?.q) {
    andList.push({
      OR: [
        { quotationNumber: { contains: filter.q, mode: 'insensitive' } },
        { customerName: { contains: filter.q, mode: 'insensitive' } },
        { inquiry: { inquiryNumber: { contains: filter.q, mode: 'insensitive' } } },
        { inquiry: { projectName: { contains: filter.q, mode: 'insensitive' } } },
      ],
    });
  }

  const where: Prisma.CommercialQuotationWhereInput = andList.length ? { AND: andList } : {};
  return prisma.commercialQuotation.findMany({
    where,
    include: {
      lines: { orderBy: { lineNumber: 'asc' } },
      inquiry: true,
    },
    orderBy: { createdAt: 'desc' },
  });
}

/**
 * Which CommercialQuotation row a lookup means.
 *
 * - A primary key returns that row, even when another revision shares the quotation number.
 * - `versionNo` returns that revision (by quotation number, or by the number of the row id).
 * - A quotation number with no version returns the original revision: lowest `versionNo`,
 *   then earliest `createdAt`. That is the Version A row existing number-only callers
 *   (Increment 12 pricing) price and read. A later revision is `isCurrent` but is created
 *   with a null selling price and must not hide or replace the original on a number-only read.
 *   Callers that want a later revision pass `versionNo` or that row's id.
 *   A revision with no selling price and no pricing snapshot stays null. It does not borrow
 *   another revision's price or snapshot.
 */
export async function resolveCommercialQuotationId(
  id: string,
  options?: { versionNo?: number }
): Promise<string | null> {
  const prisma = requirePrisma();
  const versionNo = options?.versionNo;

  if (versionNo == null) {
    const byId = await prisma.commercialQuotation.findUnique({ where: { id }, select: { id: true } });
    if (byId) return byId.id;
    const original = await prisma.commercialQuotation.findFirst({
      where: { quotationNumber: id },
      orderBy: [{ versionNo: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    return original?.id ?? null;
  }

  const byNumberAndVersion = await prisma.commercialQuotation.findFirst({
    where: { quotationNumber: id, versionNo },
    select: { id: true },
  });
  if (byNumberAndVersion) return byNumberAndVersion.id;

  const row = await prisma.commercialQuotation.findUnique({
    where: { id },
    select: { quotationNumber: true },
  });
  if (!row) return null;
  const version = await prisma.commercialQuotation.findFirst({
    where: { quotationNumber: row.quotationNumber, versionNo },
    select: { id: true },
  });
  return version?.id ?? null;
}

export async function getQuotationById(id: string, options?: { versionNo?: number }) {
  const prisma = requirePrisma();
  const resolvedId = await resolveCommercialQuotationId(id, options);
  if (!resolvedId) return null;
  return prisma.commercialQuotation.findUnique({
    where: { id: resolvedId },
    include: {
      lines: { orderBy: { lineNumber: 'asc' }, include: { pricingSnapshot: true } },
      inquiry: { include: { lines: { orderBy: { lineNumber: 'asc' } } } },
    },
  });
}

// ==========================================
// 3. INQUIRY LINE COSTING (Phase E)
// ==========================================

export async function calculateInquiryLineCost(
  inquiryId: string,
  lineId: string,
  actor: RequestActor,
  options?: { allowSubmitted?: boolean; overrides?: CostingInputOverrides }
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);

  // A custom cable line sitting in the Costing queue is costed on a submitted inquiry by design.
  const inCostingQueue =
    actor.userType !== 'customer' &&
    (await prisma.technicalOfficeRequest.count({
      where: { inquiryId: inquiry.id, inquiryLineId: lineId, customCableState: 'COSTING_IN_PROGRESS' },
    })) > 0;

  if (!options?.allowSubmitted && !inCostingQueue) assertInquiryVersionWritable(inquiry, actor);
  if (
    !options?.allowSubmitted &&
    !inCostingQueue &&
    inquiry.status !== 'DRAFT' &&
    inquiry.status !== 'UNDER_REVIEW'
  ) {
    const err = new Error(
      `Inquiry ${inquiry.inquiryNumber} is ${inquiry.status}. Create a new version to recalculate costs.`
    );
    (err as Error & { code: string }).code = 'COSTING_LOCKED';
    throw err;
  }

  const line = inquiry.lines.find((l) => l.id === lineId);
  if (!line) {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  const built = buildCostingRequestFromInquiryLine(
    {
      materialNumber: line.materialNumber,
      cableVersionId: line.cableVersionId,
      requestedQuantity: Number(line.requestedQuantity),
      requestedLengthMeters: Number(line.requestedLengthMeters),
      cuttingLengthMeters: line.cuttingLengthMeters != null ? Number(line.cuttingLengthMeters) : null,
      drumType: line.drumType,
      cableTolerancePercent:
        line.cableTolerancePercent != null ? Number(line.cableTolerancePercent) : null,
      drumSchedule: line.drumSchedule as Record<string, unknown> | null,
    },
    {
      currency: inquiry.currency,
      inquiryDate: inquiry.inquiryDate,
      incoterms: inquiry.incoterms,
      commercialMetadata: inquiry.commercialMetadata as Record<string, unknown> | null,
    },
    { previewOnly: false }
  );

  if ('error' in built) {
    const err = new Error(built.error);
    (err as Error & { code: string; blockingReasons: string[] }).code = line.materialNumber
      ? 'NOT_READY'
      : 'BOM_NOT_READY';
    (err as Error & { code: string; blockingReasons: string[] }).blockingReasons = [built.error];
    throw err;
  }
  const request = applyCostingOverrides(built, options?.overrides);

  const drums = await listDrums();
  // Queue lines are costed on the engine's default drum plan when the customer did not pick a governed drum.
  const drumOk = inCostingQueue || isGovernedDrumSelection(line.drumType, drums);

  const result = await executeCostingForInquiryLine(request, actor, {
    persist: drumOk,
    inquiryId: inquiry.id,
    inquiryLineId: line.id,
  });

  if (!drumOk) {
    await prisma.commercialInquiryLine.update({
      where: { id: line.id },
      data: { costingReadinessStatus: 'NOT_READY' },
    });
    const blockingReasons = [
      ...(result.blockingReasons || []),
      'DRUM_CONFIGURATION_REQUIRED',
    ].filter((code, index, all) => all.indexOf(code) === index);
    const err = new Error(blockingReasons.join('; ') || 'Drum configuration is required.');
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).code =
      'DRUM_CONFIGURATION_REQUIRED';
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).blockingReasons =
      blockingReasons;
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).result = {
      ...result,
      status: 'NOT_READY',
      blockingReasons,
      errorCode: 'DRUM_CONFIGURATION_REQUIRED',
      persisted: false,
    };
    throw err;
  }

  if (result.status === 'NOT_READY') {
    await prisma.commercialInquiryLine.update({
      where: { id: line.id },
      data: { costingReadinessStatus: 'NOT_READY' },
    });
    const err = new Error(result.blockingReasons.join('; ') || 'Costing is not ready.');
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).code =
      result.errorCode || 'NOT_READY';
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).blockingReasons =
      result.blockingReasons;
    (err as Error & { code: string; blockingReasons: string[]; result: unknown }).result = result;
    throw err;
  }

  const updatedLine = await prisma.commercialInquiryLine.findUnique({ where: { id: line.id } });

  return { result, line: updatedLine };
}

export type InquiryLineCalculateOutcome = {
  lineId: string;
  lineNumber: number;
  status: 'READY' | 'NOT_READY';
  code: string;
  persisted: boolean;
  blockingReasons: string[];
  result?: unknown;
};

/** Calculate every inquiry line using executeCostingForInquiryLine. Logistics NOT_CONFIGURED is non-blocking. */
export async function calculateInquiryCost(
  inquiryId: string,
  actor: RequestActor,
  options?: { allowSubmitted?: boolean }
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);

  if (!options?.allowSubmitted) assertInquiryVersionWritable(inquiry, actor);
  if (
    !options?.allowSubmitted &&
    inquiry.status !== 'DRAFT' &&
    inquiry.status !== 'UNDER_REVIEW'
  ) {
    const err = new Error(
      `Inquiry ${inquiry.inquiryNumber} is ${inquiry.status}. Create a new version to recalculate costs.`
    );
    (err as Error & { code: string }).code = 'COSTING_LOCKED';
    throw err;
  }

  const lines: InquiryLineCalculateOutcome[] = [];
  for (const line of inquiry.lines) {
    try {
      const { result } = await calculateInquiryLineCost(inquiry.id, line.id, actor, options);
      lines.push({
        lineId: line.id,
        lineNumber: line.lineNumber,
        status: 'READY',
        code: 'READY',
        persisted: Boolean(result.persisted),
        blockingReasons: [...(result.blockingReasons || [])],
        result,
      });
    } catch (err) {
      const coded = err as Error & { code?: string; blockingReasons?: string[]; result?: unknown };
      lines.push({
        lineId: line.id,
        lineNumber: line.lineNumber,
        status: 'NOT_READY',
        code: coded.code || 'COSTING_NOT_READY',
        persisted: false,
        blockingReasons: [...(coded.blockingReasons || [coded.message])],
        result: coded.result,
      });
    }
  }

  const refreshed = await getInquiryById(inquiry.id, inquiryFileViewerOf(actor));

  if (getInquiryProcessCode(inquiry) === 'VIP_FAST_TRACK') {
    await noteVipFastTrackWorkflowBoundary(
      { id: inquiry.id, inquiryNumber: inquiry.inquiryNumber },
      actor
    );
  }

  return { inquiry: refreshed, lines };
}

export async function getInquiryLineCosting(inquiryId: string, lineId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    include: { lines: { orderBy: { lineNumber: 'asc' } } },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);

  const line = inquiry.lines.find((l) => l.id === lineId);
  if (!line) {
    const err = new Error(`Inquiry line ${lineId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  if (!line.costingCalculationId) {
    return { status: 'NOT_CALCULATED', line, calculation: null };
  }

  const calculation = await prisma.costingCalculation.findUnique({
    where: { id: line.costingCalculationId },
    include: { snapshots: true },
  });

  return {
    status: calculation ? 'READY' : 'NOT_CALCULATED',
    line,
    calculation,
    breakdown: calculation?.outputSnapshot || null,
  };
}

export async function getQuotationCosting(quotationId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const resolvedId = await resolveCommercialQuotationId(quotationId);
  const quotation = resolvedId
    ? await prisma.commercialQuotation.findUnique({
        where: { id: resolvedId },
        include: {
          lines: {
            include: {
              costingCalculation: { include: { snapshots: true } },
            },
            orderBy: { lineNumber: 'asc' },
          },
        },
      })
    : null;

  if (!quotation) {
    const err = new Error(`Quotation ${quotationId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, quotation.customerId, quotation.customerMasterId);

  if (actor.userType === 'customer') {
    const err = new Error('Customers cannot access internal costing snapshots.');
    (err as Error & { code: string }).code = 'UNAUTHORIZED';
    throw err;
  }
  // Every line's cost breakdown: not for a Sales representative on a Sales quotation (the Costing workbench rule).
  await assertMayViewLineCostBreakdown(actor, quotation.inquiryId);

  return {
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    versionNo: quotation.versionNo,
    lines: quotation.lines.map((line) => ({
      lineNumber: line.lineNumber,
      materialNumber: line.materialNumber,
      itemDescription: line.itemDescription,
      costingRunId: line.costingRunId,
      costingCalculationId: line.costingCalculationId,
      materialCost: line.materialCost != null ? Number(line.materialCost) : null,
      materialCostCurrency: line.materialCostCurrency,
      calculation: line.costingCalculation
        ? {
            id: line.costingCalculation.id,
            calculationNumber: line.costingCalculation.calculationNumber,
            costingDate: line.costingCalculation.costingDate,
            status: line.costingCalculation.status,
            referenceSnapshot: line.costingCalculation.referenceSnapshot,
            outputSnapshot: line.costingCalculation.outputSnapshot,
          }
        : null,
    })),
  };
}

export async function listInquiryActivity(inquiryId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });

  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }

  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);

  const groupKey = inquiry.inquiryGroupKey || inquiry.inquiryNumber;
  // The activity of the other versions is the same customer's only (same scope as listInquiryVersions).
  const family = await prisma.commercialInquiry.findMany({
    where: {
      OR: [
        { id: inquiry.id },
        { inquiryGroupKey: groupKey, customerId: inquiry.customerId },
        { inquiryNumber: groupKey, customerId: inquiry.customerId },
      ],
    },
    select: {
      id: true,
      inquiryNumber: true,
      versionNo: true,
      createdAt: true,
      updatedAt: true,
      status: true,
      commercialMetadata: true,
    },
    orderBy: [{ versionNo: 'asc' }, { createdAt: 'asc' }],
  });
  const familyIds = family.map((row) => row.id);
  const lineIds = (
    await prisma.commercialInquiryLine.findMany({
      where: { inquiryId: { in: familyIds } },
      select: { id: true },
    })
  ).map((line) => line.id);

  const audits = await prisma.auditEvent.findMany({
    where: {
      OR: [
        // Item 6: a renumbered quotation's audit rows written under an old INQ number still show.
        { entity: 'CommercialInquiry', entityId: { in: family.flatMap((row) => [row.id, row.inquiryNumber, ...legacyInquiryNumbers(row.commercialMetadata)]) } },
        ...(lineIds.length ? [{ entity: 'CommercialInquiryLine', entityId: { in: lineIds } }] : []),
      ],
    },
    orderBy: { at: 'asc' },
    take: 200,
  });
  const hiddenActions = new Set(['STATUS_CHANGE', 'VERSION_CREATED', 'VERSION_SUPERSEDED', 'CANCELED', 'CANCEL']);
  const userEdits = audits.filter((event) => {
    if (event.entity === 'CostingCalculation') return false;
    if (hiddenActions.has(event.action)) return false;
    if (/costing calculation/i.test(event.message || '')) return false;
    return true;
  });
  const { buildInquiryVersionTimeline } = await import('../domain/inquiryVersionDiff');
  const timeline = buildInquiryVersionTimeline(family);
  return [...timeline, ...userEdits].sort((left, right) => {
    const leftAt = left.at instanceof Date ? left.at.toISOString() : String(left.at);
    const rightAt = right.at instanceof Date ? right.at.toISOString() : String(right.at);
    return leftAt.localeCompare(rightAt);
  });
}

const MAX_INQUIRY_ATTACHMENT_BYTES = 8 * 1024 * 1024;

/** The columns of a file in a file list; the inquiry reply carries the same ones, so the two lists match. */
const inquiryFileListSelect = {
  id: true,
  fileName: true,
  mimeType: true,
  byteSize: true,
  uploadedBy: true,
  createdAt: true,
  visibility: true,
  uploadedByDepartment: true,
} as const;

/**
 * R13-5: the one rule for which files a reader sees (INTERNAL files stay on the technical path; a customer sees
 * Technical Office and Costing files after Sales issued). The file list and every inquiry reply use this one function.
 */
async function inquiryFilesVisibleTo<T extends { visibility: string | null; uploadedByDepartment: string | null }>(
  inquiryId: string,
  rows: readonly T[],
  viewer: InquiryFileViewer
): Promise<T[]> {
  if (viewer === 'STAFF') return [...rows];
  const context = { salesIssued: await inquiryIssuedBySales(inquiryId) };
  return rows.filter((row) => inquiryFileVisibleTo(row, viewer, context));
}

export async function listInquiryAttachments(inquiryId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  const rows = await prisma.commercialInquiryAttachment.findMany({
    where: { inquiryId: inquiry.id },
    orderBy: { createdAt: 'desc' },
    select: inquiryFileListSelect,
  });
  return inquiryFilesVisibleTo(inquiry.id, rows, inquiryFileViewerOf(actor));
}

async function inquiryIssuedBySales(inquiryId: string): Promise<boolean> {
  return (await requirePrisma().commercialQuotation.count({ where: { inquiryId, issuedAt: { not: null } } })) > 0;
}

export async function addInquiryAttachment(
  inquiryId: string,
  input: { fileName: string; mimeType?: string; contentBase64: string; visibility?: unknown },
  actor: RequestActor
) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  assertInquiryVersionWritable(inquiry, actor, { addingFile: true });
  const fileName = (input.fileName || '').trim();
  if (!fileName) {
    const err = new Error('fileName is required.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  // R13-5: the Technical Office and Costing choose who sees a file; Sales and the customer's files are visible as before.
  const department = inquiryFileDepartmentOf(actor);
  let visibility: InquiryFileVisibilityValue = DEFAULT_INQUIRY_FILE_VISIBILITY;
  if (input.visibility !== undefined && input.visibility !== null && input.visibility !== '') {
    if (!isInquiryFileVisibilityValue(input.visibility)) {
      const err = new Error('Visibility must be INTERNAL or SALES_AND_CUSTOMER.');
      (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
      throw err;
    }
    if (!mayChooseFileVisibility(department) && input.visibility !== DEFAULT_INQUIRY_FILE_VISIBILITY) {
      const err = new Error('Only the Technical Office and Costing choose who sees a file.');
      (err as Error & { code: string }).code = 'UNAUTHORIZED';
      throw err;
    }
    visibility = input.visibility;
  }
  const raw = (input.contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
  const content = Buffer.from(raw, 'base64');
  if (!content.length) {
    const err = new Error('Attachment content is empty.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  if (content.length > MAX_INQUIRY_ATTACHMENT_BYTES) {
    const err = new Error('Attachment exceeds 8 MB.');
    (err as Error & { code: string }).code = 'INVALID_REQUEST_INPUTS';
    throw err;
  }
  const stored = await writeStoredFile(actor, {
    fileName,
    mimeType: input.mimeType?.trim() || 'application/octet-stream',
    content,
    ownerCustomerId: inquiry.customerMasterId || inquiry.customerId,
  });
  const row = await prisma.commercialInquiryAttachment.create({
    data: {
      inquiryId: inquiry.id,
      fileName,
      mimeType: input.mimeType?.trim() || 'application/octet-stream',
      byteSize: content.length,
      content: null,
      storedFileId: stored.id,
      uploadedBy: actor.name || actor.email || actor.id,
      visibility,
      uploadedByDepartment: department,
    },
  });
  appendAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: inquiry.inquiryNumber,
    action: 'CREATE',
    message: `Attached ${fileName} to ${inquiry.inquiryNumber}`,
  });
  // R13-9: an item list Sales attached (Excel, CSV, text PDF), or one an ordinary customer adds to a request Sales already has, gets its
  // cable proposals in the background; nothing is bound and the upload never waits for it. (Loaded when needed: the proposals read the cable library, which reads this module.)
  if (department === 'SALES' || (actor.userType === 'customer' && isCustomerRequestOnPath(inquiry))) {
    void import('./cableLibrary/cableProposalService').then((m) => m.scheduleItemListProposals(inquiry.id, row.id, row.fileName, row.uploadedByDepartment, actor));
  }
  return {
    id: row.id,
    fileName: row.fileName,
    mimeType: row.mimeType,
    byteSize: row.byteSize,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt,
    visibility: row.visibility,
    uploadedByDepartment: row.uploadedByDepartment,
  };
}

export async function getInquiryAttachmentContent(inquiryId: string, attachmentId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  const row = await prisma.commercialInquiryAttachment.findFirst({
    where: { id: attachmentId, inquiryId: inquiry.id },
  });
  // A file this actor may not see answers exactly like a file that is not there.
  const viewer = inquiryFileViewerOf(actor);
  if (!row || (viewer !== 'STAFF' && !inquiryFileVisibleTo(row, viewer, { salesIssued: await inquiryIssuedBySales(inquiry.id) }))) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  if (row.storedFileId) return { ...row, content: (await readStoredFile(actor, row.storedFileId)).content };
  return row;
}

export async function deleteInquiryAttachment(inquiryId: string, attachmentId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
  });
  if (!inquiry) {
    const err = new Error(`Inquiry ${inquiryId} not found.`);
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  assertInquiryVersionWritable(inquiry, actor);
  const existing = await prisma.commercialInquiryAttachment.findFirst({
    where: { id: attachmentId, inquiryId: inquiry.id },
  });
  if (!existing) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  const viewer = inquiryFileViewerOf(actor);
  if (viewer !== 'STAFF' && !inquiryFileVisibleTo(existing, viewer, { salesIssued: await inquiryIssuedBySales(inquiry.id) })) {
    const err = new Error('Attachment not found.');
    (err as Error & { code: string }).code = 'NOT_FOUND';
    throw err;
  }
  const department = inquiryFileDepartmentOf(actor);
  const staffFile = existing.uploadedByDepartment === 'TECHNICAL_OFFICE' || existing.uploadedByDepartment === 'COSTING' || existing.uploadedByDepartment === 'ADMIN';
  if (!mayRemoveInquiryFile(existing, department)) {
    const err = new Error('Only the department that uploaded this file can remove it.');
    (err as Error & { code: string }).code = 'UNAUTHORIZED';
    throw err;
  }
  // A file the Technical Office or Costing added is taken down while that department owns the quotation (the ownership
  // check above); Sales and customer files keep the rule that they go while the inquiry is still editable.
  if (!staffFile && inquiry.status !== 'DRAFT' && inquiry.status !== 'UNDER_REVIEW') {
    const err = new Error('Attachments can only be deleted while the inquiry is editable.');
    (err as Error & { code: string }).code = 'INVALID_STATE';
    throw err;
  }
  await prisma.commercialInquiryAttachment.delete({ where: { id: attachmentId } });
  return { deleted: true, id: attachmentId };
}
