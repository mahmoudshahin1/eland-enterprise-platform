/**
 * R13-5 (D7): Urgent requests. The Sales owner asks with a reason; the active Sales Manager of the inquiry's region
 * approves or rejects (Admin only where the region has no active Sales Manager). Every rule is decided here, not by
 * a hidden button. Urgent never skips the Technical Office; see urgentRelease.ts for what an approval allows.
 */

import type { RequestActor } from './auth';
import { QuotationFlowError, loadVersion, prismaOrThrow, requireActor } from './quotationFlowService';
import { assertChatScope, requireChatReader } from './quotationChatAccess';
import { salesManagersInRegion } from './salesPricingApproval';
import { recordTechnicalActivity } from './quotationFlowTechnicalRepository';
import type { QuotationMarketRegion } from '@prisma/client';
import { deliverQuotationNotice, type QuotationNoticeToSend } from './quotationNoticeDelivery';
import { disabledChannelsFor } from './notificationEventChannels';
import { peopleOfOtherRegions } from './regionalMail';
import { quotationLabel } from '../domain/quotationLabel';
import { recipientsFor, TECHNICAL_OFFICE_ROLES } from './quotationFlowNotifications';
import { salesOwnerId } from './quotationChatService';
import { validateEnglishOnlyText } from '../domain/englishOnlyValidation';
import { notificationPaths } from '../domain/notificationTargets';
import { REGION_LABEL, isMarketRegion } from '../domain/quotationFlow';
import { salesPricingApprovalApplies } from '../domain/salesPricingApproval';
import { decisionOf, pendingNote, requestViolation, type UrgentDecisionBasis, type UrgentStatus } from '../domain/urgentRequest';

export interface UrgentRequestView {
  id: string;
  inquiryId: string;
  inquiryNumber: string;
  versionNo: number;
  customerName: string;
  region: string | null;
  regionLabel: string | null;
  requestedByName: string | null;
  reason: string;
  status: UrgentStatus;
  createdAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionBasis: UrgentDecisionBasis | null;
  rejectionReason: string | null;
  /** "No Sales Manager for this region" (and the no-region note) while nobody can decide it. */
  note: string | null;
}

export interface UrgentState {
  request: UrgentRequestView | null;
  canRequest: boolean;
  cannotRequestReason: string | null;
  canDecide: boolean;
}

function hasRole(actor: RequestActor, code: string): boolean {
  return [...(actor.roles || []), actor.role || ''].map((r) => String(r).toUpperCase()).includes(code);
}

type RequestRow = {
  id: string;
  inquiryId: string;
  region: string | null;
  requestedByUserId: string;
  reason: string;
  status: string;
  decidedByUserId: string | null;
  decidedAt: Date | null;
  decisionBasis: string | null;
  rejectionReason: string | null;
  createdAt: Date;
};

async function regionManagerState(region: string | null): Promise<{ hasRegion: boolean; managerIds: string[] }> {
  if (!region || !isMarketRegion(region)) return { hasRegion: false, managerIds: [] };
  const managers = await salesManagersInRegion(region);
  return { hasRegion: true, managerIds: managers.map((m) => m.id) };
}

async function viewOf(row: RequestRow, inquiry: { id: string; inquiryNumber: string; versionNo: number; customerName: string; marketRegion: string | null }): Promise<UrgentRequestView> {
  const prisma = prismaOrThrow();
  const ids = [row.requestedByUserId, row.decidedByUserId].filter((v): v is string => Boolean(v));
  const users = ids.length ? await prisma.userAccount.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true } }) : [];
  const name = (id: string | null) => (id ? users.find((u) => u.id === id)?.fullName ?? null : null);
  // The note follows the region the quotation has now (Sales may set it after asking).
  const region = inquiry.marketRegion ?? row.region;
  const { hasRegion, managerIds } = await regionManagerState(region);
  return {
    id: row.id,
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    versionNo: inquiry.versionNo,
    customerName: inquiry.customerName,
    region,
    regionLabel: region && isMarketRegion(region) ? REGION_LABEL[region] : null,
    requestedByName: name(row.requestedByUserId),
    reason: row.reason,
    status: row.status as UrgentStatus,
    createdAt: row.createdAt.toISOString(),
    decidedByName: name(row.decidedByUserId),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionBasis: (row.decisionBasis as UrgentDecisionBasis | null) ?? null,
    rejectionReason: row.rejectionReason,
    note: row.status === 'PENDING' ? pendingNote(hasRegion, managerIds.length > 0) : null,
  };
}

