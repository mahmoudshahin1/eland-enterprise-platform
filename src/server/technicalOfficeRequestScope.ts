import { DomainError } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { assertCanAccessInquiryOwnership } from './rbac';

/**
 * Who and what a direct Technical Office request (POST /api/technical-office/requests) is linked to.
 * Every id written to the request's foreign keys is checked first, so a stale or foreign id is a clear
 * validation error instead of a database failure. Customers always file under their own Customer and
 * their own inquiries; only internal users may name another customer or the Technical Office assignee.
 */

export interface TechnicalOfficeRequestScopeInput {
  customerId?: unknown;
  inquiryId?: unknown;
  inquiryLineId?: unknown;
  assignedToUserId?: unknown;
}

export interface TechnicalOfficeRequestScope {
  customerId: string | undefined;
  inquiryId: string | undefined;
  inquiryLineId: string | undefined;
  assignedToUserId: string | undefined;
}

export interface TechnicalOfficeRequestScopeLookups {
  customerExists(customerId: string): Promise<boolean>;
  userExists(userId: string): Promise<boolean>;
  findInquiry(inquiryId: string): Promise<{ id: string; customerId: string; customerMasterId: string | null } | null>;
  findInquiryLine(lineId: string): Promise<{ id: string; inquiryId: string } | null>;
  findPrimaryAssignee(customerId: string): Promise<string | null>;
}

const idOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

function invalid(field: string, message: string): never {
  throw new DomainError('VALIDATION_FAILED', message, { fieldErrors: { [field]: message } });
}

export async function resolveTechnicalOfficeRequestScope(
  actor: RequestActor,
  input: TechnicalOfficeRequestScopeInput,
  lookups: TechnicalOfficeRequestScopeLookups
): Promise<TechnicalOfficeRequestScope> {
  const isCustomer = actor.userType === 'customer';

  let customerId: string | undefined;
  const requestedCustomerId = isCustomer ? undefined : idOf(input.customerId);
  if (requestedCustomerId) {
    if (!(await lookups.customerExists(requestedCustomerId))) invalid('customerId', `Customer ${requestedCustomerId} not found.`);
    customerId = requestedCustomerId;
  } else {
    const own = idOf(actor.customerId);
    customerId = own && (await lookups.customerExists(own)) ? own : undefined;
  }

  let inquiryId = idOf(input.inquiryId);
  const inquiryLineId = idOf(input.inquiryLineId);
  if (inquiryLineId) {
    const line = await lookups.findInquiryLine(inquiryLineId);
    if (!line) invalid('inquiryLineId', `Inquiry line ${inquiryLineId} not found.`);
    if (inquiryId && line.inquiryId !== inquiryId) invalid('inquiryLineId', 'The inquiry line does not belong to this inquiry.');
    inquiryId = line.inquiryId;
  }
  if (inquiryId) {
    const inquiry = await lookups.findInquiry(inquiryId);
    if (!inquiry) invalid('inquiryId', `Inquiry ${inquiryId} not found.`);
    assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId);
  }

  let assignedToUserId = isCustomer ? undefined : idOf(input.assignedToUserId);
  if (assignedToUserId && !(await lookups.userExists(assignedToUserId))) {
    invalid('assignedToUserId', `User ${assignedToUserId} not found.`);
  }
  if (!assignedToUserId && customerId) {
    assignedToUserId = (await lookups.findPrimaryAssignee(customerId)) ?? undefined;
  }

  return { customerId, inquiryId, inquiryLineId, assignedToUserId };
}
