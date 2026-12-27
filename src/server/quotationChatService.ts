/**
 * Quotation chat (R13-4): one internal thread per quotation family, on every inquiry (also without a Customer
 * Master customer), with general or directed comments and return requests.
 *
 * It reuses the clarification thread tables with visibility INTERNAL, so the customer-facing clarification
 * endpoints never list it. A comment never writes the stage, holder or owner of the quotation; a return
 * request is a record that the owner reviews (see quotationReturnRequestService).
 */

import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { QuotationFlowError, loadVersion, stateOf } from './quotationFlowService';
import { assertChatScope, requireChatReader } from './quotationChatAccess';
import { directedTitle, notifyChat } from './quotationChatNotifications';
import { recordTechnicalActivity } from './quotationFlowTechnicalRepository';
import { quotationLabel } from '../domain/quotationLabel';
import { validateEnglishOnlyText } from '../domain/englishOnlyValidation';
import { primaryStaffRole } from '../domain/staffRoleLabel';
import { flowOwnerOf, isViewOnlyPlanning, type FlowDepartment } from '../domain/quotationFlow';
import {
  DEPARTMENT_LABEL,
  actorDepartments,
  chatPostViolation,
  isChatMessageType,
  isCommentDepartment,
  requesterDepartment,
  type ChatMessageType,
  type ReturnRequestStatus,
} from '../domain/quotationComments';

export const CHAT_TOPIC = 'QUOTATION_CHAT';
const CHAT_VISIBILITY = 'INTERNAL';
export const CHAT_MAX_LENGTH = 2000;

export interface ReturnRequestView {
  id: string;
  status: ReturnRequestStatus;
  toDepartment: FlowDepartment;
  requestedByName: string | null;
  requestedByDepartment: string;
  reason: string;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionReason: string | null;
  linkedAction: string | null;
  linkedFlowEventId: string | null;
}

export interface QuotationChatMessage {
  id: string;
  authorName: string;
  authorRole: string;
  /** The department the author spoke for (null for an administrator). */
  authorDepartment: FlowDepartment | null;
  versionNo: number | null;
  /** Null when the reader may not read it (Costing's own talk, for Planning). */
  content: string | null;
  contentHidden: boolean;
  createdAt: string;
  mine: boolean;
  type: ChatMessageType;
  toDepartment: FlowDepartment | null;
  returnRequest: ReturnRequestView | null;
}

export interface QuotationChat {
  messages: QuotationChatMessage[];
  /** The chat is on for every quotation; kept for the older screens. */
  available: true;
  reason: null;
  ownerDepartment: FlowDepartment | null;
  /** The reader may send a return request to the owner now. */
  canRequestReturn: boolean;
  /** Open requests the reader's department may accept or decline. */
  canResolve: boolean;
}

function englishText(value: unknown, label: string, max: number): string {
  const checked = validateEnglishOnlyText(value, label);
  if (checked.ok === false) throw new QuotationFlowError(checked.message, 'VALIDATION_FAILED');
  const text = checked.value.trim();
  if (text.length > max) throw new QuotationFlowError(`${label} can have at most ${max} characters.`, 'VALIDATION_FAILED');
  return text;
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'INVALID_STATE');
  return prisma;
}

export async function chatScopeOf(inquiryId: string) {
  const prisma = prismaOrThrow();
  const inquiry = await loadVersion(inquiryId);
  const versions = inquiry.inquiryGroupKey
    ? await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: inquiry.inquiryGroupKey }, select: { id: true, versionNo: true } })
    : [{ id: inquiry.id, versionNo: inquiry.versionNo }];
  return { inquiry, versions, rootKey: inquiry.inquiryGroupKey || inquiry.id };
}

/** The first Customer Master customer the inquiry names, or null (the chat does not need one). */
async function chatCustomerId(inquiry: { customerId: string; customerMasterId?: string | null }): Promise<string | null> {
  const ids = [inquiry.customerMasterId, inquiry.customerId].filter((v): v is string => Boolean(v));
  if (!ids.length) return null;
  const rows = await prismaOrThrow().customer.findMany({ where: { id: { in: ids } }, select: { id: true } });
  return ids.find((id) => rows.some((r) => r.id === id)) ?? null;
}

function metaOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function toDepartmentOf(value: unknown): FlowDepartment | null {
  return isCommentDepartment(value) ? value : null;
}