/** The status of the newest Urgent request of this version, or null. */
export async function urgentStatusOf(inquiryId: string): Promise<UrgentStatus | null> {
  const row = await prismaOrThrow().inquiryUrgentRequest.findFirst({ where: { inquiryId }, orderBy: { createdAt: 'desc' }, select: { status: true } });
  return (row?.status as UrgentStatus | undefined) ?? null;
}

async function latestRow(inquiryId: string): Promise<RequestRow | null> {
  return prismaOrThrow().inquiryUrgentRequest.findFirst({ where: { inquiryId }, orderBy: { createdAt: 'desc' } });
}

export async function getUrgentState(inquiryId: string, actor: RequestActor): Promise<UrgentState> {
  const roles = requireChatReader(actor);
  const inquiry = await loadVersion(inquiryId);
  await assertChatScope(actor, roles, inquiry);
  const row = await latestRow(inquiryId);
  const request = row ? await viewOf(row, { ...inquiry, customerName: inquiry.customerName }) : null;
  const facts = await requestFacts(inquiry, actor, row, '');
  const violation = requestViolation({ ...facts, reason: 'x' });
  const decide = request && request.status === 'PENDING' ? await decideVerdict(actor, row!, inquiry, true, '') : null;
  return { request, canRequest: !violation && roles.sales, cannotRequestReason: roles.sales ? violation : null, canDecide: decide?.ok === true };
}

async function requestFacts(inquiry: Awaited<ReturnType<typeof loadVersion>>, actor: RequestActor, row: RequestRow | null, reason: string) {
  const owner = await salesOwnerId(inquiry);
  return {
    isSalesQuotation: salesPricingApprovalApplies(inquiry),
    isVip: !salesPricingApprovalApplies(inquiry) && inquiry.quotationFlow === null,
    actorIsOwner: Boolean(actor.id) && owner === actor.id,
    versionOpen: inquiry.isCurrent && (!inquiry.quotationFlow || inquiry.quotationFlow.stage === 'SALES' || inquiry.quotationFlow.stage === 'TECHNICAL_OFFICE'),
    hasActiveRequest: Boolean(row && (row.status === 'PENDING' || row.status === 'APPROVED')),
    reason,
  };
}

async function decideVerdict(actor: RequestActor, row: RequestRow, inquiry: { marketRegion: string | null }, approve: boolean, rejectionReason: string) {
  const region = inquiry.marketRegion ?? row.region;
  const { hasRegion, managerIds } = await regionManagerState(region);
  return decisionOf({
    status: row.status as UrgentStatus,
    actorIsRequester: row.requestedByUserId === actor.id,
    actorIsAdmin: hasRole(actor, 'SYSTEM_ADMINISTRATOR'),
    actorManagesRegion: managerIds.includes(actor.id ?? ''),
    regionHasManager: managerIds.length > 0,
    hasRegion,
    approve,
    rejectionReason,
  });
}

/** Reasons are kept in English like every other free text on the quotation path. */
function assertEnglishReason(text: string, label: string): void {
  const result = validateEnglishOnlyText(text, label);
  if (result.ok === false) throw new QuotationFlowError(result.message, 'VALIDATION_FAILED');
}

export async function requestUrgent(inquiryId: string, reasonInput: unknown, actor: RequestActor): Promise<UrgentState> {
  const who = requireActor(actor);
  if (!who.roles.sales) throw new QuotationFlowError('Only Sales asks for Urgent.', 'FORBIDDEN');
  const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
  const inquiry = await loadVersion(inquiryId);
  const row = await latestRow(inquiry.id);
  const violation = requestViolation(await requestFacts(inquiry, actor, row, reason));
  if (violation) throw new QuotationFlowError(violation, violation.startsWith('Say why') ? 'VALIDATION_FAILED' : 'FORBIDDEN');
  assertEnglishReason(reason, 'The reason');
  const prisma = prismaOrThrow();
  const created = await prisma.$transaction(async (tx) => {
    // One live request per version: a second press while the first is being saved is refused.
    const live = await tx.inquiryUrgentRequest.count({ where: { inquiryId: inquiry.id, status: { in: ['PENDING', 'APPROVED'] } } });
    if (live > 0) throw new QuotationFlowError('This quotation already has an Urgent request.', 'FORBIDDEN');
    return tx.inquiryUrgentRequest.create({ data: { inquiryId: inquiry.id, region: inquiry.marketRegion, requestedByUserId: who.id, reason } });
  });
  await recordTechnicalActivity(inquiry.id, actor, 'URGENT_REQUESTED', `Urgent requested: ${reason}`);
  await notifyManagers(inquiry, created.region, who.id, who.name, reason);
  return getUrgentState(inquiry.id, actor);
}

