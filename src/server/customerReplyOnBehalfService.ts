/**
 * B2: Sales records the customer's reply to an issued Sales quotation on the customer's behalf (the customer is not
 * on the portal), and closes a rejected one as lost. The decision itself goes through the one decision service
 * (recordCustomerQuotationDecision) with the actor kind SALES_ON_BEHALF, so it reaches the same readiness and Sales
 * Order path as a portal decision. Rules: src/domain/customerDecisionOnBehalf.ts.
 */
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { appendServerAudit } from './serverAudit';
import { assertCanAccessInquiryOwnership } from './rbac';
import { writeStoredFile } from './fileStorage';
import { resolveInquiryProcess } from './inquiryProcessRepository';
import { salesOwnersOf } from './quotationFlowService';
import { getV2CurrentQuotation, recordCustomerQuotationDecision } from './v2QuotationRepository';
import { flowActorRoles } from '../domain/quotationFlow';
import { userRoleCodes } from '../domain/salesQuotationPage';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import { isQuotationIssued } from '../domain/v2QuotationService';
import {
  cairoToday,
  closeAsLostRefusal,
  customerReplyRefusal,
  customerReplyStateRefusal,
  isVipPortalCustomer,
  parseCustomerReplyInput,
  readCustomerReplyRecord,
  type CustomerReplyRecord,
} from '../domain/customerDecisionOnBehalf';

type Coded = Error & { code: string };
const fail = (code: string, message: string): never => {
  throw Object.assign(new Error(message), { code }) as Coded;
};

const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) return fail('DB_UNAVAILABLE', 'Database is not configured.');
  return prisma;
}

async function loadContext(inquiryId: string, actor: RequestActor) {
  if (actor.userType === 'customer') fail('UNAUTHORIZED', 'Customers record their decision themselves.');
  if (!actor.id) fail('UNAUTHORIZED', 'Sign in is required.');
  if (!flowActorRoles(actor).sales) fail('UNAUTHORIZED', "Only Sales can record the customer's reply.");
  const prisma = requirePrisma();
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      inquiryNumber: true,
      inquiryGroupKey: true,
      customerId: true,
      customerMasterId: true,
      customerName: true,
      isCurrent: true,
      commercialMetadata: true,
      salesOutcome: true,
      salesOutcomeReason: true,
    },
  });
  if (!inquiry) return fail('NOT_FOUND', `Quotation ${inquiryId} was not found.`);
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);

  const isSalesQuotation = isSalesQuotationRecord(inquiry.commercialMetadata);
  const roles = userRoleCodes(actor);
  const isSalesManager = roles.has('SALES_MANAGER') || roles.has('SYSTEM_ADMINISTRATOR');
  const isSalesOwner = isSalesQuotation ? (await salesOwnersOf(inquiry)).ownerUserIds.includes(actor.id as string) : false;
  let vipPortalCustomer = false;
  if (isSalesQuotation && inquiry.customerMasterId) {
    const [process, activePortalUsers] = await Promise.all([
      resolveInquiryProcess(inquiry.customerMasterId),
      prisma.customerUser.count({
        where: { customerId: inquiry.customerMasterId, status: 'ACTIVE', userAccount: { isActive: true, status: 'ACTIVE' } },
      }),
    ]);
    vipPortalCustomer = isVipPortalCustomer({ customerProcessCode: process.processCode, activePortalUsers });
  }
  const quotation = isSalesQuotation ? await getV2CurrentQuotation(inquiry.id, actor) : null;
  return { inquiry, quotation, isSalesQuotation, isSalesManager, isSalesOwner, vipPortalCustomer };
}

type ReplyContext = Awaited<ReturnType<typeof loadContext>>;

export interface CustomerReplyState {
  /** This user may record the customer's reply now. */
  canRecord: boolean;
  /** Why not (null when canRecord, or when the offer is simply not issued yet and nothing is to be said). */
  recordRefusedReason: string | null;
  canCloseAsLost: boolean;
  /** The decision on the offer: by the customer on the portal or recorded by Sales. */
  decision: { decision: string; at: string | null; by: string | null; reason: string | null } | null;
  /** The reply Sales recorded on the customer's behalf (PO, date, attachment, who and when). */
  record: CustomerReplyRecord | null;
  salesOutcome: string | null;
  salesOutcomeReason: string | null;
}

function stateOf(ctx: ReplyContext): CustomerReplyState {
  const q = ctx.quotation;
  const eligibility = customerReplyRefusal(ctx);
  const stateRefusal = customerReplyStateRefusal({
    isCurrent: ctx.inquiry.isCurrent,
    issued: Boolean(q && isQuotationIssued(q)),
    decision: q?.customerDecision ?? null,
  });
  const recordRefusedReason = eligibility ?? stateRefusal;
  const closeRefusal = closeAsLostRefusal({
    isSalesQuotation: ctx.isSalesQuotation,
    isSalesOwner: ctx.isSalesOwner,
    isSalesManager: ctx.isSalesManager,
    decision: q?.customerDecision ?? null,
    salesOutcome: ctx.inquiry.salesOutcome,
  });
  return {
    canRecord: recordRefusedReason === null,
    recordRefusedReason,
    canCloseAsLost: closeRefusal === null && ctx.inquiry.isCurrent,
    decision: q?.customerDecision
      ? {
          decision: q.customerDecision,
          at: q.customerDecisionAt ? q.customerDecisionAt.toISOString() : null,
          by: q.customerDecisionBy ?? null,
          reason: q.customerDecisionReason ?? null,
        }
      : null,
    record: readCustomerReplyRecord(ctx.inquiry.commercialMetadata),
    salesOutcome: ctx.inquiry.salesOutcome,
    salesOutcomeReason: ctx.inquiry.salesOutcomeReason,
  };
}