export async function listQuotationChat(inquiryId: string, actor: RequestActor): Promise<QuotationChat> {
  const roles = requireChatReader(actor);
  const prisma = prismaOrThrow();
  const { inquiry, versions } = await chatScopeOf(inquiryId);
  await assertChatScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  const versionOf = new Map(versions.map((v) => [v.id, v.versionNo]));
  const threads = await prisma.technicalClarificationThread.findMany({
    where: { inquiryId: { in: versions.map((v) => v.id) }, visibility: CHAT_VISIBILITY, topic: CHAT_TOPIC },
    select: {
      inquiryId: true,
      messages: {
        orderBy: { createdAt: 'asc' },
        take: 500,
        select: {
          id: true,
          authorUserId: true,
          authorRole: true,
          content: true,
          metadata: true,
          toDepartment: true,
          messageType: true,
          createdAt: true,
          authorUser: { select: { fullName: true } },
          returnRequest: true,
        },
      },
    },
  });
  const personIds = new Set<string>();
  for (const t of threads) for (const m of t.messages) if (m.returnRequest) [m.returnRequest.resolvedByUserId].forEach((id) => id && personIds.add(id));
  const names = new Map(
    personIds.size ? (await prisma.userAccount.findMany({ where: { id: { in: [...personIds] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]) : []
  );
  // Planning reads the chat but not Costing's own talk (prices): the text is withheld, the line stays.
  const hideCosting = isViewOnlyPlanning(roles);
  const messages: QuotationChatMessage[] = threads
    .flatMap((t) =>
      t.messages.map((m): QuotationChatMessage => {
        const meta = metaOf(m.metadata);
        const authorDepartment = toDepartmentOf(meta.authorDepartment);
        const hidden = hideCosting && authorDepartment === 'COSTING';
        const rr = m.returnRequest;
        return {
          id: m.id,
          authorName: m.authorUser?.fullName || 'Unknown',
          authorRole: m.authorRole,
          authorDepartment,
          versionNo: typeof meta.versionNo === 'number' ? meta.versionNo : t.inquiryId ? versionOf.get(t.inquiryId) ?? null : null,
          content: hidden ? null : m.content,
          contentHidden: hidden,
          createdAt: m.createdAt.toISOString(),
          mine: Boolean(actor.id) && m.authorUserId === actor.id,
          type: isChatMessageType(m.messageType) ? m.messageType : 'COMMENT',
          toDepartment: toDepartmentOf(m.toDepartment),
          returnRequest: rr
            ? {
                id: rr.id,
                status: rr.status as ReturnRequestStatus,
                toDepartment: rr.toDepartment as FlowDepartment,
                requestedByName: m.authorUser?.fullName ?? null,
                requestedByDepartment: rr.requestedByDepartment,
                reason: hidden ? '' : rr.reason,
                resolvedByName: rr.resolvedByUserId ? names.get(rr.resolvedByUserId) ?? null : null,
                resolvedAt: rr.resolvedAt ? rr.resolvedAt.toISOString() : null,
                resolutionReason: rr.resolutionReason,
                linkedAction: rr.linkedAction,
                linkedFlowEventId: rr.linkedFlowEventId,
              }
            : null,
        };
      })
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const owner = flowOwnerOf(stateOf(inquiry));
  const ownerDepartment = (owner.department as FlowDepartment | null) ?? null;
  const mine: FlowDepartment[] = actorDepartments(roles).filter((d) => d !== 'PLANNING');
  return {
    messages,
    available: true,
    reason: null,
    ownerDepartment,
    canRequestReturn: Boolean(inquiry.isCurrent && ownerDepartment && !isViewOnlyPlanning(roles) && mine.length > 0 && !mine.includes(ownerDepartment)),
    canResolve: Boolean(ownerDepartment && !isViewOnlyPlanning(roles) && mine.includes(ownerDepartment)),
  };
}

export async function postQuotationChat(inquiryId: string, body: Record<string, unknown>, actor: RequestActor): Promise<QuotationChatMessage> {
  const roles = requireChatReader(actor);
  const actorId = actor.id as string;
  const type: ChatMessageType = body.type === undefined || body.type === null || body.type === '' ? 'COMMENT' : isChatMessageType(body.type) ? body.type : (() => {
    throw new QuotationFlowError('The message type is COMMENT or RETURN_REQUEST.', 'VALIDATION_FAILED');
  })();
  if (body.toDepartment !== undefined && body.toDepartment !== null && body.toDepartment !== '' && !isCommentDepartment(body.toDepartment)) {
    throw new QuotationFlowError('Choose Sales, Technical Office, Costing, Procurement or Planning.', 'VALIDATION_FAILED');
  }
  const toDepartment = toDepartmentOf(body.toDepartment);
  // A return request's text is its reason.
  const content = englishText(type === 'RETURN_REQUEST' ? body.reason ?? body.content : body.content, type === 'RETURN_REQUEST' ? 'The reason' : 'The message', CHAT_MAX_LENGTH);
  if (!content) {
    throw new QuotationFlowError(type === 'RETURN_REQUEST' ? 'A return request needs a reason.' : 'Write a message first.', 'VALIDATION_FAILED');
  }
  const prisma = prismaOrThrow();
  const { inquiry, versions, rootKey } = await chatScopeOf(inquiryId);
  await assertChatScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  const owner = flowOwnerOf(stateOf(inquiry));
  const ownerDepartment = (owner.department as FlowDepartment | null) ?? null;
  if (type === 'RETURN_REQUEST' && !inquiry.isCurrent) {
    throw new QuotationFlowError(`V${inquiry.versionNo} is an earlier version. Send the request on the current version.`, 'INVALID_STATE');
  }
  const violation = chatPostViolation(roles, { type, toDepartment, reason: content, ownerDepartment });
  if (violation) throw new QuotationFlowError(violation.message, violation.code);

  const customerId = await chatCustomerId(inquiry);
  const authorDepartment = roles.admin ? null : requesterDepartment(roles, ownerDepartment) ?? actorDepartments(roles)[0] ?? null;
  const targetDepartment: FlowDepartment | null = type === 'RETURN_REQUEST' ? ownerDepartment : toDepartment;

  const saved = await prisma.$transaction(async (tx) => {
    // One thread per quotation: the first version that has one keeps it for every later version.
    let thread = await tx.technicalClarificationThread.findFirst({
      where: { inquiryId: { in: versions.map((v) => v.id) }, visibility: CHAT_VISIBILITY, topic: CHAT_TOPIC },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (!thread) {
      thread = await tx.technicalClarificationThread.create({
        data: { inquiryId: inquiry.id, customerId, topic: CHAT_TOPIC, createdByUserId: actorId, visibility: CHAT_VISIBILITY },
        select: { id: true },
      });
    }
    const message = await tx.technicalClarificationMessage.create({
      data: {
        threadId: thread.id,
        authorUserId: actorId,
        authorRole: primaryStaffRole([...(actor.roles || []), actor.role || ''].filter(Boolean)),
        content,
        toDepartment: targetDepartment,
        messageType: type,
        metadata: { versionNo: inquiry.versionNo, inquiryId: inquiry.id, authorDepartment },
      },
      select: { id: true, authorRole: true, content: true, createdAt: true, authorUser: { select: { fullName: true } } },
    });
    let returnRequestId: string | null = null;
    if (type === 'RETURN_REQUEST') {
      const created = await tx.quotationReturnRequest.create({
        data: {
          messageId: message.id,
          inquiryId: inquiry.id,
          rootKey,
          versionNo: inquiry.versionNo,
          requestedByUserId: actorId,
          requestedByDepartment: authorDepartment ?? 'SALES',
          toDepartment: ownerDepartment as FlowDepartment,
          reason: content,
        },
        select: { id: true },
      });
      returnRequestId = created.id;
    }
    await tx.technicalClarificationThread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } });
    return { message, returnRequestId };
  });

  const who = actor.name || actor.email || 'Someone';
  if (type === 'RETURN_REQUEST') {
    await recordTechnicalActivity(inquiry.id, actor, 'RETURN_REQUESTED', `${who} asked ${DEPARTMENT_LABEL[ownerDepartment as FlowDepartment]} to return the quotation: ${content}`);
    await notifyChat({
      eventCode: 'QUOTATION_RETURN_REQUESTED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      versionNo: inquiry.versionNo,
      actorUserId: actorId,
      actorName: who,
      title: `Return requested: ${quotationLabel(inquiry.inquiryNumber, inquiry.versionNo)}`,
      message: `${who} (${DEPARTMENT_LABEL[(authorDepartment ?? 'SALES') as FlowDepartment]}) asks for the quotation back: ${content}`,
      audiences: [{ department: ownerDepartment as FlowDepartment, salesUserId: await salesOwnerId(inquiry), holderUserId: inquiry.quotationFlow?.holderUserId ?? null }],
    });
  } else if (toDepartment) {
    await notifyChat({
      eventCode: 'QUOTATION_COMMENT_DIRECTED',
      inquiryId: inquiry.id,
      inquiryNumber: inquiry.inquiryNumber,
      versionNo: inquiry.versionNo,
      actorUserId: actorId,
      actorName: who,
      title: directedTitle(inquiry.inquiryNumber, inquiry.versionNo, who, toDepartment),
      message: content.length > 200 ? `${content.slice(0, 197)}…` : content,
      audiences: [{ department: toDepartment, salesUserId: await salesOwnerId(inquiry), holderUserId: inquiry.quotationFlow?.holderUserId ?? null }],
    });
  }
  return {
    id: saved.message.id,
    authorName: saved.message.authorUser?.fullName || actor.name || 'Unknown',
    authorRole: saved.message.authorRole,
    authorDepartment: authorDepartment,
    versionNo: inquiry.versionNo,
    content: saved.message.content,
    contentHidden: false,
    createdAt: saved.message.createdAt.toISOString(),
    mine: true,
    type,
    toDepartment: targetDepartment,
    returnRequest: saved.returnRequestId
      ? {
          id: saved.returnRequestId,
          status: 'OPEN',
          toDepartment: ownerDepartment as FlowDepartment,
          requestedByName: saved.message.authorUser?.fullName ?? null,
          requestedByDepartment: authorDepartment ?? 'SALES',
          reason: content,
          resolvedByName: null,
          resolvedAt: null,
          resolutionReason: null,
          linkedAction: null,
          linkedFlowEventId: null,
        }
      : null,
  };
}

/** The Sales owner's user id: the one the path row names, else the assignee. */
export async function salesOwnerId(inquiry: { quotationFlow?: { salesUserId?: string | null } | null; salesAssigneeUserId?: string | null }): Promise<string | null> {
  return inquiry.quotationFlow?.salesUserId || inquiry.salesAssigneeUserId || null;
}
