/**
 * Technical Office path for Sales quotations: the server side of src/domain/quotationFlow.ts.
 *
 * Every step is one conditional update on the version's QuotationFlow row (so two people cannot take
 * the same quotation), one event row, the write lock mirrored into the version's metadata, and the
 * notifications (bell + email, and WhatsApp once it is set up).
 */

import { canCalculateInquiry } from '../domain/inquiryProcessCommands';
import { Prisma, type QuotationMarketRegion, type QuotationPriority } from '@prisma/client';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import {
  ACTION_LABEL,
  availableFlowActions,
  compareBoxRows,
  computeFlowCounters,
  COUNTER_DEPARTMENT_LABEL,
  currentDepartmentCounter,
  containerStudyShownByDefault,
  FLOW_LOCK_META_KEY,
  flowActorRoles,
  FlowRuleError,
  isFlowAction,
  isMarketRegion,
  isPriority,
  planFlowTransition,
  REGION_LABEL,
  STAGE_LABEL,
  TO_STATUS_LABEL,
  whereNowLabel,
  type FlowAction,
  type FlowActorRoles,
  type FlowLockMeta,
  type FlowStage,
  type FlowState,
  type FlowToStatus,
} from '../domain/quotationFlow';
import { LINE_ATTACHMENT_KIND_TECHNICAL_OFFER } from '../domain/inquiryLineAttachments';
import { TECHNICAL_OFFICE_ROLES, notifyQuotationFlow } from './quotationFlowNotifications';
import { getQuotationTechnicalSummary } from './quotationFlowReleaseSummary';

type Code = 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID_STATE' | 'VALIDATION_FAILED' | 'REASON_REQUIRED' | 'ASSIGNEE_REQUIRED' | 'UNAUTHORIZED' | 'DB_UNAVAILABLE';

export class QuotationFlowError extends Error {
  constructor(message: string, public readonly code: Code, public readonly details?: Record<string, unknown>) {
    super(message);
    this.name = 'QuotationFlowError';
  }
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'DB_UNAVAILABLE');
  return prisma;
}

function requireActor(actor: RequestActor): { id: string; roles: FlowActorRoles; name: string } {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot use the Technical Office path.', 'FORBIDDEN');
  return { id: actor.id, roles: flowActorRoles(actor), name: actor.name || actor.email || actor.username || 'Someone' };
}

/**
 * Costing's questions and answers are about prices. Only Sales, Costing and admins read them;
 * the Technical Office, Procurement and Planning see that the step happened, without the text.
 */
const COSTING_TALK_ACTIONS = new Set(['send_to_costing', 'costing_reply', 'costing_complete']);
function seesCostingTalk(roles: FlowActorRoles): boolean {
  return roles.sales || roles.costing || roles.admin;
}
function visibleComment(roles: FlowActorRoles, action: string | null | undefined, comment: string | null | undefined): string | null {
  if (!comment) return null;
  if (action && COSTING_TALK_ACTIONS.has(action) && !seesCostingTalk(roles)) return null;
  return comment;
}

