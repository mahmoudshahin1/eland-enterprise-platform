/**
 * Technical Office path for Sales quotations: the server side of src/domain/quotationFlow.ts.
 *
 * Every step is one conditional update on the version's QuotationFlow row (so two people cannot take
 * the same quotation), one event row, the write lock mirrored into the version's metadata, and the
 * notifications (bell + email, and WhatsApp once it is set up).
 */

import { sectionHeadTeamOf } from './technicalOfficeSectionHead';
import { technicalOfficeRegionsOf } from './technicalOfficeRegion';
import { SECTION_HEAD_NEEDS_TEAM, type SectionHeadTeam, sectionHeadAssignRefusal } from '../domain/technicalOfficeSectionHead';
import { isCustomerRequestOnPath, requestMissingForTechnicalOffice } from '../domain/customerRequest';
import { countRequestFiles } from './customerRequestFiles';
import { QUOTATION_FREIGHT_META_KEY } from '../domain/costing/quotationFreight';
import { appendServerAudit } from './serverAudit';
import { V2_QUOTATION_WORKFLOW_CHANNEL } from '../domain/v2QuotationService';
import { linesWithOwnPendingCable, quotationWaitsForMaster } from './cableLibrary/quotationCableUse';
import { isQuotableCableApproval, lineNewCablePending, newCableAwaitingApprovalMessage } from '../domain/cableLibrary/lineNewCable';
import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { FINISH_ACTIONS as FINISH_ACTION_NAMES, cairoWeekStartYmd, shiftYmd } from '../domain/technicalOfficeMetrics';
import { Prisma, type QuotationMarketRegion, type QuotationPriority } from '@prisma/client';
import { getPrisma } from './db';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import type { RequestActor } from './auth';
import { loadQuotationSalesOwners, loadSalesOwnersOfFamilies, salesTeamRegions } from './quotationSalesOwnerRepository';
import { salesRegionScopeOf } from './salesRegionScope';
import { isSalesRepresentative, takeOwnershipRefusal } from '../domain/salesTakeOwnership';
import { salesRecordWhere } from './salesRecordScope';
import { DEFAULT_TRANSACTION_TYPE, isTransactionType, salesListParamsRefusal } from '../domain/salesQuotationListFilters';
import { CHANGE_SALES_OWNER_MANAGER_ONLY, canChangeSalesOwner, readSalesOwnerChange, SALES_OWNER_CHANGE_KEY } from '../domain/quotationSalesOwner';
import { flowVersionAccess } from './quotationFlowCopyAccess';
import {
  ACTION_LABEL,
  availableFlowActions,
  sendToTechnicalOfficeRefusedReason,
  computeFlowCounters,
  computeFlowCountersDetailed,
  COUNTER_DEPARTMENT_LABEL,
  currentDepartmentCounterDetailed,
  containerStudyShownByDefault,
  FLOW_COSTING_STALE_META_KEY,
  flowOwnerOf,
  readOnlyBanner,
  regionClassification,
  FLOW_LOCK_META_KEY,
  flowActorRoles,
  FlowRuleError,
  isFlowAction,
  isMarketRegion,
  isPriority,
  MARKET_REGIONS,
  planFlowTransition,
  REGION_LABEL,
  STAGE_LABEL,
  TO_STATUS_LABEL,
  whereNowLabel,
  type CounterDepartment,
  type CounterTone,
  type FlowAction,
  type FlowActorRoles,
  type FlowDepartment,
  type FlowLockMeta,
  type FlowStage,
  type OfferOutcome,
  type FlowState,
  type FlowToStatus,
  lateState,
} from '../domain/quotationFlow';
import { ATTACHMENT_SOURCE_APPROVED_CABLE_TDS, LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, lineHasEngineerTechnicalOffer } from '../domain/inquiryLineAttachments';
import { approvedTdsOfLines, attachApprovedTdsAtRelease } from './approvedLineTds';
import { pairLinesWithPreviousVersion } from '../domain/technicalOfficeLine';
import { TECHNICAL_OFFICE_ROLES, notifyQuotationFlow } from './quotationFlowNotifications';
import { asAlarmCodeArray, pricingAlarmLabel } from '../domain/pricingAlarms';
import { KEPT_SALES_PRICE_TERMS_KEY, keepSalesPriceTerms, type KeptSalesPriceTerms } from '../domain/salesPriceTerms';
import { technicalDrumRows } from '../domain/costingDonePlan';
import { linesNotReadyForCosting } from '../domain/linesReadyForCosting';
import { loadProductionLimits } from './productionLimits';
import { salesOfferOwnerRefusalFor } from './salesOfferOwnerGuard';
import { resolveRejectReason } from './rejectReasonService';
import { getQuotationTechnicalSummary } from './quotationFlowReleaseSummary';
import { legacyNumberWhere } from './legacyInquiryNumber';
import { recordNoun } from '../domain/salesQuotationNumber';
import { counterInquiryIds, isCounterKey, technicalOfficeCounterWhere } from './quotationCounterQueries';
import { approvalWaitingInquiryIds } from './salesApprovalQueue';
import { SALES_PRICED_DONE_STATUSES, parseSalesWhereNow, type SalesWhereNow } from '../domain/salesDashboard';
import {
  LATE_MIN_WALL_MS,
  NEAR_MIN_WALL_MS,
  WALL_PREFILTER_SLACK_MS,
  lateRowFields,
  liveCounters,
  stayWallPrefilter,
  technicalOfficeCounters,
} from './quotationLate/lateReader';

// Shared with the late reader: kept exported from here for the callers that read it from the service.
export { LATE_MIN_WALL_MS };
import { costingDoneRefusalMessage } from '../domain/costingDonePlan';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import {
  CostingDoneChangedError,
  auditCostingDone,
  costingDoneMetadataPatch,
  prepareCostingDone,
  writeCostingDone,
  type PreparedCostingDone,
  type SavedCostingDone,
} from './quotationFlowCostingDone';
import { officeListWhere } from './dashboardStates/officeWork';
import { withSalesState } from './dashboardStates/salesStates';
import { revisionMarksOfOrders } from './salesOrderRevisions/salesOrderRevisionMarks';

export const CONCURRENT_CHANGE_MESSAGE = 'Someone else changed this quotation at the same moment. Try again.';

/**
 * Postgres gave up on one of two steps that met on the same rows (a deadlock, 40P01, or a serialization
 * failure, 40001). Prisma reports it as P2034, or as P2010 with the Postgres code for a raw query.
 */
export function isConcurrentChangeAbort(err: unknown): boolean {
  const e = err as { code?: unknown; meta?: { code?: unknown }; message?: unknown } | null;
  if (!e || typeof e !== 'object') return false;
  if (e.code === 'P2034' || e.code === '40P01' || e.code === '40001') return true;
  if (e.meta && (e.meta.code === '40P01' || e.meta.code === '40001')) return true;
  return typeof e.message === 'string' && /\b40P01\b|deadlock detected/i.test(e.message);
}

type Code = 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID_STATE' | 'VALIDATION_FAILED' | 'REASON_REQUIRED' | 'ASSIGNEE_REQUIRED' | 'UNAUTHORIZED' | 'DB_UNAVAILABLE';

export class QuotationFlowError extends Error {
  constructor(message: string, public readonly code: Code, public readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'QuotationFlowError';
  }
}

/** The database client, or a DB_UNAVAILABLE error (one helper for every quotation-flow service). */
export function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');
  return prisma;
}

export function requireActor(actor: RequestActor): { id: string; roles: FlowActorRoles; name: string } {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot use the Technical Office path.', 'FORBIDDEN');
  return { id: actor.id, roles: flowActorRoles(actor), name: actor.name || actor.email || actor.username || 'Someone' };
}

/**
 * Costing's questions and answers are about prices. Only Sales, Costing and admins read them;
 * the Technical Office, Procurement and Planning see that the step happened, without the text.
 */
const COSTING_TALK_ACTIONS = new Set(['send_to_costing', 'costing_reply', 'costing_complete', 'return_to_costing']);
function seesCostingTalk(roles: FlowActorRoles): boolean {
  return roles.sales || roles.costing || roles.admin;
}
function visibleComment(roles: FlowActorRoles, action: string | null | undefined, comment: string | null | undefined): string | null {
  if (!comment) return null;
  if (action && COSTING_TALK_ACTIONS.has(action) && !seesCostingTalk(roles)) return null;
  return comment;
}

/** Eland (VIP Fast Track) inquiries keep their own flow and never enter the Technical Office path. */
export const VIP_NOT_ON_PATH = 'This is a VIP Fast Track (Eland) inquiry. It keeps its own flow and does not go through the Technical Office path.';
export function isVipInquiry(version: { commercialMetadata: unknown }): boolean {
  return canCalculateInquiry(version);
}

/** The departments whose quotations this viewer may edit: used only to word the read-only banner. */
function viewerDepartments(roles: FlowActorRoles): FlowDepartment[] {
  const out: FlowDepartment[] = [];
  if (roles.sales) out.push('SALES');
  if (roles.technicalOffice) out.push('TECHNICAL_OFFICE');
  if (roles.procurement) out.push('PROCUREMENT');
  if (roles.costing) out.push('COSTING');
  return out;
}

function anyFlowRole(roles: FlowActorRoles) {
  return roles.sales || roles.technicalOffice || roles.procurement || roles.costing || roles.planning;
}

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function pageArgs(input: { page?: unknown; pageSize?: unknown }) {
  const page = Math.max(1, Math.trunc(Number(input.page) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.trunc(Number(input.pageSize) || DEFAULT_PAGE_SIZE)));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

function metadataRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {};
}

export function cairoStartOfToday(now = new Date()): Date {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  return cairoDayStart(today) ?? new Date(`${today}T00:00:00+02:00`);
}

export async function userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const prisma = prismaOrThrow();
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.userAccount.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true, email: true } });
  return new Map(rows.map((r) => [r.id, r.fullName || r.email || r.id]));
}

const ENGINEER_ROLES = TECHNICAL_OFFICE_ROLES;
const SALES_ROLES = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] as const;

async function isActiveTechnicalOfficeUser(userId: string): Promise<boolean> {
  const prisma = prismaOrThrow();
  const n = await prisma.userRole.count({
    where: { userId, role: { code: { in: ENGINEER_ROLES } }, user: { isActive: true, isLocked: false } },
  });
  return n > 0;
}

/** Engineers the manager can assign to, and an engineer can delegate to. */
export async function listTechnicalOfficeEngineers(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees the engineer list.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const team = await sectionHeadTeamOf(actor);
  const rows = await prisma.userAccount.findMany({
    where: { isActive: true, isLocked: false, roles: { some: { role: { code: { in: ENGINEER_ROLES } } } } },
    select: {
      id: true,
      fullName: true,
      email: true,
      roles: { select: { role: { select: { code: true } } } },
      orgTeamMemberships: { where: { isActive: true }, select: { team: { select: { name: true, marketRegion: true, department: { select: { code: true } } } } } },
    },
    orderBy: { fullName: 'asc' },
  });
  const regions = who.roles.admin ? [] : await technicalOfficeRegionsOf(who.id);
  // A regional person picks among the people who can work their regions.
  const usable = rows.filter((r) => {
    const theirs = r.orgTeamMemberships.filter((m) => m.team.department.code === 'TECHNICAL_OFFICE' && m.team.marketRegion).map((m) => m.team.marketRegion!);
    // A Section Head gets everybody, each marked inMyTeam or not.
    return team !== undefined || !regions.length || !theirs.length || theirs.some((x) => regions.includes(x));
  });
  return usable.map((r) => {
    const own = r.orgTeamMemberships.find((m) => m.team.department.code === 'TECHNICAL_OFFICE')?.team;
    return {
      id: r.id,
      name: r.fullName || r.email,
      isManager: r.roles.some((x) => x.role.code === 'TECHNICAL_OFFICE_MANAGER'),
      teamName: own?.name ?? null,
      marketRegion: own?.marketRegion ?? null,
      /** For a Section Head only: whether they may assign to this person (the own team). */
      ...(team === undefined ? {} : { inMyTeam: Boolean(team?.memberUserIds.includes(r.id)) }),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Loading a version and its path

export async function loadVersion(inquiryId: string) {
  const prisma = prismaOrThrow();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      inquiryGroupKey: true,
      versionNo: true,
      isCurrent: true,
      status: true,
      customerName: true,
      projectName: true,
      customerReference: true,
      marketRegion: true,
      priority: true,
      createdAt: true,
      createdBy: true,
      customerId: true,
      salesAssigneeUserId: true,
      commercialMetadata: true,
      quotationFlow: true,
    },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  return inquiry;
}

type LoadedVersion = Awaited<ReturnType<typeof loadVersion>>;

/** The quotation's Sales owners (rules in src/domain/quotationSalesOwner.ts), read over all its versions. */
export async function salesOwnersOf(version: Pick<LoadedVersion, 'id' | 'inquiryGroupKey' | 'inquiryNumber' | 'customerId'>) {
  const prisma = prismaOrThrow();
  const group = version.inquiryGroupKey || version.inquiryNumber;
  // Only this customer's rows: another customer's inquiry that shares an old key is not a version.
  const family = await prisma.commercialInquiry.findMany({
    where: { OR: [{ inquiryGroupKey: group, customerId: version.customerId }, { id: version.id }] },
    select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true },
  });
  return loadQuotationSalesOwners(prisma, family);
}

/**
 * Whether the actor is the quotation's Sales owner, for the send to the Technical Office and the region and
 * priority before it (item 0). Asked only of Sales users who are not administrators; undefined for everyone else
 * (the rule does not apply to them).
 */
async function salesOwnerForSend(version: LoadedVersion, who: { id: string; roles: FlowActorRoles }): Promise<boolean | undefined> {
  if (!who.roles.sales || who.roles.admin) return undefined;
  return (await salesOwnersOf(version)).ownerUserIds.includes(who.id);
}

export function stateOf(version: LoadedVersion): FlowState {
  const f = version.quotationFlow;
  if (!f) return { stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, lastHolderUserId: null, roundNo: 0 };
  return {
    stage: f.stage as FlowStage,
    toStatus: f.toStatus as FlowToStatus,
    holderUserId: f.holderUserId,
    lastHolderUserId: f.lastHolderUserId,
    roundNo: f.roundNo,
  };
}

/** The engineer who held the earlier round (this version or an earlier one), if still in the Technical Office. */
async function previousEngineer(version: LoadedVersion): Promise<string | null> {
  const prisma = prismaOrThrow();
  let candidate = version.quotationFlow?.lastHolderUserId ?? null;
  // A version already sent goes by its own round only: given back to the box, it goes back to the box.
  if (!candidate && !version.quotationFlow?.sentToTechnicalOfficeAt && version.inquiryGroupKey) {
    // The latest earlier version that went to the Technical Office decides, even when nobody is remembered
    // there (it was given back to the box): an older version's engineer is not picked up past it.
    const earlier = await prisma.quotationFlow.findFirst({
      where: { inquiryGroupKey: version.inquiryGroupKey, inquiryId: { not: version.id }, sentToTechnicalOfficeAt: { not: null } },
      orderBy: { versionNo: 'desc' },
      select: { lastHolderUserId: true },
    });
    candidate = earlier?.lastHolderUserId ?? null;
  }
  if (!candidate) return null;
  return (await isActiveTechnicalOfficeUser(candidate)) ? candidate : null;
}

/**
 * Lines Release must wait for: a new cable built on the line, only while Administration has quotations wait for the
 * Cable Master (or when the line has not taken its number yet), or a line whose material number is a Cable Master cable that is not approved (waiting for approval, rejected, or any
 * state other than approved / imported), however it got onto the line. `db` is the transaction when Release
 * checks under its lock.
 */
export async function linesWithNewCableAwaitingApproval(
  inquiryId: string,
  db: Pick<Prisma.TransactionClient, 'commercialInquiry' | 'commercialInquiryLine' | 'cableMaster'> = prismaOrThrow()
): Promise<Array<{ lineNumber: number; materialNumber: string; approvalStatus: string; onLine: boolean }>> {
  const lines = await db.commercialInquiryLine.findMany({
    where: { inquiryId },
    orderBy: { lineNumber: 'asc' },
    select: { id: true, lineNumber: true, materialNumber: true, configurationPayload: true },
  });
  const ownHere = await linesWithOwnPendingCable(db, inquiryId, lines);
  const waits = ownHere.size > 0 && (await quotationWaitsForMaster());
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
  const notQuotable = new Map(
    (materials.length
      ? await db.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: { materialNumber: true, approvalStatus: true } })
      : []
    )
      .filter((c) => !isQuotableCableApproval(c.approvalStatus))
      .map((c) => [c.materialNumber, c.approvalStatus] as const)
  );
  return lines.flatMap((l): Array<{ lineNumber: number; materialNumber: string; approvalStatus: string; onLine: boolean }> => {
    if (l.materialNumber) {
      const status = ownHere.has(l.id) && !waits ? undefined : notQuotable.get(l.materialNumber);
      // A cable built here waits only when Administration says so, and then for the manager.
      return status ? [{ lineNumber: l.lineNumber, materialNumber: l.materialNumber, approvalStatus: status, onLine: !ownHere.has(l.id) }] : [];
    }
    const pending = lineNewCablePending(l.configurationPayload);
    return pending
      ? [{ lineNumber: l.lineNumber, materialNumber: pending.materialNumber, approvalStatus: 'PENDING_TO_APPROVAL', onLine: false }]
      : [];
  });
}

/**
 * A new cable built on the line (no material number yet) waits for the manager, who approves it from that line.
 * A line that already carries the number of a cable that is not approved (set by a Sales PATCH or the V2
 * configuration save) has nothing the manager can approve there: the engineer chooses an approved cable instead.
 */
