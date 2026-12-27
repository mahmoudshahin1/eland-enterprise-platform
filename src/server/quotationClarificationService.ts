/**
 * R13-4 rule 5: the clarification to the customer, on the same quotation.
 *
 * Sales (the owner, the Regional Sales Manager, the Head of Sales or an administrator) opens a CUSTOMER thread on
 * the current version from the Sales quotation page. It never changes the version, the price or the stage. The
 * Technical Office may draft a question for Sales (an INTERNAL thread, topic TO_QUESTION_FOR_CUSTOMER); only Sales
 * sends it to the customer. The customer reads and answers through the existing customer endpoints.
 */

import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { QuotationFlowError } from './quotationFlowService';
import { assertSalesScope, requireChatReader } from './quotationChatAccess';
import { chatScopeOf, salesOwnerId } from './quotationChatService';
import { notifyChat } from './quotationChatNotifications';
import { recordTechnicalActivity } from './quotationFlowTechnicalRepository';
import { quotationLabel } from '../domain/quotationLabel';
import { validateEnglishOnlyText } from '../domain/englishOnlyValidation';
import { primaryStaffRole } from '../domain/staffRoleLabel';

export const TO_QUESTION_TOPIC = 'TO_QUESTION_FOR_CUSTOMER';
const MAX_LENGTH = 2000;

export interface ClarificationMessageView {
  id: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
}
export interface ClarificationThreadView {
  id: string;
  kind: 'CUSTOMER' | 'TO_DRAFT';
  topic: string;
  status: string;
  versionNo: number | null;
  createdAt: string;
  updatedAt: string;
  /** The customer wrote last: Sales owes an answer. */
  waitingForSales: boolean;
  messages: ClarificationMessageView[];
}

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'INVALID_STATE');
  return prisma;
}

function text(value: unknown, label: string): string {
  const checked = validateEnglishOnlyText(value, label);
  if (checked.ok === false) throw new QuotationFlowError(checked.message, 'VALIDATION_FAILED');
  const out = checked.value.trim();
  if (!out) throw new QuotationFlowError(`${label} is required.`, 'VALIDATION_FAILED');
  if (out.length > MAX_LENGTH) throw new QuotationFlowError(`${label} can have at most ${MAX_LENGTH} characters.`, 'VALIDATION_FAILED');
  return out;
}

const roleOf = (actor: RequestActor) => primaryStaffRole([...(actor.roles || []), actor.role || ''].filter(Boolean));

/** CUSTOMER threads on this quotation (Sales scope) and the Technical Office's drafts (Sales and the Technical Office). */
export async function listQuotationClarifications(inquiryId: string, actor: RequestActor): Promise<{ threads: ClarificationThreadView[]; canSend: boolean; canDraft: boolean; customerHasNoAccount: boolean }> {
  const roles = requireChatReader(actor);
  const prisma = prismaOrThrow();
  const { inquiry, versions } = await chatScopeOf(inquiryId);
  const salesSide = roles.admin || roles.sales;
  if (salesSide && !roles.technicalOffice) await assertSalesScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  const rows = await prisma.technicalClarificationThread.findMany({
    where: {
      inquiryId: { in: versions.map((v) => v.id) },
      OR: [
        ...(salesSide ? [{ visibility: 'CUSTOMER', technicalOfficeRequestId: null }] : []),
        ...(salesSide || roles.technicalOffice ? [{ visibility: 'INTERNAL', topic: TO_QUESTION_TOPIC }] : []),
      ],
    },
    orderBy: { updatedAt: 'desc' },
    select: {
      id: true,
      inquiryId: true,
      topic: true,
      status: true,
      visibility: true,
      createdAt: true,
      updatedAt: true,
      messages: { orderBy: { createdAt: 'asc' }, select: { id: true, authorRole: true, content: true, createdAt: true, authorUser: { select: { fullName: true } } } },
    },
  });
  const versionOf = new Map(versions.map((v) => [v.id, v.versionNo]));
  const ofCustomer = salesSide ? await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { customerId: true, customerMasterId: true } }) : null;
  const customerIds = [ofCustomer?.customerMasterId, ofCustomer?.customerId].filter((v): v is string => Boolean(v));
  const accounts = customerIds.length ? await prisma.customerUser.count({ where: { customerId: { in: customerIds }, status: 'ACTIVE', userAccount: { isActive: true } } }) : 0;
  return {
    threads: rows.map((t) => {
      const last = t.messages[t.messages.length - 1];
      return {
        id: t.id,
        kind: t.visibility === 'CUSTOMER' ? 'CUSTOMER' : 'TO_DRAFT',
        topic: t.topic,
        status: t.status,
        versionNo: t.inquiryId ? versionOf.get(t.inquiryId) ?? null : null,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
        waitingForSales: t.visibility === 'CUSTOMER' && t.status === 'OPEN' && Boolean(last) && last.authorRole === 'CUSTOMER',
        messages: t.messages.map((m) => ({ id: m.id, authorName: m.authorUser?.fullName || 'Unknown', authorRole: m.authorRole, content: m.content, createdAt: m.createdAt.toISOString() })),
      };
    }),
    canSend: salesSide,
    canDraft: roles.technicalOffice,
    customerHasNoAccount: salesSide && accounts === 0,
  };
}