/** Bell and mail, as the switches of the event allow. A whole office is mailed in the quotation's region only. */
async function tell(users: string[], roles: string[], exceptUserId: string, notice: QuotationNoticeToSend, region: QuotationMarketRegion | null = null) {
  const people = await recipientsFor(users, roles, exceptUserId);
  const off = await disabledChannelsFor(notice.eventCode).catch(() => new Set<'EMAIL' | 'WHATSAPP' | 'BELL'>());
  const noMail = await peopleOfOtherRegions(people.map((p) => p.id).filter((id) => !users.includes(id)), region);
  await deliverQuotationNotice(people, notice, off, { email: true, emailFailure: '[urgent] mail not queued (request kept)', noMail });
}

async function notifyManagers(inquiry: { id: string; inquiryNumber: string; versionNo: number; customerName: string; marketRegion: string | null }, region: string | null, actorId: string, actorName: string, reason: string) {
  try {
    const { managerIds } = await regionManagerState(inquiry.marketRegion ?? region);
    const to = managerIds.filter((id) => id !== actorId);
    await tell(to, [], actorId, {
      title: `Urgent requested: ${quotationLabel(inquiry.inquiryNumber, inquiry.versionNo)}`,
      message: `${actorName} asks for Urgent for ${inquiry.customerName}: ${reason.length > 200 ? `${reason.slice(0, 197)}…` : reason}`,
      eventCode: 'QUOTATION_URGENT_REQUESTED',
      entityId: inquiry.id,
      link: notificationPaths.salesQuotation(inquiry.id),
    });
  } catch (err) {
    console.warn('[urgent] notification failed:', err instanceof Error ? err.message : err);
  }
}