export async function getCustomerReplyState(inquiryId: string, actor: RequestActor): Promise<CustomerReplyState> {
  return stateOf(await loadContext(inquiryId, actor));
}

/** The customer's written acceptance (or letter), checked and stored before the decision is recorded. */
async function storeReplyAttachment(raw: unknown, ctx: ReplyContext, actor: RequestActor) {
  if (raw == null) return null;
  const a = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const fileName = typeof a.fileName === 'string' ? a.fileName.trim() : '';
  if (!fileName) return fail('VALIDATION', 'The attached file has no name.');
  const contentBase64 = typeof a.contentBase64 === 'string' ? a.contentBase64.replace(/^data:[^;]+;base64,/, '') : '';
  const content = Buffer.from(contentBase64, 'base64');
  if (!content.length) return fail('VALIDATION', 'The attached file is empty.');
  if (content.length > MAX_ATTACHMENT_BYTES) return fail('VALIDATION', 'The attached file is larger than 8 MB.');
  const mimeType = (typeof a.mimeType === 'string' && a.mimeType.trim()) || 'application/octet-stream';
  const stored = await writeStoredFile(actor, {
    fileName,
    mimeType,
    content,
    ownerCustomerId: ctx.inquiry.customerMasterId || ctx.inquiry.customerId,
  });
  return { storedFileId: stored.id, fileName, mimeType, byteSize: content.length };
}

/** Records the customer's reply on their behalf: Accepted (PO / reference and date), Rejected (reason) or Clarification (note). */
export async function recordCustomerReplyOnBehalf(inquiryId: string, body: unknown, actor: RequestActor): Promise<CustomerReplyState> {
  const ctx = await loadContext(inquiryId, actor);
  const refusal = customerReplyRefusal(ctx);
  if (refusal) fail('UNAUTHORIZED', refusal);
  const state = stateOf(ctx);
  if (!state.canRecord) fail('CONFLICT', state.recordRefusedReason ?? 'The customer reply cannot be recorded now.');
  const parsed = parseCustomerReplyInput(body, cairoToday());
  if (parsed.ok === false) return fail('VALIDATION', parsed.message);
  const input = parsed.value;
  const attachment = await storeReplyAttachment((body as Record<string, unknown> | null)?.attachment ?? null, ctx, actor);
  const record: CustomerReplyRecord = {
    ...input,
    recordedByUserId: actor.id ?? null,
    recordedByName: actor.name || actor.email || 'Sales',
    recordedAt: new Date().toISOString(),
    attachmentId: null,
    attachmentName: null,
  };
  await recordCustomerQuotationDecision(ctx.inquiry.id, actor, { decision: input.decision, reason: input.reason ?? undefined }, { onBehalf: { record, attachment } });
  return getCustomerReplyState(ctx.inquiry.id, actor);
}

/** Closes a Sales quotation the customer rejected as lost, with the existing Sales outcome (salesOutcome LOST). */
export async function closeSalesQuotationAsLost(inquiryId: string, body: unknown, actor: RequestActor): Promise<CustomerReplyState> {
  const ctx = await loadContext(inquiryId, actor);
  if (!ctx.inquiry.isCurrent) fail('CONFLICT', 'This is an earlier version. Open the current version to close it.');
  const refusal = closeAsLostRefusal({
    isSalesQuotation: ctx.isSalesQuotation,
    isSalesOwner: ctx.isSalesOwner,
    isSalesManager: ctx.isSalesManager,
    decision: ctx.quotation?.customerDecision ?? null,
    salesOutcome: ctx.inquiry.salesOutcome,
  });
  if (refusal) fail(ctx.isSalesOwner || ctx.isSalesManager ? 'CONFLICT' : 'UNAUTHORIZED', refusal);
  const given = typeof (body as Record<string, unknown> | null)?.reason === 'string' ? String((body as Record<string, unknown>).reason).trim() : '';
  const reason = given || ctx.quotation?.customerDecisionReason?.trim() || '';
  if (!reason) fail('VALIDATION', 'Enter the reason the quotation was lost.');
  const prisma = requirePrisma();
  const { count } = await prisma.commercialInquiry.updateMany({
    where: { id: ctx.inquiry.id, salesOutcome: null },
    data: { salesOutcome: 'LOST', salesOutcomeReason: reason, salesClosedAt: new Date() },
  });
  if (count === 0) fail('CONFLICT', 'This quotation is already closed in Sales.');
  await appendServerAudit({
    actorId: actor.id,
    actorName: actor.name || actor.email,
    entity: 'CommercialInquiry',
    entityId: ctx.inquiry.inquiryNumber,
    action: 'SALES_MARK_LOST',
    oldValue: { salesOutcome: null },
    newValue: { salesOutcome: 'LOST', reason },
    message: `Closed as lost after the customer rejected the offer: ${ctx.inquiry.inquiryNumber}`,
  }).catch((err) => console.warn('[customer-reply] audit failed', ctx.inquiry.inquiryNumber, err));
  try {
    const { notifyWorkflowTransition } = await import('./workflowNotificationService');
    await notifyWorkflowTransition('SALES_LOST', {
      inquiryId: ctx.inquiry.id,
      inquiryNumber: ctx.inquiry.inquiryNumber,
      customerName: ctx.inquiry.customerName,
      customerMasterId: ctx.inquiry.customerMasterId,
      reason,
      requestId: ctx.inquiry.id,
    });
  } catch {
    // a notice that fails never undoes the close
  }
  return getCustomerReplyState(ctx.inquiry.id, actor);
}