/** Eland (VIP Fast Track) inquiries keep their own flow and never enter the Technical Office path. */
const VIP_NOT_ON_PATH = 'This is a VIP Fast Track (Eland) inquiry. It keeps its own flow and does not go through the Technical Office path.';
function isVipInquiry(version: { commercialMetadata: unknown }): boolean {
  return canCalculateInquiry(version);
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

function cairoStartOfToday(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  // Cairo midnight: try +02:00 and +03:00 and keep the one that is still the same Cairo date.
  for (const offset of ['+02:00', '+03:00']) {
    const candidate = new Date(`${parts}T00:00:00${offset}`);
    const check = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(candidate);
    if (check === parts) return candidate;
  }
  return new Date(`${parts}T00:00:00+02:00`);
}

async function userNames(ids: Array<string | null | undefined>): Promise<Map<string, string>> {
  const prisma = prismaOrThrow();
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  if (unique.length === 0) return new Map();
  const rows = await prisma.userAccount.findMany({ where: { id: { in: unique } }, select: { id: true, fullName: true, email: true } });
  return new Map(rows.map((r) => [r.id, r.fullName || r.email || r.id]));
}

const ENGINEER_ROLES = TECHNICAL_OFFICE_ROLES;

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
  return rows.map((r) => {
    const team = r.orgTeamMemberships.find((m) => m.team.department.code === 'TECHNICAL_OFFICE')?.team;
    return {
      id: r.id,
      name: r.fullName || r.email,
      isManager: r.roles.some((x) => x.role.code === 'TECHNICAL_OFFICE_MANAGER'),
      teamName: team?.name ?? null,
      marketRegion: team?.marketRegion ?? null,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Loading a version and its path

async function loadVersion(inquiryId: string) {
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
      salesAssigneeUserId: true,
      commercialMetadata: true,
      quotationFlow: true,
      _count: { select: { lines: true } },
    },
  });
  if (!inquiry) throw new QuotationFlowError(`Quotation ${inquiryId} was not found.`, 'NOT_FOUND');
  return inquiry;
}

type LoadedVersion = Awaited<ReturnType<typeof loadVersion>>;

function stateOf(version: LoadedVersion): FlowState {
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
  if (!candidate && version.inquiryGroupKey) {
    const earlier = await prisma.quotationFlow.findFirst({
      where: { inquiryGroupKey: version.inquiryGroupKey, lastHolderUserId: { not: null }, inquiryId: { not: version.id } },
      orderBy: { versionNo: 'desc' },
      select: { lastHolderUserId: true },
    });
    candidate = earlier?.lastHolderUserId ?? null;
  }
  if (!candidate) return null;
  return (await isActiveTechnicalOfficeUser(candidate)) ? candidate : null;
}

/** Lines still missing the technical offer file the engineer uploads (a TDS per cable). */
export async function linesMissingEngineerTechnicalOffer(inquiryId: string): Promise<number[]> {
  const prisma = prismaOrThrow();
  const lines = await prisma.commercialInquiryLine.findMany({
    where: { inquiryId },
    orderBy: { lineNumber: 'asc' },
    select: { lineNumber: true, attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { source: true } } },
  });
  return lines.filter((l) => !l.attachments.some((a) => a.source === 'MANUAL_UPLOAD')).map((l) => l.lineNumber);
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
          // Ids only: the file bytes are read just for the lines that match.
          attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER, source: 'MANUAL_UPLOAD' }, select: { id: true } },
        },
      },
    },
  });
  if (!previous) return;
  const lines = await tx.commercialInquiryLine.findMany({
    where: { inquiryId: version.id },
    select: { id: true, lineNumber: true, materialNumber: true, attachments: { where: { kind: LINE_ATTACHMENT_KIND_TECHNICAL_OFFER }, select: { id: true } } },
  });
  for (const line of lines) {
    if (line.attachments.length > 0) continue;
    // Only the same Cable Master cable on the same line keeps its file. A free-text cable has no
    // material number to prove it is the same cable, so the engineer uploads its file again.
    const material = (line.materialNumber || '').trim();
    if (!material) continue;
    const match = previous.lines.find((p) => p.lineNumber === line.lineNumber && (p.materialNumber || '').trim() === material);
    const fileId = match?.attachments[0]?.id;
    if (!fileId) continue;
    const file = await tx.commercialInquiryLineAttachment.findUnique({ where: { id: fileId } });
    if (!file) continue;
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
  marketRegion?: unknown;
  priority?: unknown;
}

