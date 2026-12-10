/**
 * Internal side of the customer message thread: the leader of a department reads and answers what the customer
 * wrote on a custom cable request. Only the CUSTOMER thread is touched; the internal comments panel is unrelated.
 */

import type { RequestActor } from './auth';
import { actorRoleCodes } from './orgStructureRepository';
import { primaryStaffRole } from '../domain/staffRoleLabel';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { isCustomCableState } from '../domain/customCableWorkflow';
import {
  CUSTOMER_VISIBILITY,
  messagePreview,
  validateCustomerMessageBody,
  type StaffCustomerMessageDto,
} from '../domain/customerCableRequestView';
import {
  customerCableFail,
  type AppendedMessage,
  type CableRequestRecord,
  type CustomerCableRequestDeps,
} from './customerCableRequestService';

/** Facts about the staff user needed to decide whether they lead a department for this request. */
export interface StaffMessageAccess {
  /** Users of the customer's Sales teams (sales owners). */
  salesOwnerUserIds: string[];
  /** Holds a MANAGER position in an active team. */
  isTeamManager: boolean;
  /** For Technical Office team managers: the request is inside their team's visibility. */
  teamScopeAllows: boolean;
}

export interface StaffCustomerMessageDeps extends CustomerCableRequestDeps {
  staffAccess(actor: RequestActor, row: CableRequestRecord): Promise<StaffMessageAccess>;
}

const LEADER_ROLES = ['SYSTEM_ADMINISTRATOR', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_MANAGER', 'SALES_MANAGER'];

/** Leaders only: administrators, department managers, sales owners of the customer and team managers. Engineers never. */
export function canHandleCustomerMessages(actor: RequestActor, access: StaffMessageAccess): boolean {
  const roles = actorRoleCodes(actor);
  if (roles.some((r) => LEADER_ROLES.includes(r))) return true;
  if (actor.id && access.salesOwnerUserIds.includes(actor.id)) return true;
  return access.isTeamManager && access.teamScopeAllows;
}

async function loadHandledRequest(actor: RequestActor, idOrNumber: string, deps: StaffCustomerMessageDeps): Promise<CableRequestRecord> {
  if (actor.userType === 'customer' || (!actor.id && !actor.email)) {
    return customerCableFail('UNAUTHORIZED', 'Customer messages are available to department leaders only.');
  }
  const row = await deps.findRequestRow(idOrNumber);
  if (!row || !isCustomCableState(row.customCableState)) return customerCableFail('NOT_FOUND', `Request ${idOrNumber} not found.`);
  const access = await deps.staffAccess(actor, row);
  // 404 (not 403) outside the actor's scope so request numbers cannot be probed.
  if (!canHandleCustomerMessages(actor, access)) return customerCableFail('NOT_FOUND', `Request ${idOrNumber} not found.`);
  return row;
}

export async function listStaffCustomerMessages(
  actor: RequestActor,
  idOrNumber: string,
  deps: StaffCustomerMessageDeps
): Promise<StaffCustomerMessageDto[]> {
  const row = await loadHandledRequest(actor, idOrNumber, deps);
  return (await deps.listThreads(row.id))
    .filter((thread) => thread.visibility === CUSTOMER_VISIBILITY)
    .flatMap((thread) => thread.messages)
    .map((m) => toStaffDto(m))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function toStaffDto(m: { id: string; authorRole: string; authorName: string; content: string; createdAt: Date | string }): StaffCustomerMessageDto {
  return {
    id: m.id,
    from: String(m.authorRole).toUpperCase() === 'CUSTOMER' ? 'customer' : 'staff',
    authorName: m.authorName || 'Unknown',
    authorRole: m.authorRole,
    body: m.content,
    createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : new Date(m.createdAt).toISOString(),
  };
}

export async function postStaffCustomerReply(
  actor: RequestActor,
  idOrNumber: string,
  rawBody: unknown,
  deps: StaffCustomerMessageDeps
): Promise<StaffCustomerMessageDto> {
  const checked = validateCustomerMessageBody(rawBody);
  if ('message' in checked) return customerCableFail('VALIDATION_FAILED', checked.message);
  const row = await loadHandledRequest(actor, idOrNumber, deps);
  const customerId = row.customerId || row.inquiry?.customerMasterId || null;
  if (!customerId) return customerCableFail('VALIDATION_FAILED', 'This request has no customer record; messages are not available.');

  const role = primaryStaffRole(actorRoleCodes(actor));
  const message: AppendedMessage = await deps.appendMessage({ request: row, customerId, authorUserId: actor.id!, authorRole: role, content: checked.body });
  try {
    await deps.notify('STAFF_TCR_REPLY', {
      inquiryId: row.inquiry?.id ?? null,
      inquiryNumber: row.inquiry ? displayInquiryNumber(row.inquiry) : null,
      customerName: row.inquiry?.customerName ?? null,
      customerMasterId: customerId,
      requestId: row.id,
      requestNumber: row.requestNumber,
      messagePreview: messagePreview(checked.body),
    });
  } catch (err) {
    console.warn('[customer-cable-message] customer notification failed (reply kept)', err);
  }
  return toStaffDto({ ...message, authorName: message.authorName || actor.name || 'Unknown' });
}
