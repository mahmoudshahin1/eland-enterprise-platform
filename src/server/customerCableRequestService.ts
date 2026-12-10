/**
 * Customer "Custom Cable Requests" tracker and department-leader messaging (orchestration, no Prisma here).
 *
 * Isolation rules: the customer only reads CUSTOMER-visibility threads, and every DTO is a field-by-field
 * whitelist (`customerCableRequestView`). Internal comments (INTERNAL threads), return reasons, BOM, costing
 * and engineer names never reach these functions' results.
 */

import type { RequestActor } from './auth';
import type { DepartmentLeaders } from './orgStructureRepository';
import { displayInquiryNumber } from '../domain/inquiryPortalLifecycle';
import { isCustomCableState } from '../domain/customCableWorkflow';
import {
  customerCableLifecycle,
  departmentLeaderTarget,
  NO_LIFECYCLE_FLAGS,
  type CustomerCableLifecycleFlags,
  type CustomerMessageDepartment,
} from '../domain/customerCableLifecycle';
import {
  customerOwnerKeys,
  customerOwnsRequest,
  messagePreview,
  toCustomerCableRequestDto,
  toCustomerMessageDtos,
  validateCustomerMessageBody,
  type CableRequestRowInput,
  type CustomerCableMessageDto,
  type CustomerCableRequestDto,
  type ThreadRowInput,
  type ThreadSummaryInput,
} from '../domain/customerCableRequestView';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';

/** Request row as read from the DB (extra internal columns may be present; mappers ignore them). */
export interface CableRequestRecord extends CableRequestRowInput {
  customerId: string | null;
  requestNumber: string;
  inquiry: {
    id: string;
    inquiryNumber: string;
    customerId: string;
    customerMasterId: string | null;
    customerName: string;
    commercialMetadata?: unknown;
  } | null;
}

export interface StoredThread extends ThreadRowInput {
  messages: Array<ThreadRowInput['messages'][number] & { authorName: string }>;
}

export interface AppendedMessage {
  id: string;
  authorRole: string;
  authorName: string;
  content: string;
  createdAt: Date | string;
}

export interface CustomerCableRequestDeps {
  listRequestRows(ownerKeys: string[]): Promise<CableRequestRecord[]>;
  findRequestRow(idOrNumber: string): Promise<CableRequestRecord | null>;
  lifecycleFlags(inquiryIds: string[]): Promise<Map<string, CustomerCableLifecycleFlags>>;
  threadSummaries(requestIds: string[]): Promise<Map<string, ThreadSummaryInput>>;
  /** Threads of the request (the Prisma implementation only asks for CUSTOMER ones; the service filters again). */
  listThreads(requestId: string): Promise<StoredThread[]>;
  appendMessage(input: {
    request: CableRequestRecord;
    customerId: string;
    authorUserId: string;
    authorRole: string;
    content: string;
  }): Promise<AppendedMessage>;
  findLeaders(department: CustomerMessageDepartment, customerId: string | null): Promise<DepartmentLeaders>;
  notify(event: WorkflowNotificationEvent, context: WorkflowNotificationContext): Promise<void>;
}

type Coded = Error & { code: string };
export const customerCableFail = (code: 'NOT_FOUND' | 'VALIDATION_FAILED' | 'UNAUTHORIZED', message: string): never => {
  throw Object.assign(new Error(message), { code }) as Coded;
};

function assertCustomer(actor: RequestActor): void {
  if (actor.userType !== 'customer' || !actor.id) {
    customerCableFail('UNAUTHORIZED', 'Only customer users can use custom cable request tracking.');
  }
}

export function requestRefs(row: CableRequestRecord): Array<string | null> {
  return [row.customerId, row.inquiry?.customerId ?? null, row.inquiry?.customerMasterId ?? null];
}

/** The request the customer owns, or 404 (a request of another organization is indistinguishable from a missing one). */
export async function loadOwnedRequest(
  actor: RequestActor,
  idOrNumber: string,
  deps: CustomerCableRequestDeps
): Promise<CableRequestRecord> {
  assertCustomer(actor);
  const row = await deps.findRequestRow(idOrNumber);
  if (!row || !isCustomCableState(row.customCableState) || !customerOwnsRequest(customerOwnerKeys(actor), requestRefs(row))) {
    return customerCableFail('NOT_FOUND', 'Custom cable request not found.');
  }
  return row;
}