export async function decideUrgent(inquiryId: string, requestId: string, input: { approve: boolean; reason?: unknown }, actor: RequestActor): Promise<UrgentState> {
  const who = requireActor(actor);
  const prisma = prismaOrThrow();
  const inquiry = await loadVersion(inquiryId);
  const rejectionReason = typeof input.reason === 'string' ? input.reason.trim() : '';
  const outcome = await prisma.$transaction(async (tx) => {
    const row = await tx.inquiryUrgentRequest.findFirst({ where: { id: requestId, inquiryId: inquiry.id } });
    if (!row) throw new QuotationFlowError('The Urgent request was not found.', 'NOT_FOUND');
    if (!input.approve && rejectionReason) assertEnglishReason(rejectionReason, 'The rejection reason');
    const verdict = await decideVerdict(actor, row, inquiry, input.approve, rejectionReason);
    if (!verdict.ok) {
      const message = verdict.message ?? 'This Urgent request cannot be decided.';
      throw new QuotationFlowError(message, message.startsWith('Say why') ? 'VALIDATION_FAILED' : message.includes('already') ? 'INVALID_STATE' : 'FORBIDDEN');
    }
    // Claim it first so two managers pressing at once decide it once.
    const claimed = await tx.inquiryUrgentRequest.updateMany({
      where: { id: row.id, status: 'PENDING' },
      data: {
        status: input.approve ? 'APPROVED' : 'REJECTED',
        decidedByUserId: who.id,
        decidedAt: new Date(),
        decisionBasis: verdict.basis,
        rejectionReason: input.approve ? null : rejectionReason,
      },
    });
    if (claimed.count !== 1) throw new QuotationFlowError('This Urgent request has already been decided.', 'INVALID_STATE');
    // An approved request makes the quotation Urgent everywhere the priority is read: lists, the box order, mails.
    // A pending or rejected one changes nothing.
    if (input.approve) await tx.commercialInquiry.update({ where: { id: inquiry.id }, data: { priority: 'URGENT' } });
    return { row, basis: verdict.basis };
  });
  const verb = input.approve ? 'approved' : 'rejected';
  await recordTechnicalActivity(
    inquiry.id,
    actor,
    input.approve ? 'URGENT_APPROVED' : 'URGENT_REJECTED',
    `Urgent ${verb}${outcome.basis === 'ADMIN_REGION_WITHOUT_MANAGER' ? ' by an administrator (the region has no Sales Manager)' : ''}${input.approve ? '' : `: ${rejectionReason}`}.`
  );
  try {
    const title = `Urgent ${verb}: ${quotationLabel(inquiry.inquiryNumber, inquiry.versionNo)}`;
    await tell([outcome.row.requestedByUserId], [], '', {
      title,
      message: `${input.approve ? 'The Technical Office will prepare it first.' : `Rejected: ${rejectionReason}`}\nCustomer: ${inquiry.customerName}.`,
      eventCode: input.approve ? 'QUOTATION_URGENT_APPROVED' : 'QUOTATION_URGENT_REJECTED',
      entityId: inquiry.id,
      link: notificationPaths.salesQuotation(inquiry.id),
    });
    if (input.approve) {
      await tell(inquiry.quotationFlow?.holderUserId ? [inquiry.quotationFlow.holderUserId] : [], TECHNICAL_OFFICE_ROLES, who.id, {
        title,
        message: `Urgent: release it as soon as the cables and drums are ready. The technical offer (TDS) can be uploaded at Costing; Issue needs it.\nCustomer: ${inquiry.customerName}.`,
        eventCode: 'QUOTATION_URGENT_APPROVED',
        entityId: inquiry.id,
        link: notificationPaths.toQuotation(inquiry.id),
      }, inquiry.marketRegion as QuotationMarketRegion | null);
    }
  } catch (err) {
    console.warn('[urgent] notification failed:', err instanceof Error ? err.message : err);
  }
  return getUrgentState(inquiry.id, actor);
}

/**
 * The pending requests this actor can decide: a Sales Manager sees those of the regions they manage; an
 * administrator sees only those nobody can decide (no region, or a region without a Sales Manager).
 * One query, used by the list, the dashboard chip and its count.
 */
export async function listUrgentRequests(actor: RequestActor): Promise<{ requests: UrgentRequestView[]; total: number }> {
  const who = requireActor(actor);
  if (!who.roles.sales && !who.roles.admin) throw new QuotationFlowError('Only Sales managers and administrators see Urgent requests.', 'FORBIDDEN');
  const prisma = prismaOrThrow();
  const pending = await prisma.inquiryUrgentRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' } });
  if (pending.length === 0) return { requests: [], total: 0 };
  const inquiries = await prisma.commercialInquiry.findMany({
    where: { id: { in: pending.map((p) => p.inquiryId) } },
    select: { id: true, inquiryNumber: true, versionNo: true, customerName: true, marketRegion: true },
  });
  const manager = hasRole(actor, 'SALES_MANAGER');
  const admin = hasRole(actor, 'SYSTEM_ADMINISTRATOR');
  const views: UrgentRequestView[] = [];
  const coverage = new Map<string, boolean>();
  for (const row of pending) {
    const inquiry = inquiries.find((i) => i.id === row.inquiryId);
    if (!inquiry) continue;
    const region = inquiry.marketRegion ?? row.region;
    let managerIds: string[] = [];
    if (region && isMarketRegion(region)) {
      managerIds = (await salesManagersInRegion(region)).map((m) => m.id);
      coverage.set(region, managerIds.length > 0);
    }
    const mine = manager && managerIds.includes(who.id);
    const nobodyCanDecide = admin && managerIds.length === 0;
    if (!mine && !nobodyCanDecide) continue;
    views.push(await viewOf(row, inquiry));
  }
  return { requests: views, total: views.length };
}

/** The raw state the release and Issue checks read (no actor scoping): is this version's Urgent APPROVED. */
export async function isUrgentApproved(inquiryId: string): Promise<boolean> {
  return (await urgentStatusOf(inquiryId)) === 'APPROVED';
}