function unapprovedCablesError(waiting: Array<{ lineNumber: number; materialNumber: string; onLine: boolean }>): QuotationFlowError {
  const reasons = waiting.map((w) =>
    w.onLine
      ? `Line ${w.lineNumber}: cable ${w.materialNumber} is not approved in the Cable Master; choose an approved cable.`
      : newCableAwaitingApprovalMessage(w.lineNumber, w.materialNumber)
  );
  const message = waiting.some((w) => !w.onLine) ? `${reasons.join(' ')} Release after the manager approves it.` : reasons.join(' ');
  return new QuotationFlowError(message, 'VALIDATION_FAILED', {
    linesAwaitingCableApproval: waiting.map((w) => w.lineNumber),
  });
}

/**
 * The version goes back to Costing: its draft offer is removed, because its lines, lengths and price describe the old
 * costing (the Technical Office may change the cables or the drums meanwhile). Sales creates it again after Costing done,
 * with the margin and discount it had. An issued offer, one the customer or Sales committed to, or one with documents made
 * from it is not touched: copy it to a new version.
 */
async function removeDraftOfferForNewCosting(tx: Prisma.TransactionClient, inquiryId: string): Promise<RemovedDraftOffer | null> {
  await tx.$queryRaw`SELECT id FROM "CommercialQuotation" WHERE "inquiryId" = ${inquiryId} ORDER BY id FOR UPDATE`;
  const offers = await tx.commercialQuotation.findMany({ where: { inquiryId, isCurrent: true }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
  // Also an offer issued earlier and then revised: the customer has it, and the revised draft points to it.
  const issued = await tx.commercialQuotation.count({ where: { inquiryId, issuedAt: { not: null } } });
  const ids = offers.map((o) => o.id);
  const documents = ids.length ? await tx.financialOfferSnapshot.count({ where: { hostQuotationId: { in: ids } } }) : 0;
  if (issued > 0 || documents > 0 || offers.some((o) => o.commercialApprovalStatus === 'APPROVED')) {
    throw new QuotationFlowError('This offer is already issued or approved. Copy it to a new version to cost it again.', 'INVALID_STATE');
  }
  const [draft] = offers;
  await tx.commercialQuotation.deleteMany({ where: { id: { in: ids } } });
  if (!draft) return null;
  return {
    terms: keepSalesPriceTerms(draft),
    audit: { quotationNumber: draft.quotationNumber, versionNo: draft.versionNo, sellingPrice: draft.sellingPrice?.toString() ?? null, currency: draft.currency, approvedBy: draft.quotationApprovedBy },
    id: draft.id,
  };
}

interface RemovedDraftOffer {
  id: string;
  terms: KeptSalesPriceTerms;
  /** What the audit log keeps of the removed draft. */
  audit: Record<string, string | number | null>;
}

/** "Line 2: The cable has no BOM." for every line Costing done saved with an alarm; null when none has one. */
async function missingCostDataText(inquiryId: string): Promise<string | null> {
  const lines = await prismaOrThrow().commercialInquiryLine.findMany({ where: { inquiryId }, orderBy: { lineNumber: 'asc' }, select: { lineNumber: true, alarmCodes: true } });
  const named = lines.flatMap((l) => {
    const codes = asAlarmCodeArray(l.alarmCodes);
    return codes.length ? [`Line ${l.lineNumber}: ${codes.map(pricingAlarmLabel).join(' ')}`] : [];
  });
  return named.length ? named.join(' ') : null;
}

/** Release needs at least one cable, and on every line a chosen cable and saved drums no longer than production makes (Costing done refuses the rest). */
async function assertLinesReadyForCosting(db: Prisma.TransactionClient, version: { id: string; commercialMetadata: unknown }): Promise<void> {
  const lines = await db.commercialInquiryLine.findMany({ where: { inquiryId: version.id }, orderBy: { lineNumber: 'asc' }, select: { id: true, lineNumber: true, materialNumber: true, drumSchedule: true, configurationPayload: true, cableDescription: true } });
  if (lines.length === 0) throw new QuotationFlowError('Add at least one cable before you release.', 'VALIDATION_FAILED');
  // Only a V2 configuration quotation is costed from the drums (as Costing done).
  if (!isV2InquiryMetadata(version.commercialMetadata)) return;
  const limits = await loadProductionLimits(db, lines);
  const missing = linesNotReadyForCosting(
    lines.map((l) => {
      const { rows } = technicalDrumRows(l.drumSchedule, { plusPercent: 0, minusPercent: 0 });
      return { lineNumber: l.lineNumber, materialNumber: l.materialNumber, drumRows: rows.length, cuttingLengthsM: rows.map((r) => r.cuttingLengthM), productionLimitM: limits.get(l.id) ?? null };
    })
  );
  if (missing) throw new QuotationFlowError(missing, 'VALIDATION_FAILED');
}

/** Lines still missing a technical offer: neither an engineer's upload nor an approved TDS of the line's cable version. */
export async function linesMissingEngineerTechnicalOffer(inquiryId: string, db?: Prisma.TransactionClient): Promise<number[]> {
  const client = db ?? prismaOrThrow();
  const lines = await client.commercialInquiryLine.findMany({
    where: { inquiryId },
    orderBy: { lineNumber: 'asc' },
    select: { id: true, lineNumber: true, materialNumber: true, cableVersionId: true, attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { source: true } } },
  });
  const approved = await approvedTdsOfLines(client, lines);
  return lines
    .filter((l) => !lineHasEngineerTechnicalOffer(l.attachments.map((a) => ({ kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: a.source })), Boolean(approved.get(l.id)?.tds)))
    .map((l) => l.lineNumber);
}

/**
 * A new version keeps the technical offer files the engineer uploaded for the same cable on the same line
 * of the version before, so an update round does not ask for every file again. The engineer can replace them.
 */
async function carryTechnicalOffersFromPreviousVersion(tx: Prisma.TransactionClient, version: LoadedVersion, actorId: string) {
  if (!version.inquiryGroupKey || version.versionNo <= 1) return;
  const previous = await tx.commercialInquiry.findFirst({
    where: { inquiryGroupKey: version.inquiryGroupKey, versionNo: { lt: version.versionNo } },
    orderBy: { versionNo: 'desc' },
    select: {
      lines: {
        select: {
          lineNumber: true,
          materialNumber: true,
          cableVersionId: true,
          // Ids only: the file bytes are read just for the lines that match.
          attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: 'MANUAL_UPLOAD' }, select: { id: true } },
        },
        orderBy: { lineNumber: 'asc' },
      },
    },
  });
  if (!previous) return;
  const lines = await tx.commercialInquiryLine.findMany({
    where: { inquiryId: version.id },
    select: { id: true, lineNumber: true, materialNumber: true, cableVersionId: true, attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { id: true, source: true } } },
    orderBy: { lineNumber: 'asc' },
  });
  // Only the same Cable Master cable keeps its file: same line first, then (after a reorder) the first
  // unused earlier line with that material. A free-text cable has no material number to prove it is the
  // same cable, so the engineer uploads its file again.
  const pairs = pairLinesWithPreviousVersion(previous.lines, lines);
  for (const line of lines) {
    // R13-14.3: an approved TDS already on the line gives way to the engineer's file of the version before only when that line used the
    // same cable version (a missing version counts as different).
    // The sheet the system makes for a line without a file (pricing the new version does that) always gives way.
    if (line.attachments.some((a) => a.source !== ATTACHMENT_SOURCE_APPROVED_CABLE_TDS && a.source !== 'SYSTEM_TDS')) continue;
    const match = pairs.get(line.id);
    // 3F question 2: the file of another version of the cable is not the TDS of this line.
    if (match?.cableVersionId && line.cableVersionId && match.cableVersionId !== line.cableVersionId) continue;
    const fileId = match?.attachments[0]?.id;
    if (!fileId) continue;
    if (line.attachments.some((a) => a.source === ATTACHMENT_SOURCE_APPROVED_CABLE_TDS) && !(line.cableVersionId && match.cableVersionId === line.cableVersionId)) continue;
    const file = await tx.commercialInquiryLineAttachment.findUnique({ where: { id: fileId } });
    if (!file) continue;
    if (line.attachments.length > 0) await tx.commercialInquiryLineAttachment.deleteMany({ where: { id: { in: line.attachments.map((a) => a.id) } } });
    await tx.commercialInquiryLineAttachment.create({
      data: {
        inquiryLineId: line.id,
        kind: file.kind,
        fileName: file.fileName,
        mimeType: file.mimeType,
        byteSize: file.byteSize,
        content: file.content,
        storedFileId: file.storedFileId,
        source: 'MANUAL_UPLOAD',
        uploadedBy: file.uploadedBy || actorId,
        pageFrom: file.pageFrom,
        pageTo: file.pageTo,
      },
    });
  }
}

function lockMetaFor(inquiryId: string, next: FlowState, sentOnce: boolean): FlowLockMeta {
  return { inquiryId, stage: next.stage, toStatus: next.toStatus, holderUserId: next.holderUserId, sentOnce };
}

// ---------------------------------------------------------------------------------------------
// Steps

export interface FlowActionRequest {
  action: unknown;
  comment?: unknown;
  targetUserId?: unknown;
  answer?: unknown;
  /** reject: the code of the listed reason. */
  rejectReasonCode?: unknown;
  marketRegion?: unknown;
  priority?: unknown;
}

/** Costing still holds the quotation, read again under the caller's lock on its row. */
export async function assertStillWithCosting(tx: Prisma.TransactionClient, inquiryId: string): Promise<void> {
  const flow = await tx.quotationFlow.findUnique({ where: { inquiryId }, select: { stage: true } });
  if (flow?.stage !== 'COSTING') throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
}

function departmentOfAction(action: FlowAction): string {
  if (action === 'send_to_technical_office' || action === 'send_to_costing' || action === 'return_to_costing') return 'SALES';
  if (action === 'procurement_reply') return 'PROCUREMENT';
  if (action === 'costing_reply' || action === 'costing_complete' || action === 'costing_return_to_technical_office') return 'COSTING';
  return 'TECHNICAL_OFFICE';
}

/** A quotation that was never on the path joins it only as a draft: one already quoted before the path stays where it is. */
export function canJoinPath(version: { quotationFlow: unknown; status: string; commercialMetadata: unknown }): boolean {
  return Boolean(version.quotationFlow) || version.status === 'DRAFT' || Boolean(metadataRecord(version.commercialMetadata)[FLOW_LOCK_META_KEY]);
}

/**
 * Why this user may not change the Sales owner of this version, or null when they may. The Sales quotation page
 * shows Change owner only when this is null, and the server refuses the change with the same reason.
 */
export function salesOwnerChangeRefusal(
  version: { quotationFlow: unknown; status: string; commercialMetadata: unknown },
  actor: RequestActor,
  /** A Supervisor of a Sales team: the section head names owners as the manager does. */
  sectionHead = false
): { message: string; code: Code } | null {
  if (!canChangeSalesOwner(actor) && !sectionHead) return { message: CHANGE_SALES_OWNER_MANAGER_ONLY, code: 'FORBIDDEN' };
  if (isVipInquiry(version)) return { message: VIP_NOT_ON_PATH, code: 'INVALID_STATE' };
  if (version.status === 'CANCELLED' || version.status === 'CLOSED') {
    return { message: `This quotation is ${version.status.toLowerCase()}.`, code: 'INVALID_STATE' };
  }
  if (!canJoinPath(version)) return { message: 'This quotation is not on the Sales path, so it has no Sales owner to change.', code: 'INVALID_STATE' };
  return null;
}

export async function isSalesSectionHead(actor: RequestActor): Promise<boolean> {
  if (!actor.id || !isSalesRepresentative(actor)) return false;
  return (await prismaOrThrow().orgTeamMember.count({ where: { userId: actor.id, isActive: true, position: 'SUPERVISOR', team: { isActive: true, department: { code: 'SALES' } } } })) > 0;
}