/** Copies only the whitelisted request fields (keeps the row's internal columns out of the mapper input). */
function pickRowFields(row: CableRequestRecord): CableRequestRowInput {
  return {
    id: row.id,
    requestNumber: row.requestNumber,
    customCableState: row.customCableState,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt ?? null,
    createdMaterialNumber: row.createdMaterialNumber ?? null,
    codedMaterialNumber: row.codedMaterialNumber ?? null,
    inquiry: row.inquiry ? { id: row.inquiry.id, inquiryNumber: displayInquiryNumber(row.inquiry) } : null,
    inquiryLine: row.inquiryLine
      ? {
          lineNumber: row.inquiryLine.lineNumber,
          cableDescription: row.inquiryLine.cableDescription,
          requestedQuantity: row.inquiryLine.requestedQuantity,
          quantityUom: row.inquiryLine.quantityUom,
          materialNumber: row.inquiryLine.materialNumber ?? null,
        }
      : null,
  };
}

export async function listCustomerCableRequests(actor: RequestActor, deps: CustomerCableRequestDeps): Promise<CustomerCableRequestDto[]> {
  assertCustomer(actor);
  const keys = customerOwnerKeys(actor);
  if (keys.length === 0) return [];
  const rows = (await deps.listRequestRows(keys)).filter(
    (row) => isCustomCableState(row.customCableState) && customerOwnsRequest(keys, requestRefs(row))
  );
  if (rows.length === 0) return [];
  const inquiryIds = [...new Set(rows.map((r) => r.inquiry?.id).filter((v): v is string => Boolean(v)))];
  const [flags, summaries] = await Promise.all([deps.lifecycleFlags(inquiryIds), deps.threadSummaries(rows.map((r) => r.id))]);
  return rows.map((row) =>
    toCustomerCableRequestDto(pickRowFields(row), (row.inquiry && flags.get(row.inquiry.id)) || NO_LIFECYCLE_FLAGS, summaries.get(row.id))
  );
}

export async function listCustomerMessages(
  actor: RequestActor,
  idOrNumber: string,
  deps: CustomerCableRequestDeps
): Promise<CustomerCableMessageDto[]> {
  const row = await loadOwnedRequest(actor, idOrNumber, deps);
  return toCustomerMessageDtos(await deps.listThreads(row.id));
}

/** Department that holds the request right now, from the internal state plus quotation / order facts. */
export async function currentHolder(row: CableRequestRecord, deps: CustomerCableRequestDeps) {
  const flags = row.inquiry ? (await deps.lifecycleFlags([row.inquiry.id])).get(row.inquiry.id) : undefined;
  return customerCableLifecycle(row.customCableState, flags ?? NO_LIFECYCLE_FLAGS).holderDepartment;
}

export async function postCustomerMessage(
  actor: RequestActor,
  idOrNumber: string,
  rawBody: unknown,
  deps: CustomerCableRequestDeps
): Promise<CustomerCableMessageDto> {
  const checked = validateCustomerMessageBody(rawBody);
  if ('message' in checked) return customerCableFail('VALIDATION_FAILED', checked.message);
  const row = await loadOwnedRequest(actor, idOrNumber, deps);
  const customerId = row.customerId || row.inquiry?.customerMasterId || null;
  if (!customerId) return customerCableFail('VALIDATION_FAILED', 'This request has no customer record; messages are not available.');

  const holder = await currentHolder(row, deps);
  const message = await deps.appendMessage({ request: row, customerId, authorUserId: actor.id!, authorRole: 'CUSTOMER', content: checked.body });

  // Delivery never fails the send: the message is already stored.
  try {
    const target = departmentLeaderTarget(holder);
    const leaders = await deps.findLeaders(target.orgDepartmentCode, customerId);
    await deps.notify('CUSTOMER_TCR_MESSAGE', {
      inquiryId: row.inquiry?.id ?? null,
      inquiryNumber: row.inquiry ? displayInquiryNumber(row.inquiry) : null,
      customerName: row.inquiry?.customerName ?? null,
      customerMasterId: customerId,
      requestId: row.id,
      requestNumber: row.requestNumber,
      holderDepartment: target.orgDepartmentCode,
      leaderUserIds: leaders.userIds,
      leaderRoleCodes: leaders.roleCodes,
      messagePreview: messagePreview(checked.body),
    });
  } catch (err) {
    console.warn('[customer-cable-message] leader notification failed (message kept)', err);
  }
  return toCustomerMessageDtos([
    { visibility: 'CUSTOMER', messages: [{ id: message.id, authorRole: message.authorRole, content: message.content, createdAt: message.createdAt }] },
  ])[0];
}