/** Sales opens a CUSTOMER thread on the current version. Nothing on the quotation changes. */
export async function openCustomerClarification(inquiryId: string, body: Record<string, unknown>, actor: RequestActor): Promise<ClarificationThreadView> {
  const roles = requireChatReader(actor);
  if (!(roles.sales || roles.admin)) throw new QuotationFlowError('Only Sales sends a question to the customer.', 'FORBIDDEN');
  const topic = text(body.topic, 'The topic');
  const message = text(body.message, 'The question');
  const prisma = prismaOrThrow();
  const { inquiry } = await chatScopeOf(inquiryId);
  await assertSalesScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  if (!inquiry.isCurrent) throw new QuotationFlowError(`V${inquiry.versionNo} is an earlier version. Ask on the current version.`, 'INVALID_STATE');
  const full = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { customerId: true, customerMasterId: true } });
  const ids = [full.customerMasterId, full.customerId].filter((v): v is string => Boolean(v));
  const known = ids.length ? await prisma.customer.findMany({ where: { id: { in: ids } }, select: { id: true } }) : [];
  const customerId = ids.find((id) => known.some((k) => k.id === id));
  if (!customerId) throw new QuotationFlowError('This quotation has no Customer Master customer, so it cannot be sent to the customer.', 'INVALID_STATE');
  const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : null;
  const thread = await prisma.$transaction(async (tx) => {
    if (draftId) {
      const draft = await tx.technicalClarificationThread.findFirst({ where: { id: draftId, topic: TO_QUESTION_TOPIC, visibility: 'INTERNAL', status: 'OPEN' }, select: { id: true, inquiryId: true } });
      if (!draft) throw new QuotationFlowError('That draft was not found or is already sent.', 'NOT_FOUND');
      await tx.technicalClarificationThread.update({ where: { id: draft.id }, data: { status: 'RESOLVED' } });
    }
    return tx.technicalClarificationThread.create({
      data: {
        inquiryId: inquiry.id,
        customerId,
        topic,
        status: 'OPEN',
        visibility: 'CUSTOMER',
        createdByUserId: actor.id as string,
        messages: { create: [{ authorUserId: actor.id as string, authorRole: roleOf(actor), content: message }] },
      },
      select: { id: true },
    });
  });
  await recordTechnicalActivity(inquiry.id, actor, 'CLARIFICATION_TO_CUSTOMER', `${actor.name || actor.email || 'Sales'} asked the customer: ${topic}`);
  const created = (await listQuotationClarifications(inquiryId, actor)).threads.find((t) => t.id === thread.id);
  if (!created) throw new QuotationFlowError('The question was saved but could not be read back.', 'INVALID_STATE');
  return created;
}

/** The Technical Office drafts a question for Sales. It is internal; Sales decides whether to send it. */
export async function draftQuestionForCustomer(inquiryId: string, body: Record<string, unknown>, actor: RequestActor): Promise<ClarificationThreadView> {
  const roles = requireChatReader(actor);
  if (!roles.technicalOffice) throw new QuotationFlowError('Only the Technical Office drafts a question for Sales.', 'FORBIDDEN');
  const question = text(body.question ?? body.message, 'The question');
  const prisma = prismaOrThrow();
  const { inquiry } = await chatScopeOf(inquiryId);
  const full = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: inquiry.id }, select: { customerId: true, customerMasterId: true, salesAssigneeUserId: true, quotationFlow: { select: { salesUserId: true } } } });
  const thread = await prisma.technicalClarificationThread.create({
    data: {
      inquiryId: inquiry.id,
      customerId: null,
      topic: TO_QUESTION_TOPIC,
      status: 'OPEN',
      visibility: 'INTERNAL',
      createdByUserId: actor.id as string,
      messages: { create: [{ authorUserId: actor.id as string, authorRole: roleOf(actor), content: question }] },
    },
    select: { id: true },
  });
  const who = actor.name || actor.email || 'The Technical Office';
  await notifyChat({
    eventCode: 'QUOTATION_COMMENT_DIRECTED',
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    versionNo: inquiry.versionNo,
    actorUserId: actor.id as string,
    actorName: who,
    title: `Question for the customer: ${quotationLabel(inquiry.inquiryNumber, inquiry.versionNo)}`,
    message: `${who} drafted a question for the customer: ${question.length > 200 ? `${question.slice(0, 197)}…` : question}`,
    audiences: [{ department: 'SALES', salesUserId: await salesOwnerId(full), holderUserId: null }],
  });
  await recordTechnicalActivity(inquiry.id, actor, 'CLARIFICATION_DRAFTED', `${who} drafted a question for the customer.`);
  const draft = (await listQuotationClarifications(inquiryId, actor)).threads.find((t) => t.id === thread.id);
  if (!draft) throw new QuotationFlowError('The draft was saved but could not be read back.', 'INVALID_STATE');
  return draft;
}

/** Sales answers inside a customer thread of this quotation. */
export async function replyCustomerClarification(inquiryId: string, threadId: string, body: Record<string, unknown>, actor: RequestActor) {
  const roles = requireChatReader(actor);
  if (!(roles.sales || roles.admin)) throw new QuotationFlowError('Only Sales writes to the customer.', 'FORBIDDEN');
  const content = text(body.content, 'The message');
  const prisma = prismaOrThrow();
  const { inquiry, versions } = await chatScopeOf(inquiryId);
  await assertSalesScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  const thread = await prisma.technicalClarificationThread.findFirst({ where: { id: threadId, inquiryId: { in: versions.map((v) => v.id) }, visibility: 'CUSTOMER' }, select: { id: true } });
  if (!thread) throw new QuotationFlowError('Clarification thread not found.', 'NOT_FOUND');
  await prisma.technicalClarificationMessage.create({ data: { threadId: thread.id, authorUserId: actor.id as string, authorRole: roleOf(actor), content } });
  await prisma.technicalClarificationThread.update({ where: { id: thread.id }, data: { updatedAt: new Date() } });
  const view = (await listQuotationClarifications(inquiryId, actor)).threads.find((t) => t.id === thread.id);
  return view;
}