export async function runQuotationFlowAction(inquiryId: string, request: FlowActionRequest, actor: RequestActor) {
  const who = requireActor(actor);
  if (!isFlowAction(request.action)) throw new QuotationFlowError('Unknown step.', 'VALIDATION_FAILED');
  const action = request.action;
  const prisma = prismaOrThrow();
  const version = await loadVersion(inquiryId);
  if (!version.isCurrent) {
    throw new QuotationFlowError(`V${version.versionNo} is an earlier version. Open the current version.`, 'INVALID_STATE');
  }
  if (version.status === 'CANCELLED' || version.status === 'CLOSED') {
    throw new QuotationFlowError(`This quotation is ${version.status.toLowerCase()}.`, 'INVALID_STATE');
  }
  if (isVipInquiry(version)) throw new QuotationFlowError(VIP_NOT_ON_PATH, 'INVALID_STATE');
  if (!canJoinPath(version)) {
    throw new QuotationFlowError('Only a draft quotation can be sent. Copy it to a new version to send it.', 'INVALID_STATE');
  }
  const comment = typeof request.comment === 'string' ? request.comment.trim() : '';
  const targetUserId = typeof request.targetUserId === 'string' && request.targetUserId.trim() ? request.targetUserId.trim() : null;
  const answer = request.answer === 'AVAILABLE' || request.answer === 'NOT_AVAILABLE' ? request.answer : null;

  let region = version.marketRegion;
  let priority = version.priority;
  if (action === 'send_to_technical_office') {
    // Sales picks the region and the priority; the Technical Office works by what Sales set.
    // Once this version was sent, they are fixed: changing them means a new version.
    const alreadySent = Boolean(version.quotationFlow?.sentToTechnicalOfficeAt);
    if (request.marketRegion !== undefined && request.marketRegion !== null && request.marketRegion !== '') {
      if (!isMarketRegion(request.marketRegion)) throw new QuotationFlowError('Choose Local, Export Europe or Export Africa.', 'VALIDATION_FAILED');
      if (alreadySent && request.marketRegion !== version.marketRegion) {
        throw new QuotationFlowError('This version was already sent, so its region is fixed. Copy it to a new version to change it.', 'INVALID_STATE');
      }
      region = request.marketRegion;
    }
    if (request.priority !== undefined && request.priority !== null && request.priority !== '') {
      if (!isPriority(request.priority)) throw new QuotationFlowError('Choose Normal or Urgent.', 'VALIDATION_FAILED');
      if (alreadySent && request.priority !== version.priority) {
        throw new QuotationFlowError('This version was already sent, so its priority is fixed. Copy it to a new version to change it.', 'INVALID_STATE');
      }
      priority = request.priority;
    }
    if (!region) throw new QuotationFlowError('Choose the market region before sending to the Technical Office.', 'VALIDATION_FAILED');
    // Sales sends the customer's request; the Technical Office adds the cables from it, so a cable line never stands in for the
    // file. A version that comes back is fixed for Sales (no file can be added), so sending it again asks for nothing new.
    if (!alreadySent) {
      const missing = requestMissingForTechnicalOffice({
        commercialMetadata: version.commercialMetadata,
        lineCount: await prisma.commercialInquiryLine.count({ where: { inquiryId: version.id } }),
        requestFileCount: await countRequestFiles(prisma, version.id),
      });
      if (missing) throw new QuotationFlowError(missing, 'VALIDATION_FAILED');
    }
  }
  // Read with every step, never from the screen: the mark and the team are the database's.
  const sectionHead = action === 'assign' ? await sectionHeadTeamOf(actor) : undefined;
  if ((action === 'assign' || action === 'delegate') && targetUserId && !(await isActiveTechnicalOfficeUser(targetUserId))) {
    throw new QuotationFlowError('That person is not an active Technical Office engineer.', 'VALIDATION_FAILED');
  }
  // A Section Head has the stricter rule of the own team, with its own words (sectionHeadAssignRefusal below).
  if ((action === 'assign' || action === 'delegate') && targetUserId && version.marketRegion && !sectionHead) {
    // The administrator, and someone of the whole office, may give work across regions; a regional person stays inside theirs.
    const mine = who.roles.admin ? [] : await technicalOfficeRegionsOf(who.id);
    const theirs = await technicalOfficeRegionsOf(targetUserId);
    if (mine.length && theirs.length && !theirs.includes(version.marketRegion)) throw new QuotationFlowError('That engineer works for another market region.', 'VALIDATION_FAILED');
  }
  // Reject: the role is checked by the transition below; the reason is checked against the Admin-kept list here,
  // only for someone who may reject, so a refused user learns nothing about the list.
  let rejectReason: Awaited<ReturnType<typeof resolveRejectReason>> | null = null;
  if (action === 'reject' && who.roles.technicalOfficeManagerRole) {
    rejectReason = await resolveRejectReason(request.rejectReasonCode, comment);
  }

  const state = stateOf(version);
  let transition;
  try {
    transition = planFlowTransition(state, {
      action,
      actorUserId: who.id,
      roles: who.roles,
      comment,
      targetUserId,
      answer,
      rejectReasonCode: rejectReason?.code ?? (typeof request.rejectReasonCode === 'string' ? request.rejectReasonCode : null),
      previousEngineerId: action === 'send_to_technical_office' ? await previousEngineer(version) : null,
      salesOwner: action === 'send_to_technical_office' ? await salesOwnerForSend(version, who) : undefined,
      sectionHeadRefusal: sectionHead === undefined ? undefined : sectionHeadAssignRefusal(sectionHead, { holderUserId: state.holderUserId, marketRegion: version.marketRegion }, targetUserId),
    });
  } catch (err) {
    if (err instanceof FlowRuleError) throw new QuotationFlowError(err.message, err.code);
    throw err;
  }

  // It removes the offer's price, so it follows the rule of Price: the quotation's Sales owner or a Sales manager.
  if (action === 'return_to_costing') {
    const refused = await salesOfferOwnerRefusalFor(version, actor, 'RETURN_TO_COSTING');
    if (refused) throw new QuotationFlowError(refused, 'FORBIDDEN');
  }

  // A technical offer (TDS) is optional (owner decision, 24 Dec): a cable without one is released and named in the audit.
  let releasedWithoutTds: number[] = [];
  if (action === 'release') {
    // A new cable built on the quotation is released only once the Technical Office manager approved it (checked
    // here for the first message, and again under the lock below).
    const waiting = await linesWithNewCableAwaitingApproval(version.id);
    if (waiting.length > 0) throw unapprovedCablesError(waiting);
    // Sales may send files only, so the cables may not be there yet. After the check above, whose reason says more.
    await assertLinesReadyForCosting(prisma, version);
  }

  // Costing done builds the V2 cutting and drum plans of every cable from the Technical Office's Cutting & Drums,
  // and costs each cable on them (LOCKED V2 costing calculation). Everything is checked and computed first; a cable
  // that cannot be costed refuses the step and nothing is written.
  let costingDone: PreparedCostingDone | null = null;
  let costingDoneSaved: SavedCostingDone = new Map();
  let removedDraft: RemovedDraftOffer | null = null;
  // Only a V2 configuration quotation is priced from V2 plans; a Version A quotation keeps its own contract.
  if (action === 'costing_complete' && isV2InquiryMetadata(version.commercialMetadata)) {
    const outcome = await prepareCostingDone({ id: version.id, inquiryNumber: version.inquiryNumber }, actor);
    if ('refusals' in outcome) {
      throw new QuotationFlowError(costingDoneRefusalMessage(outcome.refusals), 'INVALID_STATE', { lines: outcome.refusals });
    }
    costingDone = outcome.prepared;
  }

  const next = transition.next;
  const now = new Date();
  const sentOnce = action === 'send_to_technical_office' || (version.quotationFlow?.sentToTechnicalOfficeAt ?? null) !== null;

  await prisma.$transaction(async (tx) => {
    // Lock the quotation's row first, as Change owner and a Sales assignment do (they lock the inquiry family
    // before the path rows): taking the rows in the same order makes a concurrent step wait instead of deadlock.
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
    if (action === 'release') {
      // Under the lock a new-cable save or approval of this quotation also takes: what is released is what was checked.
      const waitingNow = await linesWithNewCableAwaitingApproval(version.id, tx);
      if (waitingNow.length > 0) throw unapprovedCablesError(waitingNow);
      await assertLinesReadyForCosting(tx, version);
      releasedWithoutTds = await linesMissingEngineerTechnicalOffer(version.id, tx);
    }
    // Back to Costing: the offer is made again on the new cost; an issued offer is final.
    removedDraft = action === 'return_to_costing' ? await removeDraftOfferForNewCosting(tx, version.id) : null;
    const keptTerms = removedDraft?.terms;
    let flowId = version.quotationFlow?.id;
    if (!flowId) {
      // Two first steps at the same moment (a double click on Send): the second one finds the row
      // the first made and then loses the conditional update below with a clear message.
      const created = await tx.quotationFlow.upsert({
        where: { inquiryId: version.id },
        update: {},
        create: {
          inquiryId: version.id,
          inquiryGroupKey: version.inquiryGroupKey,
          versionNo: version.versionNo,
          // A Sales user who sends is the owner; anyone else (an administrator's override) keeps the owner named.
          salesUserId: who.roles.sales ? who.id : readSalesOwnerChange(version.commercialMetadata)?.userId ?? version.salesAssigneeUserId,
          roundNo: state.roundNo ?? 0,
          lastHolderUserId: state.lastHolderUserId ?? null,
        },
        select: { id: true },
      });
      flowId = created.id;
    }
    // One conditional update: if someone else changed the path since we read it, nothing is written.
    const updated = await tx.quotationFlow.updateMany({
      where: {
        id: flowId,
        stage: state.stage,
        toStatus: state.toStatus,
        holderUserId: state.holderUserId,
      },
      data: {
        stage: next.stage,
        toStatus: next.toStatus,
        holderUserId: next.holderUserId,
        lastHolderUserId: next.lastHolderUserId ?? null,
        roundNo: next.roundNo ?? state.roundNo ?? 0,
        stageEnteredAt: next.stage !== state.stage || transition.startsRound ? now : undefined,
        lastAction: action,
        lastComment: comment || null,
        lastActionAt: now,
        ...(action === 'send_to_technical_office' ? { sentToTechnicalOfficeAt: now, ...(who.roles.sales ? { salesUserId: who.id } : {}) } : {}),
        ...(action === 'take' ? { takenAt: now } : {}),
        ...(action === 'assign' ? { assignedByUserId: who.id, takenAt: now } : {}),
        ...(action === 'delegate' ? { assignedByUserId: who.id } : {}),
        ...(action === 'release' ? { releasedAt: now } : {}),
      },
    });
    if (updated.count !== 1) {
      throw new QuotationFlowError(
        action === 'take' ? 'Someone already took this quotation. Refresh the box.' : 'This quotation was changed by someone else. Refresh and try again.',
        'CONFLICT'
      );
    }
    // A rejected quotation is closed, so nobody is asked to decide its Urgent request any more.
    if (action === 'reject') {
      await tx.inquiryUrgentRequest.updateMany({
        where: { inquiryId: version.id, status: 'PENDING' },
        data: { status: 'REJECTED', decidedByUserId: who.id, decidedAt: now, rejectionReason: 'The Technical Office rejected the quotation.' },
      });
    }
    // R13-14.3: the released quotation keeps the approved TDS files of this moment.
    if (action === 'release') await attachApprovedTdsAtRelease(tx, version.id);
    // Under the lock, after the step is won: the plans and costings are written in the same transaction as the step.
    if (costingDone) costingDoneSaved = await writeCostingDone(tx, costingDone, actor);
    await tx.quotationFlowEvent.create({
      data: {
        flowId,
        inquiryId: version.id,
        inquiryGroupKey: version.inquiryGroupKey,
        versionNo: version.versionNo,
        action,
        department: departmentOfAction(action),
        fromStage: state.stage,
        toStage: next.stage,
        fromStatus: state.toStatus,
        toStatus: next.toStatus,
        actorUserId: who.id,
        actorName: who.name,
        targetUserId: action === 'assign' || action === 'delegate' ? targetUserId : next.holderUserId !== state.holderUserId ? next.holderUserId : null,
        // Who held it before this step: Release to box, Reassign, and Costing's return keep them in the history.
        fromUserId: state.holderUserId ?? (action === 'costing_return_to_technical_office' ? state.lastHolderUserId ?? null : null),
        comment: comment || null,
        answer,
        rejectReasonCode: rejectReason?.code ?? null,
      },
    });
    // Change only the lock key, on the metadata as it is now (read under the row lock taken above), so nothing
    // another screen saved since this step started is lost.
    const fresh = await tx.commercialInquiry.findUnique({ where: { id: version.id }, select: { commercialMetadata: true } });
    const metadata = metadataRecord(fresh?.commercialMetadata);
    if (costingDone) Object.assign(metadata, costingDoneMetadataPatch(costingDone, metadata));
    // D4: Costing's work is kept when the Technical Office takes the quotation back, and marked stale until Costing re-costs.
    if (action === 'costing_return_to_technical_office') metadata[FLOW_COSTING_STALE_META_KEY] = { at: now.toISOString(), byUserId: who.id };
    if (action === 'costing_complete') delete metadata[FLOW_COSTING_STALE_META_KEY];
    // A freight kept from an earlier version is dropped when a shipment study gives this one its own: never both.
    if (action === 'costing_complete' && metadata[QUOTATION_FREIGHT_META_KEY] && (await tx.shipmentCostSnapshot.count({ where: { inquiryId: version.id } })) > 0) delete metadata[QUOTATION_FREIGHT_META_KEY];
    if (keptTerms) metadata[KEPT_SALES_PRICE_TERMS_KEY] = keptTerms;
    metadata[FLOW_LOCK_META_KEY] = lockMetaFor(version.id, next, sentOnce);
    await tx.commercialInquiry.update({
      where: { id: version.id },
      data: {
        commercialMetadata: metadata as Prisma.InputJsonValue,
        ...(action === 'send_to_technical_office' ? { marketRegion: region as QuotationMarketRegion, priority: priority as QuotationPriority } : {}),
      },
    });
    if (action === 'send_to_technical_office') await carryTechnicalOffersFromPreviousVersion(tx, version, who.id);
    return { flowId };
  }, costingDone ? { maxWait: 10_000, timeout: 60_000 } : undefined).catch((err: unknown) => {
    if (err instanceof CostingDoneChangedError) throw new QuotationFlowError(err.message, 'CONFLICT');
    // Postgres gave up one of two transactions waiting for each other (40P01, Prisma P2034): try again.
    if (isConcurrentChangeAbort(err)) throw new QuotationFlowError(CONCURRENT_CHANGE_MESSAGE, 'CONFLICT');
    if ((err as { code?: string })?.code === 'P2002') {
      throw new QuotationFlowError('This quotation was changed by someone else. Refresh and try again.', 'CONFLICT');
    }
    throw err;
  });

  if (costingDone) await auditCostingDone(costingDone, costingDoneSaved, actor);
  const removed = removedDraft as RemovedDraftOffer | null;
  if (removed) {
    await appendServerAudit({
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'CommercialQuotation',
      entityId: removed.id,
      action: 'DELETE',
      oldValue: removed.audit,
      message: `Removed the draft offer of ${version.inquiryNumber}: Sales sent the quotation back to Costing`,
    });
  }
  if (releasedWithoutTds.length > 0) {
    // Same audit trail the Technical Office page reads (entity QuotationTechnical); a missing line never undoes the release.
    await prisma.auditEvent
      .create({
        data: {
          actorId: actor.id ?? null,
          actorName: actor.name || actor.email || null,
          entity: 'QuotationTechnical',
          entityId: version.id,
          action: 'RELEASED_WITHOUT_TDS',
          message: `Released without the technical offer (TDS) on line ${releasedWithoutTds.join(', ')}.`,
        },
      })
      .catch(() => undefined);
  }

  // The release notice says how many drums and containers the Technical Office handed over.
  // A failure to count never stops the release, which is already saved.
  const technicalSummary = action === 'release' ? await getQuotationTechnicalSummary(version.id).catch(() => null) : null;
  // The Costing done notice names the cables costed with something missing (no BOM, no price).
  const missingData = costingDone ? await missingCostDataText(version.id).catch(() => null) : null;

  await notifyQuotationFlow({
    action,
    inquiryId: version.id,
    inquiryNumber: displayInquiryNumber(version),
    versionNo: version.versionNo,
    customerName: version.customerName,
    actorUserId: who.id,
    actorName: who.name,
    comment,
    answer,
    priority: priority as QuotationPriority,
    marketRegion: region as QuotationMarketRegion | null,
    salesUserId: (version.quotationFlow?.salesUserId ?? (who.roles.sales ? who.id : null)) || version.salesAssigneeUserId,
    holderUserId: next.holderUserId,
    previousHolderUserId: state.holderUserId,
    lastHolderUserId: state.lastHolderUserId ?? null,
    targetUserId,
    rejectReasonLabel: rejectReason?.label ?? null,
    technicalSummary,
    missingData,
  });

  return getQuotationFlow(version.id, actor);
}

// ---------------------------------------------------------------------------------------------
// Reading the path (tracker)

/**
 * Work emails for the tracker: one per step's actor, and the creator's when the stored creator name
 * matches exactly one active account (the version keeps only a name).
 */
async function trackerContacts(actorIds: Array<string | null | undefined>, createdBy: string | null) {
  const prisma = prismaOrThrow();
  const ids = [...new Set(actorIds.filter((v): v is string => Boolean(v)))];
  const [actors, creators] = await Promise.all([
    ids.length ? prisma.userAccount.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } }) : Promise.resolve([]),
    createdBy
      ? prisma.userAccount.findMany({ where: { userType: 'internal', OR: [{ fullName: createdBy }, { email: createdBy }] }, select: { email: true }, take: 2 })
      : Promise.resolve([]),
  ]);
  return {
    emails: new Map(actors.map((a) => [a.id, a.email] as const)),
    creatorEmail: creators.length === 1 ? creators[0].email : null,
  };
}

async function openReturnRequestOf(inquiryId: string, owner: string | null, mine: readonly string[]): Promise<{ reason: string } | null> {
  if (!owner || !mine.includes(owner)) return null;
  return prismaOrThrow().quotationReturnRequest.findFirst({ where: { inquiryId, status: 'OPEN', toDepartment: owner }, select: { reason: true }, orderBy: { createdAt: 'desc' } });
}