function departmentOfAction(action: FlowAction): string {
  if (action === 'send_to_technical_office' || action === 'send_to_costing') return 'SALES';
  if (action === 'procurement_reply') return 'PROCUREMENT';
  if (action === 'costing_reply' || action === 'costing_complete') return 'COSTING';
  return 'TECHNICAL_OFFICE';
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
    if (version._count.lines === 0) throw new QuotationFlowError('Add at least one cable before sending to the Technical Office.', 'VALIDATION_FAILED');
  }
  if ((action === 'assign' || action === 'delegate') && targetUserId && !(await isActiveTechnicalOfficeUser(targetUserId))) {
    throw new QuotationFlowError('That person is not an active Technical Office engineer.', 'VALIDATION_FAILED');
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
      previousEngineerId: action === 'send_to_technical_office' ? await previousEngineer(version) : null,
    });
  } catch (err) {
    if (err instanceof FlowRuleError) throw new QuotationFlowError(err.message, err.code);
    throw err;
  }

  if (action === 'release') {
    const missing = await linesMissingEngineerTechnicalOffer(version.id);
    if (missing.length > 0) {
      throw new QuotationFlowError(
        `Upload the technical offer (TDS) for every cable before release. Missing: line ${missing.join(', ')}.`,
        'VALIDATION_FAILED',
        { missingLines: missing }
      );
    }
  }

  const next = transition.next;
  const now = new Date();
  const sentOnce = action === 'send_to_technical_office' || (version.quotationFlow?.sentToTechnicalOfficeAt ?? null) !== null;

  await prisma.$transaction(async (tx) => {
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
          salesUserId: who.roles.sales ? who.id : version.salesAssigneeUserId,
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
        comment: comment || null,
        answer,
      },
    });
    // Change only the lock key, on the metadata as it is now (read under a row lock), so nothing
    // another screen saved since this step started is lost.
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${version.id} FOR UPDATE`;
    const fresh = await tx.commercialInquiry.findUnique({ where: { id: version.id }, select: { commercialMetadata: true } });
    const metadata = metadataRecord(fresh?.commercialMetadata);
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
  }).catch((err: unknown) => {
    if ((err as { code?: string })?.code === 'P2002') {
      throw new QuotationFlowError('This quotation was changed by someone else. Refresh and try again.', 'CONFLICT');
    }
    throw err;
  });

  // The release notice says how many drums and containers the Technical Office handed over.
  // A failure to count never stops the release, which is already saved.
  const technicalSummary = action === 'release' ? await getQuotationTechnicalSummary(version.id).catch(() => null) : null;

  await notifyQuotationFlow({
    action,
    inquiryId: version.id,
    inquiryNumber: version.inquiryNumber,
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
    targetUserId,
    technicalSummary,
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
          select: { id: true, inquiryNumber: true, versionNo: true, isCurrent: true, createdAt: true, createdBy: true, quotationFlow: { select: { stage: true, toStatus: true } } },
        })
      : Promise.resolve([]),
  ]);
  // The big counter starts at the first version (the versions come newest first).
  const first = versions.length ? versions[versions.length - 1] : null;
  const createdAt = first ? first.createdAt : version.createdAt;
  const createdBy = (first ? first.createdBy : version.createdBy) || null;
  const [names, contacts, technicalSummary] = await Promise.all([
    userNames([state.holderUserId, version.quotationFlow?.salesUserId, ...events.map((e) => e.targetUserId)]),
    trackerContacts(events.map((e) => e.actorUserId), createdBy),
    getQuotationTechnicalSummary(version.id).catch(() => null),
  ]);
  const counters = computeFlowCounters({ createdAt, events, now: new Date() });
  const onPath = !isVipInquiry(version);
  const actions = version.isCurrent && onPath && version.status !== 'CANCELLED' && version.status !== 'CLOSED' ? availableFlowActions(state, who.id, who.roles) : [];
  return {
    inquiryId: version.id,
    inquiryNumber: version.inquiryNumber,
    versionNo: version.versionNo,
    isCurrent: version.isCurrent,
    customerName: version.customerName,
    projectName: version.projectName,
    marketRegion: version.marketRegion,
    marketRegionLabel: version.marketRegion ? REGION_LABEL[version.marketRegion] : null,
    priority: version.priority,
    stage: state.stage,
    stageLabel: STAGE_LABEL[state.stage],
    toStatus: state.toStatus,
    toStatusLabel: TO_STATUS_LABEL[state.toStatus],
    whereNow: whereNowLabel(state, state.holderUserId ? names.get(state.holderUserId) : null),
    holderUserId: state.holderUserId,
    holderName: state.holderUserId ? names.get(state.holderUserId) ?? null : null,
    salesUserName: version.quotationFlow?.salesUserId ? names.get(version.quotationFlow.salesUserId) ?? null : null,
    lastComment: visibleComment(who.roles, version.quotationFlow?.lastAction, version.quotationFlow?.lastComment),
    stageEnteredAt: version.quotationFlow?.stageEnteredAt ?? null,
    sentToTechnicalOfficeAt: version.quotationFlow?.sentToTechnicalOfficeAt ?? null,
    /** False for Eland (VIP Fast Track) inquiries, which keep their own flow. */
    onTechnicalOfficePath: onPath,
    counters,
    availableActions: actions,
    containerStudyShownByDefault: containerStudyShownByDefault(version.marketRegion),
    /** The tracker's first step: when the first version was made, and by whom. */
    created: { at: createdAt, byName: createdBy, byEmail: contacts.creatorEmail },
    /** Drums and containers on this version (no prices). */
    technicalSummary,
    versions: versions.map((v) => ({
      id: v.id,
      inquiryNumber: v.inquiryNumber,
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
  page?: unknown;
  pageSize?: unknown;
  region?: unknown;
  priority?: unknown;
  status?: unknown;
  scope?: unknown;
  search?: unknown;
}

const LIST_SELECT = {
  id: true,
  inquiryId: true,
  stage: true,
  toStatus: true,
  holderUserId: true,
  salesUserId: true,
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
      customerName: true,
      projectName: true,
      customerReference: true,
      marketRegion: true,
      priority: true,
      createdAt: true,
      _count: { select: { lines: true } },
    },
  },
} satisfies Prisma.QuotationFlowSelect;

type ListRow = Prisma.QuotationFlowGetPayload<{ select: typeof LIST_SELECT }>;

async function decorateRows(rows: ListRow[], roles: FlowActorRoles) {
  const prisma = prismaOrThrow();
  const names = await userNames(rows.flatMap((r) => [r.holderUserId, r.salesUserId]));
  const groupKeys = [...new Set(rows.map((r) => r.inquiryGroupKey).filter((v): v is string => Boolean(v)))];
  const inquiryIds = rows.filter((r) => !r.inquiryGroupKey).map((r) => r.inquiryId);
  const [events, firstVersions] = await Promise.all([
    prisma.quotationFlowEvent.findMany({
      where: { OR: [...(groupKeys.length ? [{ inquiryGroupKey: { in: groupKeys } }] : []), ...(inquiryIds.length ? [{ inquiryId: { in: inquiryIds } }] : [])] },
      orderBy: { createdAt: 'asc' },
      select: { inquiryGroupKey: true, inquiryId: true, action: true, toStage: true, toStatus: true, createdAt: true },
    }),
    groupKeys.length
      ? prisma.commercialInquiry.groupBy({ by: ['inquiryGroupKey'], where: { inquiryGroupKey: { in: groupKeys } }, _min: { createdAt: true } })
      : Promise.resolve([] as Array<{ inquiryGroupKey: string | null; _min: { createdAt: Date | null } }>),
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
    const counters = computeFlowCounters({ createdAt, events: own, now });
    const state = { stage: r.stage as FlowStage, toStatus: r.toStatus as FlowToStatus };
    const holderName = r.holderUserId ? names.get(r.holderUserId) ?? null : null;
    return {
      inquiryId: r.inquiryId,
      inquiryNumber: r.inquiry.inquiryNumber,
      versionNo: r.versionNo,
      isUpdate: r.versionNo > 1 || r.roundNo > 1,
      customerName: r.inquiry.customerName,
      projectName: r.inquiry.projectName,
      customerReference: r.inquiry.customerReference,
      lineCount: r.inquiry._count.lines,
      marketRegion: r.inquiry.marketRegion,
      marketRegionLabel: r.inquiry.marketRegion ? REGION_LABEL[r.inquiry.marketRegion] : null,
      priority: r.inquiry.priority,
      stage: state.stage,
      stageLabel: STAGE_LABEL[state.stage],
      toStatus: state.toStatus,
      toStatusLabel: TO_STATUS_LABEL[state.toStatus],
      whereNow: whereNowLabel(state, holderName),
      holderUserId: r.holderUserId,
      holderName,
      salesUserName: r.salesUserId ? names.get(r.salesUserId) ?? null : null,
      stageEnteredAt: r.stageEnteredAt,
      lastComment: visibleComment(roles, r.lastAction, r.lastComment),
      lastAction: r.lastAction,
      lastActionAt: r.lastActionAt,
      releasedAt: r.releasedAt,
      counters,
    };
  });
}

function regionFilter(value: unknown): QuotationMarketRegion | undefined {
  return isMarketRegion(value) ? value : undefined;
}

function searchFilter(value: unknown): Prisma.QuotationFlowWhereInput | undefined {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return undefined;
  return {
    inquiry: {
      OR: [
        { inquiryNumber: { contains: text, mode: 'insensitive' } },
        { customerName: { contains: text, mode: 'insensitive' } },
        { projectName: { contains: text, mode: 'insensitive' } },
        { customerReference: { contains: text, mode: 'insensitive' } },
      ],
    },
  };
}

/** Urgent first, then the oldest arrival. Done in the database so paging stays right. */
/** Current versions that are still alive: a cancelled or closed inquiry leaves every box. */
const LIVE_INQUIRY = { isCurrent: true, status: { notIn: ['CANCELLED', 'CLOSED'] } } satisfies Prisma.CommercialInquiryWhereInput;

const BOX_ORDER: Prisma.QuotationFlowOrderByWithRelationInput[] = [{ inquiry: { priority: 'desc' } }, { stageEnteredAt: 'asc' }];

/**
 * The Technical Office box and lists. scope:
 * - box: waiting in the box (nobody took it yet)
 * - mine: quotations the actor holds (in progress, on hold, at Procurement)
 * - all: everything at the Technical Office or at Procurement
 * - done_today: released, returned or rejected today
 */
export async function listTechnicalOfficeQuotations(filter: FlowListFilter, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this box.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const { page, pageSize, skip, take } = pageArgs(filter);
  const scope = typeof filter.scope === 'string' ? filter.scope : 'all';
  const base: Prisma.QuotationFlowWhereInput = { inquiry: LIVE_INQUIRY };
  let where: Prisma.QuotationFlowWhereInput;
  if (scope === 'box') where = { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' };
  else if (scope === 'mine') where = { holderUserId: who.id, stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT'] } };
  else if (scope === 'done_today') {
    const since = cairoStartOfToday();
    where = {
      lastActionAt: { gte: since },
      lastAction: { in: ['release', 'return_to_sales', 'reject'] },
      ...(who.roles.technicalOfficeManager ? {} : { lastHolderUserId: who.id }),
    };
  } else where = { stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT'] } };
  const and: Prisma.QuotationFlowWhereInput[] = [base, where];
  const region = regionFilter(filter.region);
  if (region) and.push({ inquiry: { marketRegion: region } });
  if (isPriority(filter.priority)) and.push({ inquiry: { priority: filter.priority } });
  if (typeof filter.status === 'string' && filter.status) and.push({ toStatus: filter.status });
  const search = searchFilter(filter.search);
  if (search) and.push(search);
  const finalWhere: Prisma.QuotationFlowWhereInput = { AND: and };
  const [total, rows] = await Promise.all([
    prisma.quotationFlow.count({ where: finalWhere }),
    prisma.quotationFlow.findMany({ where: finalWhere, orderBy: BOX_ORDER, skip, take, select: LIST_SELECT }),
  ]);
  return { page, pageSize, total, rows: await decorateRows(rows, who.roles) };
}

/**
 * Sales list rows: the current version of every quotation Sales works on. That is every current version
 * already on the path (it has a path row), and every current version that was never sent: one Sales
 * created (Standard path) or a new version copied from one that was on the path. VIP (Eland) inquiries
 * are created by the customer, never get a path row, and so are not listed. Cancelled or closed
 * quotations that never went on the path are left out.
 */
const SALES_NEVER_SENT: Prisma.CommercialInquiryWhereInput = {
  quotationFlow: { is: null },
  status: { notIn: ['CANCELLED', 'CLOSED'] },
  OR: [
    { commercialMetadata: { path: ['inquiryProcessSource'], equals: 'CREATED_BY_SALES' } },
    { commercialMetadata: { path: [FLOW_LOCK_META_KEY, 'stage'], equals: 'SALES' } },
  ],
};

const SALES_LIST_SELECT = {
  id: true,
  inquiryNumber: true,
  inquiryGroupKey: true,
  versionNo: true,
  customerName: true,
  projectName: true,
  customerReference: true,
  marketRegion: true,
  priority: true,
  createdAt: true,
  _count: { select: { lines: true } },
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
    salesUserId: null,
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
      customerName: r.customerName,
      projectName: r.projectName,
      customerReference: r.customerReference,
      marketRegion: r.marketRegion,
      priority: r.priority,
      createdAt: r.createdAt,
      _count: r._count,
    },
  };
}

/** Sales: every quotation (current version), sent or not, with where it is now, the counters and its versions. */
export async function listSalesQuotationFlows(filter: FlowListFilter, actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales sees this list.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const { page, pageSize, skip, take } = pageArgs(filter);
  const and: Prisma.CommercialInquiryWhereInput[] = [{ isCurrent: true }, { OR: [{ quotationFlow: { isNot: null } }, SALES_NEVER_SENT] }];
  if (filter.scope === 'mine') {
    // On the path Sales is the one who sent it; before that, the one who created it or is assigned to it.
    const creatorNames = [actor.name, actor.email].filter((v): v is string => Boolean(v));
    and.push({
      OR: [
        { quotationFlow: { is: { salesUserId: who.id } } },
        {
          quotationFlow: { is: null },
          OR: [{ salesAssigneeUserId: who.id }, ...(creatorNames.length ? [{ createdBy: { in: creatorNames } }] : [])],
        },
      ],
    });
  }
  if (typeof filter.status === 'string' && filter.status) {
    if (filter.status === 'SALES') and.push({ OR: [{ quotationFlow: { is: null } }, { quotationFlow: { is: { stage: 'SALES' } } }] });
    else if (['TECHNICAL_OFFICE', 'PROCUREMENT', 'COSTING', 'COSTING_QUESTION', 'CLOSED'].includes(filter.status)) {
      and.push({ quotationFlow: { is: { stage: filter.status } } });
    }
  }
  const region = regionFilter(filter.region);
  if (region) and.push({ marketRegion: region });
  const search = searchFilter(filter.search);
  if (search?.inquiry) and.push(search.inquiry as Prisma.CommercialInquiryWhereInput);
  const where: Prisma.CommercialInquiryWhereInput = { AND: and };
  // Every path step and every new version touches the version, so the newest activity comes first.
  const [total, inquiries] = await Promise.all([
    prisma.commercialInquiry.count({ where }),
    prisma.commercialInquiry.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip, take, select: SALES_LIST_SELECT }),
  ]);
  const rows = inquiries.map(salesListRow);
  const decorated = await decorateRows(rows, who.roles);
  const extras = await salesRowExtras(rows);
  return {
    page,
    pageSize,
    total,
    rows: decorated.map((r, i) => ({ ...r, ...extras[i] })),
  };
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
            inquiryGroupKey: true,
            versionNo: true,
            isCurrent: true,
            createdAt: true,
            quotationFlow: { select: { stage: true, toStatus: true, holderUserId: true, lastAction: true } },
          },
        }),
        prisma.quotationFlowEvent.findMany({
          where: { OR: eventOr },
          select: { inquiryGroupKey: true, inquiryId: true, action: true, toStage: true, toStatus: true, createdAt: true },
        }),
      ])
    : [[], []];
  const holderNames = await userNames(versions.map((v) => v.quotationFlow?.holderUserId));
  const now = new Date();
  return rows.map((r) => {
    const own = versions.filter((v) => (r.inquiryGroupKey ? v.inquiryGroupKey === r.inquiryGroupKey : v.id === r.inquiryId));
    const ownEvents = events.filter((e) => (r.inquiryGroupKey ? e.inquiryGroupKey === r.inquiryGroupKey : e.inquiryId === r.inquiryId));
    const firstCreated = own.reduce<Date>((min, v) => (v.createdAt < min ? v.createdAt : min), r.inquiry.createdAt);
    const departmentNow = currentDepartmentCounter({ createdAt: firstCreated, events: ownEvents, now });
    return {
      versionCreatedAt: r.inquiry.createdAt,
      departmentNow: {
        department: departmentNow.department,
        label: departmentNow.department ? COUNTER_DEPARTMENT_LABEL[departmentNow.department] : null,
        workingDays: departmentNow.workingDays,
      },
      versions: own.map((v) => {
        const state = {
          stage: ((v.quotationFlow?.stage as FlowStage | undefined) ?? 'SALES') as FlowStage,
          toStatus: ((v.quotationFlow?.toStatus as FlowToStatus | undefined) ?? 'NOT_SENT') as FlowToStatus,
        };
        const replaced = v.quotationFlow?.lastAction === 'new_version' && state.stage === 'CLOSED';
        return {
          id: v.id,
          inquiryNumber: v.inquiryNumber,
          versionNo: v.versionNo,
          isCurrent: v.isCurrent,
          createdAt: v.createdAt,
          stage: state.stage,
          toStatus: state.toStatus,
          whereNow: replaced
            ? 'Replaced by a newer version'
            : !v.quotationFlow && !v.isCurrent
              ? 'Not sent'
              : whereNowLabel(state, v.quotationFlow?.holderUserId ? holderNames.get(v.quotationFlow.holderUserId) : null),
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
    where = { releasedAt: { not: null } };
    order = [{ releasedAt: 'desc' }];
  } else {
    throw new QuotationFlowError('Unknown department.', 'NOT_FOUND');
  }
  const and: Prisma.QuotationFlowWhereInput[] = [{ inquiry: LIVE_INQUIRY }, where];
  const region = regionFilter(filter.region);
  if (region) and.push({ inquiry: { marketRegion: region } });
  const search = searchFilter(filter.search);
  if (search) and.push(search);
  const finalWhere: Prisma.QuotationFlowWhereInput = { AND: and };
  const [total, rows] = await Promise.all([
    prisma.quotationFlow.count({ where: finalWhere }),
    prisma.quotationFlow.findMany({ where: finalWhere, orderBy: order, skip, take, select: LIST_SELECT }),
  ]);
  return { page, pageSize, total, rows: await decorateRows(rows, who.roles) };
}

// ---------------------------------------------------------------------------------------------
// Dashboards

const OPEN_TO_STATUSES: FlowToStatus[] = ['IN_BOX', 'IN_PROGRESS', 'ON_HOLD'];

async function regionOfInquiries(ids: string[]) {
  const prisma = prismaOrThrow();
  if (ids.length === 0) return new Map<string, QuotationMarketRegion | null>();
  const rows = await prisma.commercialInquiry.findMany({ where: { id: { in: ids } }, select: { id: true, marketRegion: true } });
  return new Map(rows.map((r) => [r.id, r.marketRegion]));
}

/** Engineer dashboard: my numbers today, like the Customer Request screen. */
export async function getTechnicalOfficeEngineerDashboard(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office sees this dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const since = cairoStartOfToday();
  const current = { inquiry: LIVE_INQUIRY };
  const [inBox, urgentInBox, mineInProgress, mineOnHold, mineAtProcurement, myDoneToday, mineOpen] = await Promise.all([
    prisma.quotationFlow.count({ where: { ...current, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX' } }),
    prisma.quotationFlow.count({ where: { ...current, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', inquiry: { ...LIVE_INQUIRY, priority: 'URGENT' } } }),
    prisma.quotationFlow.count({ where: { ...current, holderUserId: who.id, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS' } }),
    prisma.quotationFlow.count({ where: { ...current, holderUserId: who.id, stage: 'TECHNICAL_OFFICE', toStatus: 'ON_HOLD' } }),
    prisma.quotationFlow.count({ where: { ...current, holderUserId: who.id, stage: 'PROCUREMENT' } }),
    prisma.quotationFlowEvent.groupBy({ by: ['action'], where: { actorUserId: who.id, createdAt: { gte: since }, action: { in: ['release', 'return_to_sales', 'reject'] } }, _count: { _all: true } }),
    prisma.quotationFlow.findMany({ where: { ...current, holderUserId: who.id, stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT'] } }, select: LIST_SELECT }),
  ]);
  const decorated = await decorateRows(mineOpen, who.roles);
  const done = (a: string) => myDoneToday.find((g) => g.action === a)?._count._all ?? 0;
  return {
    inBox,
    urgentInBox,
    mineInProgress,
    mineOnHold,
    mineAtProcurement,
    releasedToday: done('release'),
    returnedToday: done('return_to_sales'),
    rejectedToday: done('reject'),
    mineLate: decorated.filter((r) => r.counters.technicalOfficeTone === 'LATE').length,
  };
}

/** Manager dashboard: received today by region, status cards, one column per engineer. Refreshed every 30 s by the screen. */
export async function getTechnicalOfficeManagerDashboard(actor: RequestActor) {
  const who = requireActor(actor);
  if (!who.roles.technicalOfficeManager) throw new QuotationFlowError('Only the Technical Office manager sees this dashboard.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const since = cairoStartOfToday();
  const [todayEvents, open, engineers] = await Promise.all([
    prisma.quotationFlowEvent.findMany({
      where: { createdAt: { gte: since }, action: { in: ['send_to_technical_office', 'release', 'return_to_sales', 'reject', 'take', 'assign'] } },
      select: { action: true, inquiryId: true, inquiryGroupKey: true, versionNo: true, actorUserId: true, createdAt: true, fromStatus: true },
    }),
    prisma.quotationFlow.findMany({
      where: { inquiry: LIVE_INQUIRY, stage: { in: ['TECHNICAL_OFFICE', 'PROCUREMENT'] } },
      select: LIST_SELECT,
    }),
    listTechnicalOfficeEngineers(actor),
  ]);
  const regions = await regionOfInquiries([...new Set(todayEvents.map((e) => e.inquiryId))]);
  const decoratedOpen = await decorateRows(open, who.roles);

  // "Received today" counts each arrival once per version; a version that came back again is an update.
  const arrivals = new Map<string, { region: QuotationMarketRegion | null; isUpdate: boolean }>();
  const roundsBefore = new Set(
    (
      await prisma.quotationFlowEvent.findMany({
        where: { createdAt: { lt: since }, action: 'send_to_technical_office', inquiryGroupKey: { in: [...new Set(todayEvents.map((e) => e.inquiryGroupKey).filter((v): v is string => Boolean(v)))] } },
        select: { inquiryGroupKey: true },
      })
    ).map((e) => e.inquiryGroupKey)
  );
  const seenToday = new Set<string>();
  for (const e of todayEvents.filter((x) => x.action === 'send_to_technical_office').sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const key = e.inquiryGroupKey || e.inquiryId;
    const isUpdate = e.versionNo > 1 || roundsBefore.has(e.inquiryGroupKey) || seenToday.has(key);
    seenToday.add(key);
    arrivals.set(`${e.inquiryId}:${e.createdAt.getTime()}`, { region: regions.get(e.inquiryId) ?? null, isUpdate });
  }
  const receivedByRegion = { LOCAL: { new: 0, updates: 0 }, EXPORT_EUROPE: { new: 0, updates: 0 }, EXPORT_AFRICA: { new: 0, updates: 0 } } as Record<QuotationMarketRegion, { new: number; updates: number }>;
  for (const a of arrivals.values()) {
    if (!a.region) continue;
    receivedByRegion[a.region][a.isUpdate ? 'updates' : 'new'] += 1;
  }
  const count = (action: string) => todayEvents.filter((e) => e.action === action).length;
  const receivedToday = arrivals.size;
  const releasedToday = count('release');
  const returnedToday = count('return_to_sales');
  const rejectedToday = count('reject');
  const finishedToday = releasedToday + returnedToday + rejectedToday;
  // Per arrival: an arrival today is finished once a release, return or reject for that version follows it.
  const finishEvents = todayEvents.filter((e) => e.action === 'release' || e.action === 'return_to_sales' || e.action === 'reject');
  let finishedOfReceivedToday = 0;
  for (const key of arrivals.keys()) {
    const cut = key.lastIndexOf(':');
    const inquiryId = key.slice(0, cut);
    const arrivedAt = Number(key.slice(cut + 1));
    if (finishEvents.some((e) => e.inquiryId === inquiryId && e.createdAt.getTime() > arrivedAt)) finishedOfReceivedToday += 1;
  }
  const workedOnToday = new Set(todayEvents.filter((e) => e.action === 'take' || e.action === 'assign').map((e) => e.inquiryId)).size;

  const status = {
    inBox: decoratedOpen.filter((r) => r.toStatus === 'IN_BOX').length,
    inProgress: decoratedOpen.filter((r) => r.toStatus === 'IN_PROGRESS').length,
    onHold: decoratedOpen.filter((r) => r.toStatus === 'ON_HOLD').length,
    atProcurement: decoratedOpen.filter((r) => r.stage === 'PROCUREMENT').length,
    urgentOpen: decoratedOpen.filter((r) => r.priority === 'URGENT').length,
    late: decoratedOpen.filter((r) => r.counters.technicalOfficeTone === 'LATE').length,
  };

  const engineerColumns = engineers.map((eng) => {
    const theirs = decoratedOpen.filter((r) => r.holderUserId === eng.id);
    const theirDone = todayEvents.filter((e) => e.actorUserId === eng.id && (e.action === 'release' || e.action === 'return_to_sales' || e.action === 'reject'));
    return {
      userId: eng.id,
      name: eng.name,
      teamName: eng.teamName,
      marketRegion: eng.marketRegion,
      isManager: eng.isManager,
      inProgress: theirs.filter((r) => r.toStatus === 'IN_PROGRESS').length,
      onHold: theirs.filter((r) => r.toStatus === 'ON_HOLD').length,
      atProcurement: theirs.filter((r) => r.stage === 'PROCUREMENT').length,
      late: theirs.filter((r) => r.counters.technicalOfficeTone === 'LATE').length,
      finishedToday: theirDone.length,
      quotations: theirs
        .slice()
        .sort((a, b) => compareBoxRows(a, b))
        .slice(0, 8)
        .map((r) => ({ inquiryId: r.inquiryId, inquiryNumber: r.inquiryNumber, versionNo: r.versionNo, priority: r.priority, toStatus: r.toStatus, tone: r.counters.technicalOfficeTone, days: r.counters.technicalOfficeWorkingDays })),
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    receivedToday,
    workedOnToday,
    finishedToday,
    releasedToday,
    returnedToday,
    rejectedToday,
    // Of the quotations that reached the box today, the share already finished today (never above 100%).
    completionPercent: receivedToday > 0 ? Math.min(100, Math.round((finishedOfReceivedToday / receivedToday) * 100)) : null,
    receivedByRegion,
    newToday: Object.values(receivedByRegion).reduce((n, r) => n + r.new, 0),
    updatesToday: Object.values(receivedByRegion).reduce((n, r) => n + r.updates, 0),
    status,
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
      include: { inquiry: { select: { inquiryNumber: true, customerName: true, marketRegion: true, priority: true } } },
    });
    if (!flow || !flow.sentToTechnicalOfficeAt || flow.stage === 'CLOSED') return;
    const now = new Date();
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
      inquiryNumber: flow.inquiry.inquiryNumber,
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
