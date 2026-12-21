/**
 * One action per function for an inquiry line's attachments: list, upload, download, delete. Each takes the actor,
 * inquiry id and line id, applies the ownership/line checks and the Technical Sheet visibility rule, and returns
 * the result or throws a coded error (NOT_FOUND / UNAUTHORIZED / INVALID_STATE / ...) for the route to map to a
 * response. Routes only parse the request and call one of these.
 */
import { assertCanAccessInquiryOwnership } from './rbac';
import { getInquiryById } from './commercialRepository';
import { assertLineOfInquiry } from './quotationFlowTechnicalRepository';
import {
  deleteInquiryLineAttachment,
  getInquiryLineAttachmentContent,
  listInquiryLineAttachments,
  upsertInquiryLineAttachment,
} from './attachmentRepository';
import { LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET } from '../domain/inquiryLineAttachments';
import { flowActorRoles } from '../domain/quotationFlow';
import { actorMaySeeCostingTechnicalSheet, visibleLineAttachments } from './lineAttachmentVisibility';
import type { RequestActor } from './auth';

function codedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

/**
 * A line's attachments belong to the inquiry's owner/customer, same as the inquiry itself: confirm the line is
 * actually one of the inquiry's lines, then apply the same ownership check as reading the inquiry.
 */
async function requireLineAccess(actor: RequestActor, inquiryId: string, lineId: string): Promise<void> {
  const inquiry = await getInquiryById(inquiryId);
  if (!inquiry) throw codedError('NOT_FOUND', 'Inquiry not found.');
  assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  try {
    await assertLineOfInquiry(inquiryId, lineId);
  } catch (err: any) {
    throw codedError('NOT_FOUND', err.message || 'Inquiry line not found.');
  }
}

export async function listLineAttachmentsForActor(actor: RequestActor, inquiryId: string, lineId: string) {
  await requireLineAccess(actor, inquiryId, lineId);
  const attachments = await listInquiryLineAttachments(lineId);
  return visibleLineAttachments(actor, attachments);
}

export async function uploadLineAttachmentForActor(
  actor: RequestActor,
  inquiryId: string,
  lineId: string,
  body: { kind?: string; fileName: string; mimeType?: string; contentBase64: string; source?: string }
) {
  await requireLineAccess(actor, inquiryId, lineId);
  if (body.kind === LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET && !flowActorRoles(actor).technicalOffice) {
    throw codedError('UNAUTHORIZED', 'Only Technical Office may upload the Technical Sheet.');
  }
  return upsertInquiryLineAttachment(lineId, body as { kind: string; fileName: string; mimeType?: string; contentBase64: string; source?: string }, actor);
}

export async function downloadLineAttachmentForActor(
  actor: RequestActor,
  inquiryId: string,
  lineId: string,
  attachmentId: string
) {
  await requireLineAccess(actor, inquiryId, lineId);
  const kindFilter = actorMaySeeCostingTechnicalSheet(actor)
    ? undefined
    : { exclude: LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET };
  return getInquiryLineAttachmentContent(lineId, attachmentId, kindFilter);
}

export async function deleteLineAttachmentForActor(
  actor: RequestActor,
  inquiryId: string,
  lineId: string,
  attachmentId: string
) {
  await requireLineAccess(actor, inquiryId, lineId);
  if (!actorMaySeeCostingTechnicalSheet(actor)) {
    const existing = await listInquiryLineAttachments(lineId);
    const target = existing.find((a) => a.id === attachmentId);
    if (target?.kind === LINE_ATTACHMENT_KIND_COSTING_TECH_SHEET) {
      throw codedError('NOT_FOUND', 'Attachment not found.');
    }
  }
  return deleteInquiryLineAttachment(lineId, attachmentId, actor);
}
