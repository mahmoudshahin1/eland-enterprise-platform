/**
 * R13-4 rule 2: the owning department resolves a return request.
 *
 * Accept means the owner runs the matching formal step (Costing: Return to Technical Office; Technical Office:
 * Return to Sales; Sales: copy to a new version). The request links to that step and closes as ACCEPTED. Decline
 * needs a reason and changes nothing else. Only the owning department resolves, and nothing here writes the
 * stage, holder or owner except through the formal step itself.
 */

import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { QuotationFlowError, loadVersion, runQuotationFlowAction, stateOf } from './quotationFlowService';
import { assertChatScope, assertSalesScope, requireChatReader } from './quotationChatAccess';
import { chatScopeOf } from './quotationChatService';
import { notifyChat } from './quotationChatNotifications';
import { quotationLabel } from '../domain/quotationLabel';
import { recordTechnicalActivity } from './quotationFlowTechnicalRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { validateEnglishOnlyText } from '../domain/englishOnlyValidation';
import { flowOwnerOf, type FlowDepartment } from '../domain/quotationFlow';
import { DEPARTMENT_LABEL, acceptStepFor, mayResolveReturnRequest, resolutionViolation } from '../domain/quotationComments';

function prismaOrThrow() {
  const prisma = getPrisma();
  if (!prisma) throw new QuotationFlowError('Database is not configured.', 'INVALID_STATE');
  return prisma;
}

function reasonText(value: unknown, label: string, required: boolean): string {
  if ((value === undefined || value === null || value === '') && !required) return '';
  const checked = validateEnglishOnlyText(value, label);
  if (checked.ok === false) throw new QuotationFlowError(checked.message, 'VALIDATION_FAILED');
  const out = checked.value.trim();
  if (required && !out) throw new QuotationFlowError(`${label} is required.`, 'VALIDATION_FAILED');
  if (out.length > 2000) throw new QuotationFlowError(`${label} can have at most 2000 characters.`, 'VALIDATION_FAILED');
  return out;
}

async function loadRequest(inquiryId: string, requestId: string, actor: RequestActor) {
  const roles = requireChatReader(actor);
  const prisma = prismaOrThrow();
  const { inquiry, rootKey } = await chatScopeOf(inquiryId);
  await assertChatScope(actor, roles, { id: inquiry.id, marketRegion: inquiry.marketRegion });
  const request = await prisma.quotationReturnRequest.findFirst({ where: { id: requestId, rootKey } });
  if (!request) throw new QuotationFlowError('Return request not found.', 'NOT_FOUND');
  const toDepartment = request.toDepartment as FlowDepartment;
  if (!mayResolveReturnRequest(roles, toDepartment)) {
    throw new QuotationFlowError(`Only ${DEPARTMENT_LABEL[toDepartment]}, which owns the quotation, accepts or declines a return request.`, 'FORBIDDEN');
  }
  return { roles, request, toDepartment, inquiry };
}

async function tellResolution(
  kind: 'ACCEPTED' | 'DECLINED',
  request: { requestedByUserId: string; requestedByDepartment: string; toDepartment: string; inquiryId: string; versionNo: number },
  actor: RequestActor,
  inquiry: { inquiryNumber: string },
  reason = ''
) {
  const who = actor.name || actor.email || 'Someone';
  const tm = request.requestedByDepartment === 'TECHNICAL_OFFICE' || request.toDepartment === 'TECHNICAL_OFFICE';
  await notifyChat({
    eventCode: kind === 'ACCEPTED' ? 'QUOTATION_RETURN_ACCEPTED' : 'QUOTATION_RETURN_DECLINED',
    inquiryId: request.inquiryId,
    inquiryNumber: inquiry.inquiryNumber,
    versionNo: request.versionNo,
    actorUserId: actor.id as string,
    actorName: who,
    title: `Return request ${kind === 'ACCEPTED' ? 'accepted' : 'declined'}: ${quotationLabel(inquiry.inquiryNumber, request.versionNo)}`,
    message: `${who} (${DEPARTMENT_LABEL[request.toDepartment as FlowDepartment]}) ${kind === 'ACCEPTED' ? 'accepted' : 'declined'} the return request.${reason ? ` Reason: ${reason}` : ''}`,
    audiences: [
      { department: request.requestedByDepartment as FlowDepartment, salesUserId: null, holderUserId: null, onlyUsers: [request.requestedByUserId] },
      ...(tm ? [{ department: 'TECHNICAL_OFFICE' as FlowDepartment, salesUserId: null, holderUserId: null, onlyUsers: [], extraRoles: ['TECHNICAL_OFFICE_MANAGER'] }] : []),
    ],
  });
}