export async function getQuotationFlow(inquiryId: string, actor: RequestActor) {
  const who = requireActor(actor);
  if (!anyFlowRole(who.roles)) throw new QuotationFlowError('Your role does not take part in the quotation path.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const version = await loadVersion(inquiryId);
  const state = stateOf(version);
  const groupWhere = version.inquiryGroupKey ? { inquiryGroupKey: version.inquiryGroupKey } : { inquiryId: version.id };
  const [events, versions] = await Promise.all([
    prisma.quotationFlowEvent.findMany({ where: groupWhere, orderBy: { createdAt: 'asc' } }),
    version.inquiryGroupKey
      ? prisma.commercialInquiry.findMany({
          where: { inquiryGroupKey: version.inquiryGroupKey },
          orderBy: [{ versionNo: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            inquiryNumber: true,
            commercialMetadata: true,
            versionNo: true,
            isCurrent: true,
            status: true,
            salesAssigneeUserId: true,
            createdAt: true,
            createdBy: true,
            quotationFlow: { select: { stage: true, toStatus: true } },
          },
        })
      : Promise.resolve([]),
  ]);
  // The big counter starts at the first version (the versions come newest first).
  const first = versions.length ? versions[versions.length - 1] : null;
  const createdAt = first ? first.createdAt : version.createdAt;
  const createdBy = (first ? first.createdBy : version.createdBy) || null;
  const [names, contacts, technicalSummary] = await Promise.all([
    userNames([state.holderUserId, state.lastHolderUserId, version.quotationFlow?.salesUserId, ...events.map((e) => e.targetUserId), ...events.map((e) => e.fromUserId)]),
    trackerContacts(events.map((e) => e.actorUserId), createdBy),
    getQuotationTechnicalSummary(version.id).catch(() => null),
  ]);
  const detailNow = new Date();
  const counters = computeFlowCounters({ createdAt, events, now: detailNow });
  // R13 step 6L: "late now" for the page's Late tag is lateState's answer (the round counter above stays "x of 3").
  const live = lateState({ createdAt, events, now: detailNow, issued: version.status === 'QUOTED' });
  const rejectCodes = [...new Set(events.map((e) => e.rejectReasonCode).filter((c): c is string => Boolean(c)))];
  const rejectLabels = new Map(
    rejectCodes.length ? (await prisma.rejectReason.findMany({ where: { code: { in: rejectCodes } }, select: { code: true, label: true } })).map((r) => [r.code, r.label] as const) : []
  );
  const onPath = !isVipInquiry(version);
  const access = await flowVersionAccess(version, versions, actor, { onPath });
  const canAct = version.isCurrent && onPath && canJoinPath(version) && version.status !== 'CANCELLED' && version.status !== 'CLOSED';
  // The owners are read once: shown on the Sales quotation page (a Sales manager changes them) and asked for the
  // Send button, which shows only to the quotation's Sales owner while it is with Sales (item 0).
  const asksSendOwner = canAct && state.stage === 'SALES' && who.roles.sales && !who.roles.admin;
  const owners = asksSendOwner || (onPath && (who.roles.sales || who.roles.admin)) ? await salesOwnersOf(version) : null;
  const salesOwner = asksSendOwner && owners ? owners.ownerUserIds.includes(who.id) : undefined;
  const ownerNames = owners?.primaryOwnerUserId ? await userNames([owners.primaryOwnerUserId]) : new Map<string, string>();
  // B1: a Sales representative may take this quotation when nobody owns it and it is of their region.
  const mayTake =
    Boolean(version.isCurrent && owners && owners.ownerUserIds.length === 0 && isSalesRepresentative(actor) && !canChangeSalesOwner(actor)) &&
    takeOwnershipRefusal({
      isSalesRepresentative: true,
      canChangeOwner: false,
      actorRegions: await salesTeamRegions(prisma, who.id),
      quotationRegion: version.marketRegion,
      status: version.status,
      vip: !onPath,
      onSalesPath: canJoinPath(version),
      ownerUserIds: [],
    }) === null;
  const sectionHead = canAct && state.stage === 'TECHNICAL_OFFICE' ? await sectionHeadTeamOf(actor) : undefined;
  const sectionHeadRefusal = sectionHead === undefined ? undefined : sectionHeadAssignRefusal(sectionHead, { holderUserId: state.holderUserId, marketRegion: version.marketRegion });
  const possible = canAct ? availableFlowActions(state, who.id, who.roles, { salesOwner, sectionHeadRefusal }) : [];
  // Send back to Costing removes the draft offer, so it is offered to whoever may price it, and not once an offer was issued.
  const mayReturn =
    !possible.includes('return_to_costing') ||
    ((await prisma.commercialQuotation.count({ where: { inquiryId: version.id, issuedAt: { not: null } } })) === 0 &&
      (await salesOfferOwnerRefusalFor(version, actor, 'RETURN_TO_COSTING')) === null);
  const actions = mayReturn ? possible : possible.filter((a) => a !== 'return_to_costing');
  const sendBlockedReason =
    canAct && state.stage === 'SALES' && ['NOT_SENT', 'RETURNED_TO_SALES'].includes(state.toStatus)
      ? sendToTechnicalOfficeRefusedReason(who.roles, salesOwner)
      : null;
  return {
    inquiryId: version.id,
    // Every version shows the quotation's number (the first version's), as in Inquiries & Quotes.
    inquiryNumber: displayInquiryNumber(version),
    versionNo: version.versionNo,
    isCurrent: version.isCurrent,
    /** On an older version: the newest one, which the screen names and opens (16 Dec decision). */
    newestVersion: access.newestVersion,
    /** Copy to new version is offered to this user (Sales owner or a Sales manager on the path). */
    canCopyToNewVersion: access.canCopyToNewVersion,
    copyBlockedReason: access.copyBlockedReason,
    customerName: version.customerName,
    projectName: version.projectName,
    marketRegion: version.marketRegion,
    marketRegionLabel: version.marketRegion ? REGION_LABEL[version.marketRegion] : null,
    priority: version.priority,
    stage: state.stage,
    stageLabel: STAGE_LABEL[state.stage],
    toStatus: state.toStatus,
    toStatusLabel: TO_STATUS_LABEL[state.toStatus],
    whereNow: whereNowLabel(state, state.holderUserId ? names.get(state.holderUserId) : null, version.status, (await offerOutcomes([version.id])).get(version.id)),
    /** D4: the one department that owns the quotation now, and the banner a non-owner reads (null for the owner). */
    owner: flowOwnerOf(state),
    readOnlyBanner: readOnlyBanner(flowOwnerOf(state), viewerDepartments(who.roles)),
    holderUserId: state.holderUserId,
    holderName: state.holderUserId ? names.get(state.holderUserId) ?? null : null,
    /** Who worked on it last, shown once a step left it with nobody (released, returned); null while it waits in the box. */
    engineerName: state.holderUserId ? names.get(state.holderUserId) ?? null : state.toStatus !== 'IN_BOX' && state.lastHolderUserId ? names.get(state.lastHolderUserId) ?? null : null,
    salesUserName: version.quotationFlow?.salesUserId ? names.get(version.quotationFlow.salesUserId) ?? null : null,
    /** The quotation's Sales owner (who sends it to the Technical Office), for Sales screens; null when nobody owns it. */
    salesOwner: owners?.primaryOwnerUserId
      ? { userId: owners.primaryOwnerUserId, name: ownerNames.get(owners.primaryOwnerUserId) ?? null, changedByManager: owners.source === 'CHANGED' }
      : null,
    /** A Sales manager (or administrator) may change the owner of this quotation. */
    canChangeSalesOwner: salesOwnerChangeRefusal(version, actor, await isSalesSectionHead(actor)) === null,
    /** A Sales representative may take this unowned quotation of their region (Take ownership). */
    canTakeSalesOwnership: mayTake,
    /** A request to give the quotation back that waits for the owning department's answer. */
    openReturnRequest: await openReturnRequestOf(version.id, flowOwnerOf(state).department, viewerDepartments(who.roles)),
    lastComment: visibleComment(who.roles, version.quotationFlow?.lastAction, version.quotationFlow?.lastComment),
    stageEnteredAt: version.quotationFlow?.stageEnteredAt ?? null,
    sentToTechnicalOfficeAt: version.quotationFlow?.sentToTechnicalOfficeAt ?? null,
    /** False for Eland (VIP Fast Track) inquiries, which keep their own flow. */
    onTechnicalOfficePath: onPath,
    /** Item 6: how screens name the record: "Quotation" for a Sales quotation, "Inquiry" for a customer's inquiry. */
    recordNoun: recordNoun(version.commercialMetadata),
    /** An ordinary customer's own request: Sales works on it on the Sales quotation page, as on a quotation it made. */
    customerRequest: isCustomerRequestOnPath(version),
    counters,
    ...lateRowFields(live),
    availableActions: actions,
    /** Why a Sales user cannot send this version to the Technical Office (not its Sales owner), or null. */
    sendToTechnicalOfficeBlockedReason: who.roles.sales ? sendBlockedReason : null,
    containerStudyShownByDefault: containerStudyShownByDefault(version.marketRegion),
    /** The tracker's first step: when the first version was made, and by whom. */
    created: { at: createdAt, byName: createdBy, byEmail: contacts.creatorEmail },
    /** Drums and containers on this version (no prices). */
    technicalSummary,
    versions: versions.map((v) => ({
      id: v.id,
      inquiryNumber: displayInquiryNumber(v),
      versionNo: v.versionNo,
      isCurrent: v.isCurrent,
      createdAt: v.createdAt,
      stage: (v.quotationFlow?.stage as FlowStage | undefined) ?? 'SALES',
      toStatus: (v.quotationFlow?.toStatus as FlowToStatus | undefined) ?? 'NOT_SENT',
    })),
    // Newest first, like the versions.
    events: events
      .slice()
      .reverse()
      .map((e) => ({
        id: e.id,
        versionNo: e.versionNo,
        action: e.action,
        actionLabel: isFlowAction(e.action) ? ACTION_LABEL[e.action] : e.action === 'new_version' ? 'New version by Sales' : e.action,
        department: e.department,
        fromStage: e.fromStage,
        toStage: e.toStage,
        toStatus: e.toStatus,
        actorName: e.actorName,
        actorEmail: e.actorUserId ? contacts.emails.get(e.actorUserId) ?? null : null,
        targetName: e.targetUserId ? names.get(e.targetUserId) ?? null : null,
        fromName: e.fromUserId ? names.get(e.fromUserId) ?? null : null,
        /** Owner before and after the step (derived from the stages), so the history shows every ownership change. */
        ownerFrom: e.fromStage ? flowOwnerOf({ stage: e.fromStage as FlowStage }).label : null,
        ownerTo: flowOwnerOf({ stage: e.toStage as FlowStage }).label,
        rejectReason: e.rejectReasonCode ? rejectLabels.get(e.rejectReasonCode) ?? e.rejectReasonCode : null,
        comment: visibleComment(who.roles, e.action, e.comment),
        answer: e.answer,
        createdAt: e.createdAt,
      })),
  };
}

// ---------------------------------------------------------------------------------------------
// Sales: region and priority, set only by Sales while the version is with Sales and not yet sent

export async function setQuotationRouting(inquiryId: string, input: { marketRegion?: unknown; priority?: unknown }, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sets the region and the priority.', 'FORBIDDEN');
  const version = await loadVersion(inquiryId);
  if (isVipInquiry(version)) throw new QuotationFlowError(VIP_NOT_ON_PATH, 'INVALID_STATE');
  // The region and the priority are part of the send, so they follow the same owner rule (item 0).
  const refused = sendToTechnicalOfficeRefusedReason(who.roles, await salesOwnerForSend(version, who));
  if (refused) throw new QuotationFlowError(refused, 'FORBIDDEN');
  const state = stateOf(version);
  if (!version.isCurrent || state.stage !== 'SALES' || (version.quotationFlow?.sentToTechnicalOfficeAt && state.toStatus !== 'NOT_SENT')) {
    throw new QuotationFlowError('The region and the priority can change only before the version is sent. Copy it to a new version to change them.', 'INVALID_STATE');
  }
  const data: { marketRegion?: QuotationMarketRegion | null; priority?: QuotationPriority } = {};
  if (input.marketRegion !== undefined) {
    if (input.marketRegion === null || input.marketRegion === '') data.marketRegion = null;
    else if (isMarketRegion(input.marketRegion)) data.marketRegion = input.marketRegion;
    else throw new QuotationFlowError('Choose Local, Export Europe or Export Africa.', 'VALIDATION_FAILED');
  }
  if (input.priority !== undefined) {
    if (!isPriority(input.priority)) throw new QuotationFlowError('Choose Normal or Urgent.', 'VALIDATION_FAILED');
    data.priority = input.priority;
  }
  const prisma = prismaOrThrow();
  await prisma.commercialInquiry.update({ where: { id: version.id }, data });
  return getQuotationFlow(version.id, actor);
}

// ---------------------------------------------------------------------------------------------
// Lists (server-side paging: about 120 quotations a day)

export interface FlowListFilter {
  /** R13-15: the list a dashboard card counted (dashboardStates.ts), and its period. */
  state?: unknown;
  period?: unknown;
  page?: unknown;
  pageSize?: unknown;
  region?: unknown;
  priority?: unknown;
  status?: unknown;
  scope?: unknown;
  search?: unknown;
  /** Technical Office list filters (the other lists ignore them). */
  customer?: unknown;
  refNo?: unknown;
  /** Trx date (when the version was made), YYYY-MM-DD, Cairo days, both ends included. */
  dateFrom?: unknown;
  dateTo?: unknown;
  salesUserId?: unknown;
  /** The engineer holding it ('none' for nobody); on the done lists, the engineer who finished it. */
  engineerId?: unknown;
  hasAttachments?: unknown;
  /** Tracking tab: Local, Export or Region not set (from the region Sales set only). */
  classification?: unknown;
  /** Tracking tab: SALES, TECHNICAL_OFFICE, PROCUREMENT or COSTING (the owner by stage). */
  owningDepartment?: unknown;
  /** Tracking tab: include rejected and issued quotations. */
  includeClosed?: unknown;
  /** Planning list: only quotations with (true) or without (false) a Sales Order. */
  hasSalesOrder?: unknown;
  /** R13-4 counters: new, updates, clarifications or returnRequests (see quotationFlowCounters.ts); the Sales list also takes 'approval' (salesApprovalQueue.ts). */
  counter?: unknown;
  /** Only quotations whose Technical Office round passed the due working days. */
  lateOnly?: unknown;
  /** Only open rounds within one working day of the limit (not late, not on hold). */
  nearOnly?: unknown;
  /**
   * Held by one of these engineers (an array of ids; on the done lists, finished by them), or 'any'
   * for held by anyone. Set by the server (the Assign screen's team filter), never read from a query.
   */
  holderIds?: string[] | 'any';
  /** Scope team: the own team of a Section Head. Set by the server, never read from a query. */
  ownTeam?: SectionHeadTeam;
  /** Scope done_since: the start of the period (finishing steps on or after it). Set by the server, never read from a query. */
  doneSince?: Date;
  /** Technical Office lists: last sent to the office before this Cairo day (YYYY-MM-DD), e.g. "in the box since yesterday". */
  sentBefore?: unknown;
}

const LIST_SELECT = {
  id: true,
  inquiryId: true,
  stage: true,
  toStatus: true,
  holderUserId: true,
  lastHolderUserId: true,
  salesUserId: true,
  sentToTechnicalOfficeAt: true,
  stageEnteredAt: true,
  lastComment: true,
  lastAction: true,
  lastActionAt: true,
  releasedAt: true,
  roundNo: true,
  versionNo: true,
  inquiryGroupKey: true,
  inquiry: {
    select: {
      inquiryNumber: true,
      commercialMetadata: true,
      customerName: true,
      projectName: true,
      customerReference: true,
      marketRegion: true,
      priority: true,
      createdAt: true,
      status: true,
    },
  },
} satisfies Prisma.QuotationFlowSelect;

type ListRow = Prisma.QuotationFlowGetPayload<{ select: typeof LIST_SELECT }>;

/**
 * Cables and files of these versions only. A relation _count in the list query (Prisma's
 * `_count: { lines, attachments }`) joins a count of every line and file in the database, which
 * grows with the whole history; this reads just the page's rows through the inquiryId indexes.
 */
export async function inquiryCounts(inquiryIds: string[]) {
  const prisma = prismaOrThrow();
  const ids = [...new Set(inquiryIds)];
  if (ids.length === 0) return { lines: new Map<string, number>(), attachments: new Map<string, number>() };
  const [lines, attachments] = await Promise.all([
    prisma.commercialInquiryLine.groupBy({ by: ['inquiryId'], where: { inquiryId: { in: ids } }, _count: { _all: true } }),
    prisma.commercialInquiryAttachment.groupBy({ by: ['inquiryId'], where: { inquiryId: { in: ids } }, _count: { _all: true } }),
  ]);
  return {
    lines: new Map(lines.map((g) => [g.inquiryId, g._count._all] as const)),
    attachments: new Map(attachments.map((g) => [g.inquiryId, g._count._all] as const)),
  };
}

/** What happened to each quotation's issued offer (the customer's answer, the Sales Order), by inquiry id. */
async function offerOutcomes(inquiryIds: string[]): Promise<Map<string, OfferOutcome>> {
  const prisma = prismaOrThrow();
  const outcomes = new Map<string, OfferOutcome>();
  if (inquiryIds.length === 0) return outcomes;
  const [offers, orders] = await Promise.all([
    prisma.commercialQuotation.findMany({
      where: { inquiryId: { in: inquiryIds }, isCurrent: true, OR: [{ status: { in: ['ACCEPTED', 'REJECTED'] } }, { issuedAt: null, supersedesQuotationId: { not: null }, workflowChannel: V2_QUOTATION_WORKFLOW_CHANNEL }, { customerDecision: 'CLARIFICATION' }] },
      select: { inquiryId: true, status: true, issuedAt: true },
    }),
    // The customer's acceptance prepares a DRAFT order; Sales creates the order by confirming it.
    prisma.epcSalesOrder.findMany({ where: { inquiryId: { in: inquiryIds }, status: 'CONFIRMED' }, select: { inquiryId: true } }),
  ]);
  for (const o of offers) outcomes.set(o.inquiryId, o.status === 'REJECTED' ? 'REJECTED' : o.status === 'ACCEPTED' ? 'ACCEPTED' : o.issuedAt ? 'CLARIFICATION' : 'REVISING');
  for (const o of orders) if (o.inquiryId) outcomes.set(o.inquiryId, 'ORDERED');
  return outcomes;
}

async function decorateRows(rows: ListRow[], roles: FlowActorRoles) {
  const prisma = prismaOrThrow();
  const names = await userNames(rows.flatMap((r) => [r.holderUserId, r.lastHolderUserId, r.salesUserId]));
  const groupKeys = [...new Set(rows.map((r) => r.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const inquiryIds = rows.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId);
  const [events, firstVersions, counts, outcomes] = await Promise.all([
    prisma.quotationFlowEvent.findMany({
      where: { OR: [...(groupKeys.length ? [{ inquiryGroupKey: { in: groupKeys } }] : []), ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : [])] },
      orderBy: { createdAt: 'asc' },
      select: { id: true, inquiryGroupKey: true, inquiryId: true, action: true, toStage: true, toStatus: true, createdAt: true },
    }),
    groupKeys.length
      ? prisma.commercialInquiry.groupBy({ by: ['inquiryGroupKey'], where: { inquiryGroupKey: { in: groupKeys } }, _min: { createdAt: true } })
      : Promise.resolve([] as Array<{ inquiryGroupKey: string | null; _min: { createdAt: Date | null } }>),
    inquiryCounts(rows.map((r) => r.inquiryId)),
    offerOutcomes(rows.map((r) => r.inquiryId)),
  ]);
  const firstCreated = new Map(firstVersions.map((g) => [g.inquiryGroupKey, g._min.createdAt]));
  // Group the events once: by inquiry group, or by version for a version with no group.
  const eventsByKey = new Map<string, typeof events>();
  for (const e of events) {
    for (const key of [e.inquiryGroupKey ? `g:${e.inquiryGroupKey}` : null, `i:${e.inquiryId}`]) {
      if (!key) continue;
      const list = eventsByKey.get(key);
      if (list) list.push(e);
      else eventsByKey.set(key, [e]);
    }
  }
  const now = new Date();
  return rows.map((r) => {
    const own = eventsByKey.get(r.inquiryGroupKey ? `g:${r.inquiryGroupKey}` : `i:${r.inquiryId}`) ?? [];
    const createdAt = (r.inquiryGroupKey ? firstCreated.get(r.inquiryGroupKey) : null) ?? r.inquiry.createdAt;
    // With the unrounded round time too: the Assign screen's badge compares it with the limit (isNearTechnicalOfficeLimit).
    const counters = computeFlowCountersDetailed({ createdAt, events: own, now });
    // R13-3 (rule 12): the time in the department it is in now, in working days and in clock hours (hold left out).
    const inStage = currentDepartmentCounterDetailed({ createdAt, events: own, now });
    // R13 step 6L (LR5): "late now" is lateState's answer for the department that has it now; screens never work it out.
    const live = lateState({ createdAt, events: own, now, issued: r.inquiry.status === 'QUOTED' });
    const state = { stage: r.stage as FlowStage, toStatus: r.toStatus as FlowToStatus };
    const holderName = r.holderUserId ? names.get(r.holderUserId) ?? null : null;
    // Done and returned rows have no holder: show who worked on it last. In the box shows nobody.
    const lastHolderName = r.lastHolderUserId ? names.get(r.lastHolderUserId) ?? null : null;
    return {
      /** The path row's id (the lists' last sort key); empty for a version never sent. */
      flowId: r.id,
      inquiryId: r.inquiryId,
      inquiryNumber: displayInquiryNumber(r.inquiry),
      versionNo: r.versionNo,
      isUpdate: r.versionNo > 1 || r.roundNo > 1,
      customerName: r.inquiry.customerName,
      projectName: r.inquiry.projectName,
      customerReference: r.inquiry.customerReference,
      lineCount: counts.lines.get(r.inquiryId) ?? 0,
      marketRegion: r.inquiry.marketRegion,
      marketRegionLabel: r.inquiry.marketRegion ? REGION_LABEL[r.inquiry.marketRegion] : null,
      ...classificationFields(r.inquiry.marketRegion),
      priority: r.inquiry.priority,
      owner: flowOwnerOf({ stage: state.stage, holderUserId: r.holderUserId }),
      /** What a Technical Office user reads on a row someone else owns (null on its own rows). */
      readOnlyBanner: readOnlyBanner(flowOwnerOf({ stage: state.stage }), ['TECHNICAL_OFFICE']),
      stage: state.stage,
      stageLabel: STAGE_LABEL[state.stage],
      toStatus: state.toStatus,
      toStatusLabel: TO_STATUS_LABEL[state.toStatus],
      whereNow: whereNowLabel(state, holderName, r.inquiry.status, outcomes.get(r.inquiryId)),
      holderUserId: r.holderUserId,
      holderName,
      engineerName: holderName ?? (state.toStatus === 'IN_BOX' || state.toStatus === 'NOT_SENT' ? null : lastHolderName),
      trxDate: r.inquiry.createdAt,
      sentToTechnicalOfficeAt: r.sentToTechnicalOfficeAt,
      attachmentCount: counts.attachments.get(r.inquiryId) ?? 0,
      salesUserName: r.salesUserId ? names.get(r.salesUserId) ?? null : null,
      stageEnteredAt: r.stageEnteredAt,
      lastComment: visibleComment(roles, r.lastAction, r.lastComment),
      lastAction: r.lastAction,
      lastActionAt: r.lastActionAt,
      releasedAt: r.releasedAt,
      counters,
      ...lateRowFields(live),
      timeInStage: { workingDays: inStage.workingDays, clockHours: inStage.clockHours },
    };
  });
}

/** Classification filter (Local, Export, or region not set) from the region Sales set; never inferred. */
function classificationWhere(value: unknown): Prisma.QuotationFlowWhereInput | null {
  if (value === 'LOCAL') return { inquiry: { marketRegion: 'LOCAL' } };
  if (value === 'EXPORT') return { inquiry: { marketRegion: { in: ['EXPORT_EUROPE', 'EXPORT_AFRICA'] } } };
  if (value === 'EXPORT_EUROPE') return { inquiry: { marketRegion: 'EXPORT_EUROPE' } };
  if (value === 'EXPORT_AFRICA') return { inquiry: { marketRegion: 'EXPORT_AFRICA' } };
  if (value === 'NOT_SET') return { inquiry: { marketRegion: null } };
  return null;
}

/** Owning-department filter, from the stage (the same mapping as flowOwnerOf). */
function owningDepartmentWhere(value: unknown): Prisma.QuotationFlowWhereInput | null {
  switch (value) {
    case 'SALES':
      return { stage: 'SALES' };
    case 'TECHNICAL_OFFICE':
      return { stage: 'TECHNICAL_OFFICE' };
    case 'PROCUREMENT':
      return { stage: 'PROCUREMENT' };
    case 'COSTING':
      return { stage: { in: ['COSTING', 'COSTING_QUESTION'] } };
    default:
      return null;
  }
}

function classificationFields(region: QuotationMarketRegion | null) {
  const c = regionClassification(region);
  return { classification: c.classification, classificationSubLabel: c.subLabel };
}

function regionFilter(value: unknown): QuotationMarketRegion | undefined {
  return isMarketRegion(value) ? value : undefined;
}

function searchFilter(value: unknown): Prisma.QuotationFlowWhereInput | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return undefined;
  const legacy = legacyNumberWhere(text);
  return {
    inquiry: {
      OR: [
        { inquiryNumber: { contains: text, mode: 'insensitive' } },
        { inquiryGroupKey: { contains: text, mode: 'insensitive' } },
        { customerName: { contains: text, mode: 'insensitive' } },
        { projectName: { contains: text, mode: 'insensitive' } },
        { customerReference: { contains: text, mode: 'insensitive' } },
        // Item 6: the old INQ number of a renumbered Sales quotation still finds it.
        ...(legacy ? [legacy] : []),
      ],
    },
  };
}

/** Current versions that are still alive: a cancelled or closed inquiry leaves every box. */
export const LIVE_INQUIRY = { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } satisfies Prisma.CommercialInquiryWhereInput;

/** Urgent first, then the oldest arrival; the id keeps rows with the same time in one order across pages. */
const BOX_ORDER: Prisma.QuotationFlowOrderByWithRelationInput[] = [{ inquiry: { priority: 'desc' } }, { stageEnteredAt: 'asc' }, { id: 'asc' }];

export const OPEN_STAGES: FlowStage[] = ['TECHNICAL_OFFICE', 'PROCUREMENT'];
const FINISHED_STATUSES: FlowToStatus[] = ['RELEASED', 'RETURNED_TO_SALES', 'REJECTED'];
const TO_LIST_STATUSES: FlowToStatus[] = ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD', 'AT_PROCUREMENT', 'RETURNED_TO_SALES', 'RELEASED', 'REJECTED'];
const DONE_ORDER: Prisma.QuotationFlowOrderByWithRelationInput[] = [{ lastActionAt: 'desc' }, { id: 'asc' }];

/** Most candidates the "late only" filter checks one by one (see listTechnicalOfficeQuotations). */
const LATE_SCAN_LIMIT = 3000;

function flag(value: unknown): boolean {
  return value === true || value === 'true' || value === '1';
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Cairo midnight at the start of a YYYY-MM-DD day, or null for anything else. */
/**
 * The first instant of a Cairo calendar day. Summer time (+03:00) is tried first: in winter its
 * candidate falls on the day before, so +02:00 wins; in summer +02:00 would be 01:00 Cairo.
 */
export function cairoDayStart(ymd: unknown): Date | null {
  const value = text(ymd);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  for (const offset of ['+03:00', '+02:00']) {
    const candidate = new Date(`${value}T00:00:00${offset}`);
    if (Number.isNaN(candidate.getTime())) return null;
    const check = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(candidate);
    if (check === value) return candidate;
  }
  return null;
}

/** The Technical Office step that finishes a round with each finished status. */
const FINISH_ACTION_OF_STATUS: Record<string, string> = { RELEASED: 'release', RETURNED_TO_SALES: 'return_to_sales', REJECTED: 'reject' };

/**
 * Versions finished today (Cairo day), read from the steps taken today, not from where each version is
 * now: a version released today still counts after Sales copies it to a new version (owner decision, 17 Dec).
 */
async function finishedTodayInquiryIds(since: Date, actions: readonly string[], actor: string | string[] | null): Promise<string[]> {
  const rows = await prismaOrThrow().quotationFlowEvent.findMany({
    where: { createdAt: { gte: since }, action: { in: [...actions] }, ...(Array.isArray(actor) ? { actorUserId: { in: actor } } : actor ? { actorUserId: actor } : {}) },
    distinct: ['inquiryId'],
    select: { inquiryId: true },
  });
  return rows.map((r) => r.inquiryId);
}

export const ROUND_REF_SELECT = { id: true, inquiryId: true, inquiryGroupKey: true, sentToTechnicalOfficeAt: true } satisfies Prisma.QuotationFlowSelect;

/** What a Section Head's team holds, and what waits in the box for its region (the rule of sectionHeadQuotationRefusal). */
const teamWorkWhere = (team: SectionHeadTeam): Prisma.QuotationFlowWhereInput => ({
  OR: [{ holderUserId: { in: [...team.memberUserIds] } }, { holderUserId: null, inquiry: { marketRegion: { in: [...team.regions] } } }],
});

/** The path rows of the person's own regions, what they hold themselves included. `{}`: every region. */
async function officeRegionWhere(who: { id: string; roles: FlowActorRoles }): Promise<Prisma.QuotationFlowWhereInput> {
  if (who.roles.admin) return {};
  const regions = await technicalOfficeRegionsOf(who.id);
  return regions.length ? { OR: [{ inquiry: { OR: [{ marketRegion: { in: regions } }, { marketRegion: null }] } }, { holderUserId: who.id }, { lastHolderUserId: who.id }] } : {};
}

function technicalOfficeScope(scope: string, who: { id: string; roles: FlowActorRoles }) {
  switch (scope) {
    case 'box':
      return { where: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' } as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
    case 'mine':
      return { where: { holderUserId: who.id, stage: { in: OPEN_STAGES } } as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
    case 'done':
      return { where: { toStatus: { in: FINISHED_STATUSES }, sentToTechnicalOfficeAt: { not: null } } as Prisma.QuotationFlowWhereInput, order: DONE_ORDER, finished: true };
    case 'done_today':
    case 'done_since':
      // The versions themselves are picked from the period's steps in technicalOfficeListWindow.
      return { where: {} as Prisma.QuotationFlowWhereInput, order: DONE_ORDER, finished: true };
    case 'tracking':
      // R13-3 (D3): every quotation that went to the Technical Office, wherever it is now. Rejected and issued ones are
      // hidden unless the filter asks for them (applied in technicalOfficeListWindow).
      return { where: { sentToTechnicalOfficeAt: { not: null } } as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
    case 'returned':
      return { where: { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' } as Prisma.QuotationFlowWhereInput, order: DONE_ORDER, finished: true };
    case 'received_today_open':
      // Received today and not finished yet: still with the office or at Procurement (the versions are picked in the window).
      return { where: { stage: { in: OPEN_STAGES } } as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
    case 'received_today':
      return { where: {} as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
    default:
      return { where: { stage: { in: OPEN_STAGES } } as Prisma.QuotationFlowWhereInput, order: BOX_ORDER, finished: false };
  }
}

/**
 * The Technical Office box and lists. scope:
 * - box: waiting in the box (nobody took it yet)
 * - mine: quotations the actor holds (in progress, on hold, at Procurement)
 * - all (default): everything at the Technical Office or at Procurement, with who holds it
 * - done: the Technical Office finished its round (released, returned to Sales or rejected)
 * - done_today: finished today (an engineer sees their own; the manager sees all)
 * - returned: back with Sales now, waiting for Sales to change and resend it
 * - team: a Section Head's own team: what its people hold, and what waits in the box for the team's region
 *
 * "Late only" (the round passed 3 working days, hold and Sales time left out) cannot be one SQL
 * condition, because the counter skips weekends and hold time. The database first keeps only
 * rounds that started at least 3 calendar days before they ended (working time is never more than
 * clock time), then the round counter is worked out for those candidates from their round's events,
 * and the page is cut from the late ones. Open rounds older than 3 days are few (about a day's
 * intake); for the done lists the other filters (dates, region) keep it small, and at most
 * LATE_SCAN_LIMIT candidates are checked (the answer then says lateScanLimited).
 */
export async function listTechnicalOfficeQuotations(filter: FlowListFilter, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this box.', 'FORBIDDEN');
  const { page, pageSize, skip, take } = pageArgs(filter);
  const team = await sectionHeadTeamOf(actor);
  if (filter.scope === 'team' && !team) throw new QuotationFlowError(team === null ? SECTION_HEAD_NEEDS_TEAM : 'Only a Section Head opens the list of the own team.', 'FORBIDDEN');
  const result = await technicalOfficeListWindow({ ...filter, holderIds: undefined, ownTeam: filter.scope === 'team' ? team! : undefined }, who, skip, take);
  if (!team) return { page, pageSize, ...result };
  // A Section Head's own team: the rows they may assign say so.
  return { page, pageSize, ...result, rows: result.rows.map((r) => ({ ...r, canAssign: sectionHeadAssignRefusal(team, r) === null })) };
}

/**
 * The rows of one window (skip, take) of a Technical Office list, decorated. The Assign screen reads
 * the first skip + take rows of this list to merge them with the VIP requests in one order.
 */
export async function technicalOfficeListWindow(filter: FlowListFilter, who: { id: string; roles: FlowActorRoles }, skip: number, take: number) {
  const prisma = prismaOrThrow();
  const scopeName = typeof filter.scope === 'string' ? filter.scope : 'all';
  const now = new Date();
  const since = cairoStartOfToday(now);
  const scope = technicalOfficeScope(scopeName, who);
  // done_since (the Assign screen's "Released this week / month"): the same rule as done_today, from the period's start.
  const doneSince = scopeName === 'done_since' && filter.doneSince instanceof Date ? filter.doneSince : null;
  const doneToday = scopeName === 'done_today' || scopeName === 'done_since';
  const statusFilter = typeof filter.status === 'string' ? filter.status : '';
  const engineerId = text(filter.engineerId);
  // "Finished today" lists every version finished today, also one Sales has since copied to a new version,
  // so the list matches the manager's Released / Rejected / Finished today cards.
  // A version received today and finished since may have been copied to a new version: it still counts.
  // R13-15: `?state=` lists what a dashboard card counted, in place of the scope above; every other filter still applies.
  const stateList = await officeListWhere(filter, who, cairoDayStart, now);
  const and: Prisma.QuotationFlowWhereInput[] = stateList ? [stateList] : [doneToday || scopeName === 'received_today' ? {} : { inquiry: LIVE_INQUIRY }, scope.where];
  if (filter.ownTeam) and.push(teamWorkWhere(filter.ownTeam));
  if (scopeName === 'received_today' || scopeName === 'received_today_open') {
    // The manager's "Received today" rings: every version sent to the office today, done or not.
    const sent = await prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: since }, action: 'send_to_technical_office' },
      distinct: ['inquiryId'],
      select: { inquiryId: true },
    });
    and.push({ inquiryId: { in: sent.map((e) => e.inquiryId) } });
  }
  if (doneToday) {
    // No status: every finishing step. A status that never finishes a round (in the box, on hold…) lists nothing.
    const actions = statusFilter ? (FINISH_ACTION_OF_STATUS[statusFilter] ? [FINISH_ACTION_OF_STATUS[statusFilter]] : []) : FINISH_ACTIONS;
    const team = who.roles.technicalOfficeManager && Array.isArray(filter.holderIds) ? filter.holderIds : null;
    const engineer = who.roles.technicalOfficeManager ? team ?? (engineerId && engineerId !== 'none' ? engineerId : null) : who.id;
    and.push({ inquiryId: { in: actions.length ? await finishedTodayInquiryIds(doneSince ?? since, actions, engineer) : [] } });
  }
  const region = regionFilter(filter.region);
  if (region) and.push({ inquiry: { marketRegion: region } });
  and.push(await officeRegionWhere(who));
  const classification = classificationWhere(filter.classification);
  if (classification) and.push(classification);
  const owning = owningDepartmentWhere(filter.owningDepartment);
  if (owning) and.push(owning);
  if (isCounterKey(filter.counter)) {
    const ids = filter.counter === 'clarifications' || filter.counter === 'returnRequests' ? await counterInquiryIds(filter.counter, 'TECHNICAL_OFFICE') : null;
    const counter = technicalOfficeCounterWhere(filter.counter, ids);
    if (counter) and.push(counter);
  }
  if (scopeName === 'tracking' && !flag(filter.includeClosed)) {
    // Rejected and issued quotations are out of the tracking view unless asked for.
    and.push({ toStatus: { not: 'REJECTED' }, inquiry: { status: { not: 'QUOTED' } } });
  }
  if (isPriority(filter.priority)) and.push({ inquiry: { priority: filter.priority } });
  if (!doneToday && (TO_LIST_STATUSES as string[]).includes(statusFilter)) and.push({ toStatus: statusFilter as FlowToStatus });
  const search = searchFilter(filter.search);
  if (search) and.push(search);
  const customer = text(filter.customer);
  if (customer) and.push({ inquiry: { customerName: { contains: customer, mode: 'insensitive' } } });
  const refNo = text(filter.refNo);
  const legacyRef = legacyNumberWhere(refNo);
  if (refNo) and.push({ inquiry: { OR: [{ inquiryNumber: { contains: refNo, mode: 'insensitive' } }, { inquiryGroupKey: { contains: refNo, mode: 'insensitive' } }, ...(legacyRef ? [legacyRef] : [])] } });
  const from = cairoDayStart(filter.dateFrom);
  if (from) and.push({ inquiry: { createdAt: { gte: from } } });
  const to = cairoDayStart(filter.dateTo) ? cairoDayStart(shiftYmd(text(filter.dateTo), 1)) : null;
  if (to) and.push({ inquiry: { createdAt: { lt: to } } });
  const salesUserId = text(filter.salesUserId);
  if (salesUserId) and.push({ salesUserId });
  if (doneToday) {
    // The engineer was applied to today's steps above.
  } else if (engineerId === 'none') and.push({ holderUserId: null });
  else if (engineerId) and.push(scope.finished ? { lastHolderUserId: engineerId } : { holderUserId: engineerId });
  if (!doneToday && filter.holderIds === 'any') and.push(scope.finished ? { lastHolderUserId: { not: null } } : { holderUserId: { not: null } });
  else if (!doneToday && Array.isArray(filter.holderIds)) and.push(scope.finished ? { lastHolderUserId: { in: filter.holderIds } } : { holderUserId: { in: filter.holderIds } });
  if (flag(filter.hasAttachments)) and.push({ inquiry: { attachments: { some: {} } } });
  const sentBefore = cairoDayStart(filter.sentBefore);
  if (sentBefore) and.push({ sentToTechnicalOfficeAt: { lt: sentBefore } });
  const finalWhere: Prisma.QuotationFlowWhereInput = { AND: and };

  const nearOnly = !flag(filter.lateOnly) && flag(filter.nearOnly);
  if (!flag(filter.lateOnly) && !nearOnly) {
    const [total, rows] = await Promise.all([
      prisma.quotationFlow.count({ where: finalWhere }),
      prisma.quotationFlow.findMany({ where: finalWhere, orderBy: scope.order, skip, take, select: LIST_SELECT }),
    ]);
    return { total, rows: await decorateRows(rows, who.roles) };
  }

  return lateOnlyPage({ where: finalWhere, order: scope.order, now, skip, take, roles: who.roles, nearOnly, department: 'TECHNICAL_OFFICE' });
}

/**
 * The "late now" (or "near the limit") page of a list: the rows whose stay in their department began long enough ago are
 * checked one by one with lateState, and the page is cut from the ones that are. The Technical Office list and the
 * Procurement and Costing boxes use this one function, so a late filter and a late count are the same rows.
 */
async function lateOnlyPage(args: {
  where: Prisma.QuotationFlowWhereInput;
  order: Prisma.QuotationFlowOrderByWithRelationInput[];
  now: Date;
  skip: number;
  take: number;
  roles: Parameters<typeof decorateRows>[1];
  nearOnly: boolean;
  /** The department whose late rows the list shows: a row that is late in another department is not in it. */
  department: CounterDepartment;
}) {
  const { where: finalWhere, order: listOrder, now, skip, take, roles, nearOnly, department } = args;
  const prisma = prismaOrThrow();
  // Rows whose stay began at least (due - 1) days of clock time ago can be near the limit or late.
  const minWall = nearOnly ? NEAR_MIN_WALL_MS : LATE_MIN_WALL_MS;
  const candidates = await prisma.quotationFlow.findMany({
    where: {
      AND: [
        finalWhere,
        stayWallPrefilter(now, minWall),
        // A never-sent Sales draft is not a stay; a draft Sales asked Costing about is (COSTING_QUESTION).
        { stage: { not: 'CLOSED' }, toStatus: { not: 'REJECTED' }, NOT: { stage: 'SALES', toStatus: 'NOT_SENT' } },
        ...(nearOnly ? [{ toStatus: { not: 'ON_HOLD' } } as Prisma.QuotationFlowWhereInput] : []),
      ],
    },
    orderBy: listOrder,
    take: LATE_SCAN_LIMIT + 1,
    select: { ...ROUND_REF_SELECT, stage: true, toStatus: true, lastActionAt: true, stageEnteredAt: true },
  });
  const lateScanLimited = candidates.length > LATE_SCAN_LIMIT;
  const checked = candidates
    .slice(0, LATE_SCAN_LIMIT)
    .filter((c) => now.getTime() - (c.sentToTechnicalOfficeAt ?? c.stageEnteredAt).getTime() >= minWall - WALL_PREFILTER_SLACK_MS);
  const counters = await liveCounters(checked, now);
  const lateIds = checked
    .filter((c) => counters.get(c.id)?.department === department && (nearOnly ? counters.get(c.id)?.closeToLimit : counters.get(c.id)?.late))
    .map((c) => c.id);
  const pageIds = lateIds.slice(skip, skip + take);
  const rows = pageIds.length ? await prisma.quotationFlow.findMany({ where: { id: { in: pageIds } }, select: LIST_SELECT }) : [];
  const order = new Map(pageIds.map((id, i) => [id, i]));
  rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return { total: lateIds.length, rows: await decorateRows(rows, roles), ...(lateScanLimited ? { lateScanLimited: true } : {}) };
}

/** People to pick from in the box filters: the Sales agents with quotations on the path, and the engineers. */
export async function listTechnicalOfficeFilterOptions(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this box.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  // Every active Sales user, so the list is full before anyone sent a quotation, plus anyone else who
  // sent one (a manager or an admin who has since changed role keeps their old quotations findable).
  // A regional person picks among their regions' Sales: those teams, anyone with no regional team, and who sent one of those quotations.
  const regions = who.roles.admin ? [] : await technicalOfficeRegionsOf(who.id);
  const regionalTeam = { isActive: true, team: { isActive: true, marketRegion: { not: null } } };
  const [salesUsers, salesGroups, engineers] = await Promise.all([
    prisma.userAccount.findMany({
      where: {
        isActive: true,
        roles: { some: { role: { code: { in: [...SALES_ROLES] } } } },
        ...(regions.length
          ? { OR: [{ orgTeamMemberships: { none: regionalTeam } }, { orgTeamMemberships: { some: { isActive: true, team: { isActive: true, marketRegion: { in: regions } } } } }] }
          : {}),
      },
      select: { id: true },
    }),
    prisma.quotationFlow.groupBy({
      by: ['salesUserId'],
      where: { salesUserId: { not: null }, sentToTechnicalOfficeAt: { not: null }, ...(regions.length ? { inquiry: { OR: [{ marketRegion: { in: regions } }, { marketRegion: null }] } } : {}) },
    }),
    listTechnicalOfficeEngineers(actor),
  ]);
  const names = await userNames([...salesUsers.map((u) => u.id), ...salesGroups.map((g) => g.salesUserId)]);
  const salesAgents = [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  return { salesAgents, engineers: engineers.map((e) => ({ id: e.id, name: e.name, marketRegion: e.marketRegion, teamName: e.teamName })) };
}

/**
 * Sales list rows: the current version of every quotation Sales works on. That is every current version
 * already on the path (it has a path row), and every current version that was never sent: one Sales
 * created (Standard path) or a new version copied from one that was on the path. VIP (Eland) inquiries
 * are created by the customer, never get a path row, and so are not listed. Cancelled or closed
 * quotations that never went on the path are left out.
 */
export const SALES_NEVER_SENT: Prisma.CommercialInquiryWhereInput = {
  quotationFlow: { is: null },
  status: { notIn: ['CANCELLED', 'CLOSED'] },
  OR: [
    // A Sales quotation still being drafted; older quotations already quoted before the path stay off this list.
    { status: 'DRAFT', commercialMetadata: { path: ['inquiryProcessSource'], equals: 'CREATED_BY_SALES' } },
    { commercialMetadata: { path: [FLOW_LOCK_META_KEY, 'stage'], equals: 'SALES' } },
  ],
};

const SALES_LIST_SELECT = {
  id: true,
  inquiryNumber: true,
  commercialMetadata: true,
  inquiryGroupKey: true,
  versionNo: true,
  customerName: true,
  projectName: true,
  customerReference: true,
  marketRegion: true,
  priority: true,
  createdAt: true,
  status: true,
  salesAssigneeUserId: true,
  createdBy: true,
  customerId: true,
  quotationFlow: { select: LIST_SELECT },
} satisfies Prisma.CommercialInquirySelect;

type SalesInquiryRow = Prisma.CommercialInquiryGetPayload<{ select: typeof SALES_LIST_SELECT }>;

/** A version that was never sent has no path row yet: it reads as "With Sales, not sent". */
function salesListRow(r: SalesInquiryRow): ListRow {
  if (r.quotationFlow) return r.quotationFlow;
  return {
    id: '',
    inquiryId: r.id,
    stage: 'SALES',
    toStatus: 'NOT_SENT',
    holderUserId: null,
    lastHolderUserId: null,
    salesUserId: null,
    sentToTechnicalOfficeAt: null,
    stageEnteredAt: r.createdAt,
    lastComment: null,
    lastAction: null,
    lastActionAt: null,
    releasedAt: null,
    roundNo: 0,
    versionNo: r.versionNo,
    inquiryGroupKey: r.inquiryGroupKey,
    inquiry: {
      inquiryNumber: r.inquiryNumber,
      commercialMetadata: r.commercialMetadata,
      customerName: r.customerName,
      projectName: r.projectName,
      customerReference: r.customerReference,
      marketRegion: r.marketRegion,
      priority: r.priority,
      createdAt: r.createdAt,
      status: r.status,
    },
  };
}

/**
 * A Sales user's own quotations, read on the current version. A Sales manager's Change owner decides alone, as in
 * loadQuotationSalesOwners: the named owner sees it and nobody else does (also for rows whose path row still names
 * the earlier owner). Otherwise: on the path, the one who sent it; before that, the one who created it or is
 * assigned to it.
 */
export function salesOwnerWhere(actor: RequestActor, userId: string): Prisma.CommercialInquiryWhereInput {
  const creatorNames = [actor.name, actor.email].filter((v): v is string => Boolean(v));
  const changeOwner = [SALES_OWNER_CHANGE_KEY, 'userId'];
  return {
    OR: [
      { commercialMetadata: { path: changeOwner, equals: userId } },
      {
        commercialMetadata: { path: changeOwner, equals: Prisma.AnyNull },
        OR: [
          { quotationFlow: { is: { salesUserId: userId } } },
          {
            quotationFlow: { is: null },
            OR: [{ salesAssigneeUserId: userId }, ...(creatorNames.length ? [{ createdBy: { in: creatorNames } }] : [])],
          },
        ],
      },
    ],
  };
}

/**
 * One "where now" group of the Sales list as a database condition: the rule of salesWhereNow
 * (src/domain/salesDashboard.ts) on live current versions. The Sales dashboard counts with it and the
 * list filters with it, so a card's number and the list it opens always agree.
 */
export function salesWhereNowWhere(where: SalesWhereNow): Prisma.CommercialInquiryWhereInput {
  const sent = (f: Prisma.QuotationFlowWhereInput): Prisma.CommercialInquiryWhereInput => ({ quotationFlow: { is: { AND: [f, { toStatus: { not: 'NOT_SENT' } }] } } });
  const group = ((): Prisma.CommercialInquiryWhereInput => {
    switch (where) {
      case 'DRAFT':
        return {
          OR: [
            SALES_NEVER_SENT,
            { quotationFlow: { is: { OR: [{ toStatus: 'NOT_SENT' }, { stage: 'SALES', toStatus: { notIn: ['RETURNED_TO_SALES', 'RELEASED'] } }] } } },
          ],
        };
      case 'TECHNICAL_OFFICE':
      case 'PROCUREMENT':
        return sent({ stage: where });
      case 'COSTING':
        return sent({ stage: { in: ['COSTING', 'COSTING_QUESTION'] } });
      case 'RETURNED':
        return { quotationFlow: { is: { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' } } };
      case 'PRICED':
        // Once the offer is made (QUOTED) or the inquiry is closed, it is no longer waiting to be sent.
        return { quotationFlow: { is: { stage: 'SALES', toStatus: 'RELEASED' } }, status: { notIn: [...SALES_PRICED_DONE_STATUSES] } };
      case 'REJECTED':
        return { quotationFlow: { is: { stage: 'CLOSED', toStatus: 'REJECTED' } } };
    }
  })();
  return { AND: [LIVE_INQUIRY, group] };
}

/** The filters of the Sales list that a dashboard card also counts with (see salesListWhere). */
export interface SalesListFilter {
  scope?: unknown;
  status?: unknown;
  /** "Where now" groups: one, several joined by commas, or OPEN (parseSalesWhereNow). */
  whereNow?: unknown;
  /** LOCAL, EXPORT_EUROPE, EXPORT_AFRICA, or NONE for a quotation without a region. */
  region?: unknown;
  search?: unknown;
  /** The exact customer name. */
  customer?: unknown;
  /** Versions made on or after this Cairo day (YYYY-MM-DD). */
  dateFrom?: unknown;
  /** Last sent to the Technical Office on or after this Cairo day (YYYY-MM-DD). */
  sentFrom?: unknown;
  /** Versions made on or before this Cairo day (YYYY-MM-DD), with dateFrom the list's Created From / To. */
  dateTo?: unknown;
  /** The transaction type (commercialMetadata.transactionType; none stored reads as the default type). */
  transactionType?: unknown;
  /** 'true': only versions with at least one attached file. */
  hasAttachments?: unknown;
}

/**
 * The Sales list's condition; the Sales dashboard and the company overview count with the same one.
 * `owner` is the reader, for scope "mine" (without it, "mine" lists nothing).
 */
export function salesListWhere(filter: SalesListFilter, owner: { actor: RequestActor; userId: string } | null): Prisma.CommercialInquiryWhereInput {
  const and: Prisma.CommercialInquiryWhereInput[] = [{ isCurrent: true }, { OR: [{ quotationFlow: { isNot: null } }, SALES_NEVER_SENT] }];
  if (filter.scope === 'mine') and.push(owner ? salesOwnerWhere(owner.actor, owner.userId) : { id: { in: [] } });
  if (typeof filter.status === 'string' && filter.status) {
    if (filter.status === 'SALES') and.push({ OR: [{ quotationFlow: { is: null } }, { quotationFlow: { is: { stage: 'SALES' } } }] });
    else if (['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED'].includes(filter.status)) {
      and.push({ quotationFlow: { is: { stage: filter.status } } });
    }
  }
  const groups = parseSalesWhereNow(filter.whereNow);
  if (groups) and.push(groups.length === 1 ? salesWhereNowWhere(groups[0]) : { OR: groups.map(salesWhereNowWhere) });
  if (filter.region === 'NONE') and.push({ marketRegion: null });
  const region = regionFilter(filter.region);
  if (region) and.push({ marketRegion: region });
  const search = searchFilter(filter.search);
  if (search?.inquiry) and.push(search.inquiry as Prisma.CommercialInquiryWhereInput);
  const customer = text(filter.customer);
  if (customer) and.push({ customerName: customer });
  const from = cairoDayStart(filter.dateFrom);
  if (from) and.push({ createdAt: { gte: from } });
  const sentFrom = cairoDayStart(filter.sentFrom);
  if (sentFrom) and.push({ quotationFlow: { is: { sentToTechnicalOfficeAt: { gte: sentFrom } } } });
  // Created To includes the whole day: before the start of the next Cairo day.
  const to = cairoDayStart(filter.dateTo) ? cairoDayStart(shiftYmd(text(filter.dateTo), 1)) : null;
  if (to) and.push({ createdAt: { lt: to } });
  if (isTransactionType(filter.transactionType)) {
    const typeKey = ['transactionType'];
    // The default type also lists the quotations that never stored one: no metadata at all, no type key (or a null
    // one), or an empty type.
    and.push(
      filter.transactionType === DEFAULT_TRANSACTION_TYPE
        ? {
            OR: [
              { commercialMetadata: { path: typeKey, equals: filter.transactionType } },
              { commercialMetadata: { path: typeKey, equals: Prisma.AnyNull } },
              { commercialMetadata: { path: typeKey, equals: '' } },
              { commercialMetadata: { equals: Prisma.AnyNull } },
            ],
          }
        : { commercialMetadata: { path: typeKey, equals: filter.transactionType } }
    );
  }
  if (flag(filter.hasAttachments)) and.push({ attachments: { some: {} } });
  return { AND: and };
}

/**
 * The Sales owner a list row shows, by the rule of the "Mine" list (salesOwnerWhere): a Sales manager's Change
 * owner, else the Sales user on the path row, else, before it was sent, the assignee or the creator.
 */
export function salesListOwnerRef(r: {
  commercialMetadata: unknown;
  salesAssigneeUserId: string | null;
  createdBy: string | null;
  quotationFlow: { salesUserId: string | null } | null;
}): { userId: string | null; name: string | null } {
  const changed = readSalesOwnerChange(r.commercialMetadata)?.userId;
  if (changed) return { userId: changed, name: null };
  if (r.quotationFlow) return { userId: r.quotationFlow.salesUserId, name: null };
  if (r.salesAssigneeUserId) return { userId: r.salesAssigneeUserId, name: null };
  return { userId: null, name: r.createdBy?.trim() || null };
}

/** Sales: every quotation (current version), sent or not, with where it is now, the counters and its versions. */
export async function listSalesQuotationFlows(filter: FlowListFilter & SalesListFilter & { owner?: unknown }, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sees this list.', 'FORBIDDEN');
  // B1: the list's parameters are checked here (the screen offers the same choices); the owner filter is a Sales
  // manager's, a representative uses Mine / All.
  const refused = salesListParamsRefusal(filter, canChangeSalesOwner(actor));
  if (refused) throw new QuotationFlowError(refused.message, refused.code);
  const prisma = prismaOrThrow();
  const { page, pageSize, skip, take } = pageArgs(filter);
  const ownerWhere = await salesOwnerFilterWhere(filter.owner);
  // A Sales manager with regions assigned lists quotations of those regions only: the scope the dashboard counts with (salesRegionScope.ts).
  const regionScope = await salesRegionScopeOf(prisma, actor, who.id);
  const baseWhere = salesListWhere(filter, { actor, userId: who.id });
  const listWhere: Prisma.CommercialInquiryWhereInput = await withSalesState(regionScope.team && !regionScope.isHeadOfSales ? { AND: [baseWhere, regionScope.regionFilter] } : baseWhere, filter.state);
  // R13-4: 'approval' is the Sales manager's "Waiting for my approval" list (salesApprovalQueue.ts).
  const counterIds =
    filter.counter === 'clarifications' || filter.counter === 'returnRequests'
      ? await counterInquiryIds(filter.counter, 'SALES')
      : filter.counter === 'approval'
        ? await approvalWaitingInquiryIds(actor)
        : null;
  const scoped: Prisma.CommercialInquiryWhereInput = counterIds ? { AND: [listWhere, { id: { in: counterIds } }] } : listWhere;
  // What the reader may open at all (salesRecordScope.ts): the list never names a quotation whose page is refused.
  const readable = await salesRecordWhere(actor, 'read');
  const where: Prisma.CommercialInquiryWhereInput = { AND: [scoped, ownerWhere ?? {}, readable ?? {}] };
  // Every path step and every new version touches the version, so the newest activity comes first.
  const [total, inquiries] = await Promise.all([
    prisma.commercialInquiry.count({ where }),
    prisma.commercialInquiry.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip, take, select: SALES_LIST_SELECT }),
  ]);
  const rows = inquiries.map(salesListRow);
  const owners = inquiries.map(salesListOwnerRef);
  const [decorated, extras, ownerNames, takeable] = await Promise.all([
    decorateRows(rows, who.roles),
    salesRowExtras(rows),
    userNames(owners.map((o) => o.userId)),
    takeableSalesRows(inquiries, actor, who.id),
  ]);
  return {
    page,
    pageSize,
    total,
    rows: decorated.map((r, i) => ({
      ...r,
      ...extras[i],
      /** The quotation's current Sales owner, for the Owner column. */
      salesOwnerName: (owners[i].userId ? ownerNames.get(owners[i].userId!) : owners[i].name) ?? null,
      /** The reader (a Sales representative) may take this unowned quotation of their region (takeOwnershipRefusal). */
      canTakeOwnership: takeable.has(inquiries[i].id),
    })),
  };
}

/**
 * The Sales owner filter (a Sales manager's): the quotations of that Sales user, by the rule of their own "Mine"
 * list. An unknown user lists nothing.
 */
async function salesOwnerFilterWhere(owner: unknown): Promise<Prisma.CommercialInquiryWhereInput | null> {
  const userId = typeof owner === 'string' ? owner.trim() : '';
  if (!userId) return null;
  const user = await prismaOrThrow().userAccount.findUnique({ where: { id: userId }, select: { id: true, fullName: true, email: true } });
  if (!user) return { id: { in: [] } };
  return salesOwnerWhere({ id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [] }, user.id);
}

/**
 * The rows of a list page the reader may take (B1): only for a Sales representative, only rows of their Sales
 * teams' regions that nobody is assigned to, and then the full owner rules over each quotation's versions.
 */
async function takeableSalesRows(rows: SalesInquiryRow[], actor: RequestActor, userId: string): Promise<Set<string>> {
  if (!isSalesRepresentative(actor) || canChangeSalesOwner(actor)) return new Set();
  const prisma = prismaOrThrow();
  const regions = await salesTeamRegions(prisma, userId);
  if (!regions.length) return new Set();
  const candidates = rows.filter(
    (r) =>
      r.marketRegion &&
      regions.includes(r.marketRegion) &&
      !r.salesAssigneeUserId &&
      !readSalesOwnerChange(r.commercialMetadata) &&
      !isVipInquiry(r) &&
      canJoinPath({ quotationFlow: r.quotationFlow, status: r.status, commercialMetadata: r.commercialMetadata })
  );
  if (!candidates.length) return new Set();
  const groupOf = (r: { inquiryGroupKey: string | null; inquiryNumber: string }) => r.inquiryGroupKey || r.inquiryNumber;
  const versions = await prisma.commercialInquiry.findMany({
    where: { OR: candidates.map((c) => ({ OR: [{ inquiryGroupKey: groupOf(c), customerId: c.customerId }, { id: c.id }] })) },
    select: { id: true, versionNo: true, salesAssigneeUserId: true, createdBy: true, commercialMetadata: true, inquiryGroupKey: true, customerId: true },
  });
  const families = candidates.map((c) => versions.filter((v) => v.id === c.id || (v.inquiryGroupKey === groupOf(c) && v.customerId === c.customerId)));
  const owners = await loadSalesOwnersOfFamilies(prisma, families);
  const out = new Set<string>();
  candidates.forEach((c, i) => {
    const refused = takeOwnershipRefusal({
      isSalesRepresentative: true,
      canChangeOwner: false,
      actorRegions: regions,
      quotationRegion: c.marketRegion,
      status: c.status,
      vip: false,
      onSalesPath: true,
      ownerUserIds: owners[i].ownerUserIds,
    });
    if (!refused) out.add(c.id);
  });
  return out;
}

/**
 * For each Sales row: the counter of the department it is in now, when this version was created, and
 * every version of the quotation (newest first) with where each one is.
 */
async function salesRowExtras(rows: ListRow[]) {
  const prisma = prismaOrThrow();
  const groupKeys = [...new Set(rows.map((r) => r.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const loneIds = rows.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId);
  const or: Prisma.CommercialInquiryWhereInput[] = [
    ...(groupKeys.length ? [{ inquiryGroupKey: { in: groupKeys } }] : []),
    ...(loneIds.length ? [{ id: { in: loneIds } }] : []),
  ];
  const eventOr: Prisma.QuotationFlowEventWhereInput[] = [
    ...(groupKeys.length ? [{ inquiryGroupKey: { in: groupKeys } }] : []),
    ...(loneIds.length ? [{ inquiryId: { in: loneIds } }] : []),
  ];
  const [versions, events] = or.length
    ? await Promise.all([
        prisma.commercialInquiry.findMany({
          where: { OR: or },
          orderBy: [{ versionNo: 'desc' }, { createdAt: 'desc' }],
          select: {
            id: true,
            inquiryNumber: true,
            commercialMetadata: true,
            inquiryGroupKey: true,
            versionNo: true,
            isCurrent: true,
            createdAt: true,
            status: true,
            quotationFlow: { select: { stage: true, toStatus: true, holderUserId: true, lastAction: true } },
          },
        }),
        prisma.quotationFlowEvent.findMany({
          where: { OR: eventOr },
          select: { inquiryGroupKey: true, inquiryId: true, action: true, toStage: true, toStatus: true, createdAt: true },
        }),
      ])
    : [[], []];
  const [holderNames, outcomes] = await Promise.all([userNames(versions.map((v) => v.quotationFlow?.holderUserId)), offerOutcomes(versions.map((v) => v.id))]);
  const now = new Date();
  return rows.map((r) => {
    const own = versions.filter((v) => (r.inquiryGroupKey ? v.inquiryGroupKey === r.inquiryGroupKey : v.id === r.inquiryId));
    const ownEvents = events.filter((e) => (r.inquiryGroupKey ? e.inquiryGroupKey === r.inquiryGroupKey : e.inquiryId === r.inquiryId));
    const firstCreated = own.reduce<Date>((min, v) => (v.createdAt < min ? v.createdAt : min), r.inquiry.createdAt);
    const departmentNow = currentDepartmentCounterDetailed({ createdAt: firstCreated, events: ownEvents, now });
    return {
      versionCreatedAt: r.inquiry.createdAt,
      departmentNow: {
        department: departmentNow.department,
        label: departmentNow.department ? COUNTER_DEPARTMENT_LABEL[departmentNow.department] : null,
        workingDays: departmentNow.workingDays,
        clockHours: departmentNow.clockHours,
      },
      versions: own.map((v) => {
        const state = {
          stage: ((v.quotationFlow?.stage as FlowStage | undefined) ?? 'SALES') as FlowStage,
          toStatus: ((v.quotationFlow?.toStatus as FlowToStatus | undefined) ?? 'NOT_SENT') as FlowToStatus,
        };
        const replaced = v.quotationFlow?.lastAction === 'new_version' && state.stage === 'CLOSED';
        return {
          id: v.id,
          inquiryNumber: displayInquiryNumber(v),
          versionNo: v.versionNo,
          isCurrent: v.isCurrent,
          createdAt: v.createdAt,
          stage: state.stage,
          toStatus: state.toStatus,
          whereNow: replaced
            ? 'Replaced by a newer version'
            : !v.quotationFlow && !v.isCurrent
              ? 'Not sent'
              : whereNowLabel(state, v.quotationFlow?.holderUserId ? holderNames.get(v.quotationFlow.holderUserId) : null, v.status, outcomes.get(v.id)),
        };
      }),
    };
  });
}

/** Department boxes: Procurement (waiting for an answer), Costing (released and questions), Planning (released). */
export async function listDepartmentQuotations(department: unknown, filter: FlowListFilter, actor: RequestActor) {
  const who = requireActor(actor);
  const prisma = prismaOrThrow();
  const { page, pageSize, skip, take } = pageArgs(filter);
  let where: Prisma.QuotationFlowWhereInput;
  let order: Prisma.QuotationFlowOrderByWithRelationInput[] = BOX_ORDER;
  if (department === 'procurement') {
    if (!who.roles.procurement) throw new QuotationFlowError('Only Procurement sees this box.', 'FORBIDDEN');
    where = { stage: 'PROCUREMENT' };
  } else if (department === 'costing') {
    if (!who.roles.costing) throw new QuotationFlowError('Only Costing sees this box.', 'FORBIDDEN');
    where = filter.scope === 'questions' ? { stage: 'COSTING_QUESTION' } : filter.scope === 'released' ? { stage: 'COSTING' } : { stage: { in: ['COSTING', 'COSTING_QUESTION'] } };
  } else if (department === 'planning') {
    if (!who.roles.planning) throw new QuotationFlowError('Only Planning sees this list.', 'FORBIDDEN');
    // R13-4: Planning follows every live quotation from the moment it is sent to the Technical Office.
    where = { sentToTechnicalOfficeAt: { not: null } };
    order = [{ lastActionAt: 'desc' }, { id: 'asc' }];
  } else {
    throw new QuotationFlowError('Unknown department.', 'NOT_FOUND');
  }
  const and: Prisma.QuotationFlowWhereInput[] = [{ inquiry: LIVE_INQUIRY }, where];
  const region = regionFilter(filter.region);
  if (region) and.push({ inquiry: { marketRegion: region } });
  const search = searchFilter(filter.search);
  if (search) and.push(search);
  if (department === 'planning') {
    if (typeof filter.status === 'string' && (TO_LIST_STATUSES as string[]).includes(filter.status)) and.push({ toStatus: filter.status as FlowToStatus });
    const owning = owningDepartmentWhere(filter.owningDepartment);
    if (owning) and.push(owning);
    const soFilter = filter.hasSalesOrder === 'true' || filter.hasSalesOrder === true ? 'yes' : filter.hasSalesOrder === 'false' || filter.hasSalesOrder === false ? 'no' : null;
    if (soFilter) {
      const ordered = await inquiriesWithSalesOrders();
      and.push(soFilter === 'yes' ? { inquiryId: { in: [...ordered] } } : { inquiryId: { notIn: [...ordered] } });
    }
  }
  const finalWhere: Prisma.QuotationFlowWhereInput = { AND: and };
  // R13 step 6L: "Late only" in the Procurement and Costing boxes lists the quotations that are late there now, the same rows
  // the overview's late card counts (Planning has no late rule of its own, so its list ignores the filter).
  if (department !== 'planning' && flag(filter.lateOnly)) {
    const late = await lateOnlyPage({ where: finalWhere, order, now: new Date(), skip, take, roles: who.roles, nearOnly: false, department: department === 'procurement' ? 'PROCUREMENT' : 'COSTING' });
    return { page, pageSize, total: late.total, rows: late.rows.map((r) => ({ ...r, salesOrder: null })), ...(late.lateScanLimited ? { lateScanLimited: true } : {}) };
  }
  const [total, rows] = await Promise.all([
    prisma.quotationFlow.count({ where: finalWhere }),
    prisma.quotationFlow.findMany({ where: finalWhere, orderBy: order, skip, take, select: LIST_SELECT }),
  ]);
  const decorated = await decorateRows(rows, who.roles);
  // Only Planning's list shows the Sales Order; the other boxes carry the field empty.
  const orders = department === 'planning' ? await salesOrdersOfRows(rows) : new Map<string, PlanningSalesOrder>();
  return { page, pageSize, total, rows: decorated.map((r) => ({ ...r, salesOrder: orders.get(r.inquiryId) ?? null })) };
}

/** Versions that have a Sales Order (the order stores the version it was created from). */
async function inquiriesWithSalesOrders(): Promise<Set<string>> {
  const rows = await prismaOrThrow().epcSalesOrder.findMany({ where: { inquiryId: { not: null } }, select: { inquiryId: true }, distinct: ['inquiryId'] });
  return new Set(rows.map((r) => r.inquiryId as string));
}

export interface PlanningSalesOrder {
  id: string;
  salesOrderNumber: string;
  status: string;
  /** Rev.0, Rev.1, ... as the Order Release queue shows it. */
  revisionNo: number;
  amendmentPending: boolean;
}

/**
 * The newest Sales Order of each row's quotation (any of its versions), keyed by the row's version id. The versions of a quotation are those
 * familyInquiryIds names (the group key AND the customer: another customer can share an old key), read here for the whole list at once.
 */
async function salesOrdersOfRows(rows: Array<{ inquiryId: string }>): Promise<Map<string, PlanningSalesOrder>> {
  const prisma = prismaOrThrow();
  const select = { id: true, inquiryNumber: true, inquiryGroupKey: true, customerId: true } as const;
  const own = rows.length ? await prisma.commercialInquiry.findMany({ where: { id: { in: rows.map((r) => r.inquiryId) } }, select }) : [];
  const groupOf = (v: { inquiryGroupKey: string | null; inquiryNumber: string }) => v.inquiryGroupKey || v.inquiryNumber;
  const groups = [...new Set(own.map(groupOf))];
  const family = groups.length
    ? await prisma.commercialInquiry.findMany({ where: { customerId: { in: own.map((o) => o.customerId) }, OR: [{ inquiryGroupKey: { in: groups } }, { inquiryNumber: { in: groups } }] }, select })
    : [];
  const ownById = new Map(own.map((o) => [o.id, o]));
  const idsOf = (r: { inquiryId: string }) => {
    const me = ownById.get(r.inquiryId);
    if (!me) return [r.inquiryId];
    const group = groupOf(me);
    return [r.inquiryId, ...family.filter((v) => v.customerId === me.customerId && (v.inquiryGroupKey === group || v.inquiryNumber === group)).map((v) => v.id)];
  };
  const allIds = [...new Set(rows.flatMap(idsOf))];
  const orders = allIds.length
    ? await prisma.epcSalesOrder.findMany({
        where: { inquiryId: { in: allIds } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, inquiryId: true, salesOrderNumber: true, status: true },
      })
    : [];
  const shown = new Map<string, (typeof orders)[number]>();
  for (const r of rows) {
    const ids = new Set(idsOf(r));
    const newest = orders.find((o) => o.inquiryId && ids.has(o.inquiryId));
    if (newest) shown.set(r.inquiryId, newest);
  }
  const marks = await revisionMarksOfOrders(prisma, [...new Set([...shown.values()].map((o) => o.id))]);
  return new Map([...shown].map(([inquiryId, o]) => [inquiryId, { id: o.id, salesOrderNumber: o.salesOrderNumber, status: o.status, ...marks.get(o.id)! }]));
}

// ---------------------------------------------------------------------------------------------
// Dashboards

const OPEN_TO_STATUSES: FlowToStatus[] = ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD'];
/** The steps that finish a Technical Office round (one list, in src/domain/technicalOfficeMetrics.ts). */
const FINISH_ACTIONS: string[] = [...FINISH_ACTION_NAMES];

export async function regionOfInquiries(ids: string[]) {
  const prisma = prismaOrThrow();
  if (ids.length === 0) return new Map<string, QuotationMarketRegion | null>();
  const rows = await prisma.commercialInquiry.findMany({ where: { id: { in: ids } }, select: { id: true, marketRegion: true } });
  return new Map(rows.map((r) => [r.id, r.marketRegion]));
}

/**
 * Open quotations that may be late: those held by someone (any age, the manager also needs their age)
 * and, of the rest, only rounds that started at least 3 days ago. Returns the round counter for each.
 */
export async function openRoundCounters(now: Date, extra: Prisma.QuotationFlowWhereInput = {}) {
  const prisma = prismaOrThrow();
  const rows = await prisma.quotationFlow.findMany({
    where: { AND: [{ inquiry: LIVE_INQUIRY, stage: { in: OPEN_STAGES } }, { sentToTechnicalOfficeAt: { lte: new Date(now.getTime() - LATE_MIN_WALL_MS) } }, extra] },
    select: { ...ROUND_REF_SELECT, holderUserId: true, toStatus: true },
  });
  return { rows, counters: await technicalOfficeCounters(rows, now) };
}

function countBy<T extends { _count: { _all: number } }>(groups: T[], match: (g: T) => boolean): number {
  return groups.filter(match).reduce((n, g) => n + g._count._all, 0);
}

/**
 * Engineer dashboard: the four numbers over the box (in the box, my work, on hold, late), plus my day.
 * Counts come from grouped counts; only rounds old enough to be late get their counter worked out.
 */
export async function getTechnicalOfficeEngineerDashboard(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const now = new Date();
  const since = cairoStartOfToday(now);
  const live = { inquiry: LIVE_INQUIRY };
  const weekStart = cairoDayStart(cairoWeekStartYmd(now)) ?? since;
  const ours = await officeRegionWhere(who);
  const [open, mine, urgentInBox, myDoneToday, late, myDoneWeek, myHeld, myVip] = await Promise.all([
    prisma.quotationFlow.groupBy({ by: ['stage', 'toStatus'], where: { AND: [{ ...live, stage: { in: OPEN_STAGES } }, ours] }, _count: { _all: true } }),
    prisma.quotationFlow.groupBy({ by: ['stage', 'toStatus'], where: { ...live, holderUserId: who.id, stage: { in: OPEN_STAGES } }, _count: { _all: true } }),
    prisma.quotationFlow.count({ where: { AND: [{ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: { ...LIVE_INQUIRY, priority: 'URGENT' } }, ours] } }),
    // Once per version and step, as the "Finished today" list counts them.
    prisma.quotationFlowEvent.findMany({
      where: { actorUserId: who.id, createdAt: { gte: since }, action: { in: FINISH_ACTIONS } },
      distinct: ['inquiryId', 'action'],
      select: { action: true },
    }),
    openRoundCounters(now, ours),
    prisma.quotationFlowEvent.findMany({
      where: { actorUserId: who.id, createdAt: { gte: weekStart }, action: { in: FINISH_ACTIONS } },
      distinct: ['inquiryId', 'action'],
      select: { action: true },
    }),
    prisma.quotationFlow.findMany({
      where: { ...live, holderUserId: who.id, stage: { in: OPEN_STAGES } },
      select: { ...ROUND_REF_SELECT, toStatus: true, inquiry: { select: { inquiryNumber: true, commercialMetadata: true } } },
    }),
    prisma.technicalOfficeRequest.count({
      where: { assignedToUserId: who.id, cancelledAt: null, customCableState: { in: ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'] } },
    }),
  ]);
  const done = (a: string) => myDoneToday.filter((e) => e.action === a).length;
  // Item 17: my own rounds' counters, for "close to the limit" and my oldest quotation.
  const myCounters = await technicalOfficeCounters(myHeld, now);
  const myNear = myHeld.filter((r) => {
    return Boolean(myCounters.get(r.id)?.closeToLimit);
  }).length;
  const oldestHeld = [...myHeld].sort((a, b) => (myCounters.get(b.id)?.days ?? 0) - (myCounters.get(a.id)?.days ?? 0))[0];
  const sectionHead = await sectionHeadFigures(actor);
  const lateRows = late.rows.filter((r) => late.counters.get(r.id)?.late);
  const mineInProgress = countBy(mine, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_PROGRESS');
  const mineOnHold = countBy(mine, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'ON_HOLD');
  const mineAtProcurement = countBy(mine, (g) => g.stage === 'PROCUREMENT');
  return {
    inBox: countBy(open, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_BOX'),
    urgentInBox,
    myWork: mineInProgress + mineOnHold + mineAtProcurement,
    mineInProgress,
    mineOnHold,
    mineAtProcurement,
    /** Everyone's quotations on hold at the Technical Office. */
    onHold: countBy(open, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'ON_HOLD'),
    /** Every open quotation past the due working days. */
    late: lateRows.length,
    mineLate: lateRows.filter((r) => r.holderUserId === who.id).length,
    releasedToday: done('release'),
    returnedToday: done('return_to_sales'),
    rejectedToday: done('reject'),
    /** Item 15: what I finished (submitted) today and this week (Sunday to now). */
    doneToday: myDoneToday.length,
    doneThisWeek: myDoneWeek.length,
    mineNearLimit: myNear,
    myOldest: oldestHeld
      ? { inquiryId: oldestHeld.inquiryId, number: displayInquiryNumber(oldestHeld.inquiry), days: myCounters.get(oldestHeld.id)?.days ?? 0 }
      : null,
    /** VIP custom cable requests assigned to me and still with the office. */
    myVipRequests: myVip,
    /** Only for a Section Head. */
    ...(sectionHead ? { sectionHead } : {}),
  };
}

/** A Section Head's figures: the own team's open quotations and the cables waiting for their decision; or why there are none. */
async function sectionHeadFigures(actor: RequestActor): Promise<{ teamOpen: number; cablesWaiting: number; note: string | null } | null> {
  const team = await sectionHeadTeamOf(actor);
  if (team === undefined) return null;
  if (team === null) return { teamOpen: 0, cablesWaiting: 0, note: SECTION_HEAD_NEEDS_TEAM };
  // Loaded when needed: the cable library reads this module.
  const { countCablesToDecide } = await import('./cableLibrary/quotationCablesWaiting');
  const [teamOpen, cablesWaiting] = await Promise.all([
    prismaOrThrow().quotationFlow.count({ where: { AND: [{ inquiry: LIVE_INQUIRY, stage: { in: OPEN_STAGES } }, teamWorkWhere(team)] } }),
    countCablesToDecide(actor),
  ]);
  return { teamOpen, cablesWaiting, note: null };
}

const MANAGER_CACHE_MS = 10_000;
// One answer per set of regions: a regional manager and the manager of the whole office never share one.
const managerCache = new Map<string, { at: number; signature: string; value: Awaited<ReturnType<typeof buildManagerDashboard>> }>();

/** For tests: forget the cached manager dashboard. */
export function resetTechnicalOfficeDashboardCache() {
  managerCache.clear();
}

/**
 * Manager dashboard: received today by region and in total, status cards, teams by region with their
 * engineers, completion. Polled every 30 s by every open screen, so it is built from grouped counts,
 * only the held quotations (and rounds old enough to be late) get a counter, and the answer is kept for
 * 10 s unless a step changed any quotation's path since (checked with one small query).
 */
export async function getTechnicalOfficeManagerDashboard(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const nowMs = Date.now();
  const sig = await prisma.quotationFlow.aggregate({ _max: { updatedAt: true }, _count: { _all: true } });
  // The Cairo day is part of the key, so today's numbers start fresh at midnight.
  const signature = `${cairoStartOfToday(new Date(nowMs)).getTime()}:${sig._max.updatedAt?.getTime() ?? 0}:${sig._count._all}`;
  const key = who.roles.admin ? '' : (await technicalOfficeRegionsOf(who.id)).sort().join(',');
  const kept = managerCache.get(key);
  if (kept && kept.signature === signature && nowMs - kept.at < MANAGER_CACHE_MS) return kept.value;
  const value = await buildManagerDashboard(actor);
  managerCache.set(key, { at: nowMs, signature, value });
  return value;
}

async function buildManagerDashboard(actor: RequestActor) {
  const prisma = prismaOrThrow();
  const now = new Date();
  const since = cairoStartOfToday(now);
  const live = { inquiry: LIVE_INQUIRY };
  const ours = await officeRegionWhere(requireActor(actor));
  const limited = Object.keys(ours).length > 0;
  const [statusGroups, boxByRegion, urgentOpen, allTodayEvents, held, oldUnheld, engineers] = await Promise.all([
    prisma.quotationFlow.groupBy({
      by: ['stage', 'toStatus'],
      where: { AND: [{ ...live, OR: [{ stage: { in: OPEN_STAGES } }, { stage: 'SALES', toStatus: 'RETURNED_TO_SALES' }] }, ours] },
      _count: { _all: true },
    }),
    prisma.commercialInquiry.groupBy({
      by: ['marketRegion'],
      where: { ...LIVE_INQUIRY, quotationFlow: { is: { AND: [{ stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' }, ours] } } },
      _count: { _all: true },
    }),
    prisma.quotationFlow.count({ where: { AND: [{ stage: { in: OPEN_STAGES }, inquiry: { ...LIVE_INQUIRY, priority: 'URGENT' } }, ours] } }),
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: since }, action: { in: ['send_to_technical_office', 'take', 'assign', ...FINISH_ACTIONS] } },
      select: { action: true, inquiryId: true, inquiryGroupKey: true, versionNo: true, actorUserId: true, createdAt: true },
    }),
    prisma.quotationFlow.findMany({
      where: { AND: [{ ...live, stage: { in: OPEN_STAGES }, holderUserId: { not: null } }, ours] },
      select: { ...ROUND_REF_SELECT, holderUserId: true, stage: true, toStatus: true },
    }),
    prisma.quotationFlow.findMany({
      // Rounds old enough to be near the limit or late (working time is never more than clock time).
      where: { AND: [{ ...live, stage: { in: OPEN_STAGES }, holderUserId: null, sentToTechnicalOfficeAt: { lte: new Date(now.getTime() - NEAR_MIN_WALL_MS + WALL_PREFILTER_SLACK_MS) } }, ours] },
      select: { ...ROUND_REF_SELECT, toStatus: true },
    }),
    listTechnicalOfficeEngineers(actor),
  ]);
  const counters = await technicalOfficeCounters([...held, ...oldUnheld], now);
  const ourIds = limited
    ? new Set((await prisma.quotationFlow.findMany({ where: { AND: [{ inquiryId: { in: allTodayEvents.map((e) => e.inquiryId) } }, ours] }, select: { inquiryId: true } })).map((r) => r.inquiryId))
    : null;
  const todayEvents = ourIds ? allTodayEvents.filter((e) => ourIds.has(e.inquiryId)) : allTodayEvents;

  // "Received today" counts each arrival once per version; a version that came back again is an update.
  const sends = todayEvents.filter((x) => x.action === 'send_to_technical_office').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const sendGroups = [...new Set(sends.map((e) => e.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const [regions, earlierRounds] = await Promise.all([
    regionOfInquiries([...new Set(sends.map((e) => e.inquiryId))]),
    sendGroups.length
      ? prisma.quotationFlowEvent.groupBy({ by: ['inquiryGroupKey'], where: { createdAt: { lt: since }, action: 'send_to_technical_office', inquiryGroupKey: { in: sendGroups } } })
      : Promise.resolve([] as Array<{ inquiryGroupKey: string | null }>),
  ]);
  const roundsBefore = new Set(earlierRounds.map((g) => g.inquiryGroupKey));
  const arrivals = new Map<string, { region: QuotationMarketRegion | null; isUpdate: boolean }>();
  const seenToday = new Set<string>();
  for (const e of sends) {
    const key = e.inquiryGroupKey || e.inquiryId;
    const isUpdate = e.versionNo > 1 || roundsBefore.has(e.inquiryGroupKey) || seenToday.has(key);
    seenToday.add(key);
    arrivals.set(`${e.inquiryId}:${e.createdAt.getTime()}`, { region: regions.get(e.inquiryId) ?? null, isUpdate });
  }
  const receivedByRegion = {
    LOCAL: { new: 0, updates: 0, done: 0 },
    EXPORT_EUROPE: { new: 0, updates: 0, done: 0 },
    EXPORT_AFRICA: { new: 0, updates: 0, done: 0 },
  } as Record<QuotationMarketRegion, { new: number; updates: number; done: number }>;
  for (const a of arrivals.values()) {
    if (!a.region) continue;
    receivedByRegion[a.region][a.isUpdate ? 'updates' : 'new'] += 1;
  }
  // What was done today, counted once per version, whatever happened to the version since (a new
  // version made later the same day does not take it off). The "Finished today" list reads the same steps.
  const count = (...actions: string[]) => new Set(todayEvents.filter((e) => actions.includes(e.action)).map((e) => e.inquiryId)).size;
  const receivedToday = arrivals.size;
  // Per arrival: an arrival today is finished once a release, return or reject for that version follows it.
  const lastFinishOf = new Map<string, number>();
  for (const e of todayEvents) {
    if (!FINISH_ACTIONS.includes(e.action)) continue;
    lastFinishOf.set(e.inquiryId, Math.max(lastFinishOf.get(e.inquiryId) ?? 0, e.createdAt.getTime()));
  }
  let finishedOfReceivedToday = 0;
  for (const [key, arrival] of arrivals) {
    const cut = key.lastIndexOf(':');
    if ((lastFinishOf.get(key.slice(0, cut)) ?? 0) > Number(key.slice(cut + 1))) {
      finishedOfReceivedToday += 1;
      // Item 16: done and not done per region (not done = received today and still open).
      if (arrival.region) receivedByRegion[arrival.region].done += 1;
    }
  }
  const workedOnToday = new Set(todayEvents.filter((e) => e.action === 'take' || e.action === 'assign').map((e) => e.inquiryId)).size;

  const lateCount = [...held, ...oldUnheld].filter((r) => counters.get(r.id)?.late).length;
  // Within one working day of the limit, still running (on hold does not count down).
  const nearLimit = [...held, ...oldUnheld].filter((r) => {
    return Boolean(counters.get(r.id)?.closeToLimit);
  }).length;
  const status = {
    inBox: countBy(statusGroups, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_BOX'),
    inProgress: countBy(statusGroups, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'IN_PROGRESS'),
    onHold: countBy(statusGroups, (g) => g.stage === 'TECHNICAL_OFFICE' && g.toStatus === 'ON_HOLD'),
    atProcurement: countBy(statusGroups, (g) => g.stage === 'PROCUREMENT'),
    returnedToSales: countBy(statusGroups, (g) => g.stage === 'SALES' && g.toStatus === 'RETURNED_TO_SALES'),
    releasedToday: count('release'),
    rejectedToday: count('reject'),
    urgentOpen,
    late: lateCount,
    nearLimit,
  };
  const openTotal = status.inBox + status.inProgress + status.onHold + status.atProcurement;

  const engineerColumns = engineers.map((eng) => {
    const theirs = held.filter((r) => r.holderUserId === eng.id);
    const days = theirs.map((r) => counters.get(r.id)?.days ?? 0);
    return {
      userId: eng.id,
      name: eng.name,
      teamName: eng.teamName,
      marketRegion: eng.marketRegion,
      isManager: eng.isManager,
      open: theirs.length,
      inProgress: theirs.filter((r) => r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'IN_PROGRESS').length,
      onHold: theirs.filter((r) => r.stage === 'TECHNICAL_OFFICE' && r.toStatus === 'ON_HOLD').length,
      atProcurement: theirs.filter((r) => r.stage === 'PROCUREMENT').length,
      late: theirs.filter((r) => counters.get(r.id)?.late).length,
      finishedToday: todayEvents.filter((e) => e.actorUserId === eng.id && FINISH_ACTIONS.includes(e.action)).length,
      /** Technical Office working days of the oldest quotation they hold (this round), or null. */
      oldestDays: days.length ? Math.max(...days) : null,
    };
  });
  const boxOf = (region: QuotationMarketRegion | null) => boxByRegion.find((g) => g.marketRegion === region)?._count._all ?? 0;
  const teams: Array<{ marketRegion: QuotationMarketRegion | null; label: string; inBox: number; engineers: typeof engineerColumns }> = MARKET_REGIONS.map((region) => ({
    marketRegion: region,
    label: REGION_LABEL[region],
    inBox: boxOf(region),
    engineers: engineerColumns.filter((e) => e.marketRegion === region),
  }));
  const noTeam = engineerColumns.filter((e) => !e.marketRegion);
  if (noTeam.length > 0 || boxOf(null) > 0) teams.push({ marketRegion: null, label: 'No team', inBox: boxOf(null), engineers: noTeam });

  const newToday = Object.values(receivedByRegion).reduce((n, r) => n + r.new, 0);
  const updatesToday = Object.values(receivedByRegion).reduce((n, r) => n + r.updates, 0);
  return {
    generatedAt: now.toISOString(),
    receivedToday,
    workedOnToday,
    finishedToday: count(...FINISH_ACTIONS),
    releasedToday: status.releasedToday,
    returnedToday: count('return_to_sales'),
    rejectedToday: status.rejectedToday,
    // Of the quotations that reached the box today, the share already finished today (never above 100%).
    completionPercent: receivedToday > 0 ? Math.min(100, Math.round((finishedOfReceivedToday / receivedToday) * 100)) : null,
    finishedOfReceivedToday,
    receivedByRegion,
    newToday,
    updatesToday,
    openTotal,
    status,
    teams,
    engineers: engineerColumns,
    openStatuses: OPEN_TO_STATUSES,
  };
}

// ---------------------------------------------------------------------------------------------
// Copy to a new version while the earlier version is on the path

/**
 * Sales copied a version that was on the Technical Office path to a new version. The earlier version
 * leaves the path: its round ends (the time from now until Sales sends again counts as Sales time),
 * nobody holds it, and whoever held it (or the manager) hears about the new version.
 */
export async function closeQuotationFlowForNewVersion(previousInquiryId: string, newInquiry: { id: string; versionNo: number }, actor: RequestActor) {
  const prisma = getPrisma();
  if (!prisma) return;
  const who = { id: actor.id || 'system', name: actor.name || actor.email || 'Someone' };
  // A step by an engineer, Procurement or Costing may land at the same moment: write only over the
  // state that was read, and read again if it moved.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const flow = await prisma.quotationFlow.findUnique({
      where: { inquiryId: previousInquiryId },
      include: { inquiry: { select: { inquiryNumber: true, commercialMetadata: true, customerName: true, marketRegion: true, priority: true } } },
    });
    if (!flow || !flow.sentToTechnicalOfficeAt) return;
    const now = new Date();
    if (flow.stage === 'CLOSED') {
      // Rejected (or already replaced): the version keeps its state, but the quotation is open again
      // with Sales. Without this step the counters and the tracker would stay stopped at the reject.
      await prisma.quotationFlowEvent.create({
        data: {
          flowId: flow.id,
          inquiryId: previousInquiryId,
          inquiryGroupKey: flow.inquiryGroupKey,
          versionNo: flow.versionNo,
          action: 'new_version',
          department: 'SALES',
          fromStage: flow.stage,
          toStage: 'SALES',
          fromStatus: flow.toStatus,
          toStatus: 'NOT_SENT',
          actorUserId: who.id,
          actorName: who.name,
          comment: `Copied to V${newInquiry.versionNo}.`,
        },
      });
      return;
    }
    const closed = await prisma.$transaction(async (tx) => {
      const moved = await tx.quotationFlow.updateMany({
        where: { id: flow.id, stage: flow.stage, toStatus: flow.toStatus, holderUserId: flow.holderUserId, lastActionAt: flow.lastActionAt },
        data: { stage: 'CLOSED', holderUserId: null, lastAction: 'new_version', lastActionAt: now, lastComment: null },
      });
      if (moved.count === 0) return false;
      await tx.quotationFlowEvent.create({
        data: {
          flowId: flow.id,
          inquiryId: previousInquiryId,
          inquiryGroupKey: flow.inquiryGroupKey,
          versionNo: flow.versionNo,
          action: 'new_version',
          department: 'SALES',
          fromStage: flow.stage,
          // For the counters the quotation is with Sales again until the new version is sent.
          toStage: 'SALES',
          fromStatus: flow.toStatus,
          toStatus: 'NOT_SENT',
          actorUserId: who.id,
          actorName: who.name,
          comment: `Copied to V${newInquiry.versionNo}.`,
        },
      });
      return true;
    });
    if (!closed) continue;
    if (flow.stage === 'SALES') return;
    await notifyQuotationFlow({
      action: 'new_version',
      inquiryId: newInquiry.id,
      inquiryNumber: displayInquiryNumber(flow.inquiry),
      versionNo: newInquiry.versionNo,
      customerName: flow.inquiry.customerName,
      actorUserId: who.id,
      actorName: who.name,
      comment: '',
      answer: null,
      priority: flow.inquiry.priority as QuotationPriority,
      marketRegion: flow.inquiry.marketRegion as QuotationMarketRegion | null,
      salesUserId: flow.salesUserId,
      holderUserId: null,
      previousHolderUserId: flow.holderUserId,
      targetUserId: null,
      previousStage: flow.stage,
    });
    return;
  }
  throw new Error('The earlier version kept changing while Sales copied it; it was not closed on the Technical Office path.');
}