export async function acceptReturnRequest(inquiryId: string, requestId: string, body: Record<string, unknown>, actor: RequestActor) {
  const { roles, request, toDepartment, inquiry } = await loadRequest(inquiryId, requestId, actor);
  const violation = resolutionViolation(request.status, 'ACCEPT', '');
  if (violation) throw new QuotationFlowError(violation.message, violation.code);
  const prisma = prismaOrThrow();
  // The request is for the version that was current; accept only while the quotation is still with that department.
  const version = await loadVersion(request.inquiryId);
  const owner = flowOwnerOf(stateOf(version));
  if (!version.isCurrent || owner.department !== toDepartment) {
    throw new QuotationFlowError(`The quotation is no longer with ${DEPARTMENT_LABEL[toDepartment]}. Decline this request to close it.`, 'INVALID_STATE');
  }
  const step = acceptStepFor(toDepartment);
  if (step.kind === 'NONE') throw new QuotationFlowError(step.reason, 'INVALID_STATE');
  if (step.kind === 'COPY_TO_NEW_VERSION') await assertSalesScope(actor, roles, { id: version.id, marketRegion: version.marketRegion });
  const comment = reasonText(body.comment, 'The comment', false) || `Return request accepted: ${request.reason}`;

  // Claim first, so two clicks never run the step twice; put it back if the step is refused.
  const claimed = await prisma.quotationReturnRequest.updateMany({
    where: { id: request.id, status: 'OPEN' },
    data: { status: 'ACCEPTED', resolvedByUserId: actor.id as string, resolvedAt: new Date(), resolutionReason: comment, linkedAction: step.kind === 'FLOW_ACTION' ? step.action : 'COPY_TO_NEW_VERSION' },
  });
  if (claimed.count !== 1) throw new QuotationFlowError('This request was just resolved by someone else.', 'INVALID_STATE');
  try {
    let linkedFlowEventId: string | null = null;
    if (step.kind === 'FLOW_ACTION') {
      await runQuotationFlowAction(request.inquiryId, { action: step.action, comment }, actor);
      const event = await prisma.quotationFlowEvent.findFirst({
        where: { inquiryId: request.inquiryId, action: step.action, actorUserId: actor.id as string },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      linkedFlowEventId = event?.id ?? null;
    } else {
      await copyInquiryToNewVersion(request.inquiryId, actor, { mode: 'STAFF', reason: comment });
    }
    if (linkedFlowEventId) await prisma.quotationReturnRequest.update({ where: { id: request.id }, data: { linkedFlowEventId } });
  } catch (err) {
    await prisma.quotationReturnRequest.updateMany({
      where: { id: request.id, status: 'ACCEPTED' },
      data: { status: 'OPEN', resolvedByUserId: null, resolvedAt: null, resolutionReason: null, linkedAction: null, linkedFlowEventId: null },
    });
    throw err;
  }
  await recordTechnicalActivity(request.inquiryId, actor, 'RETURN_REQUEST_ACCEPTED', `${actor.name || actor.email || 'Someone'} accepted the return request and ran the step.`);
  await tellResolution('ACCEPTED', request, actor, inquiry);
  return prisma.quotationReturnRequest.findUniqueOrThrow({ where: { id: request.id } });
}

export async function declineReturnRequest(inquiryId: string, requestId: string, body: Record<string, unknown>, actor: RequestActor) {
  const { request, inquiry } = await loadRequest(inquiryId, requestId, actor);
  const reason = reasonText(body.reason, 'The reason', false);
  const violation = resolutionViolation(request.status, 'DECLINE', reason);
  if (violation) throw new QuotationFlowError(violation.message, violation.code);
  const prisma = prismaOrThrow();
  const done = await prisma.quotationReturnRequest.updateMany({
    where: { id: request.id, status: 'OPEN' },
    data: { status: 'DECLINED', resolvedByUserId: actor.id as string, resolvedAt: new Date(), resolutionReason: reason },
  });
  if (done.count !== 1) throw new QuotationFlowError('This request was just resolved by someone else.', 'INVALID_STATE');
  await recordTechnicalActivity(request.inquiryId, actor, 'RETURN_REQUEST_DECLINED', `${actor.name || actor.email || 'Someone'} declined the return request: ${reason}`);
  await tellResolution('DECLINED', request, actor, inquiry, reason);
  return prisma.quotationReturnRequest.findUniqueOrThrow({ where: { id: request.id } });
}
