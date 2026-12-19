/**
 * Q1: who may use the customer clarification threads (/api/commercial/clarifications) and on which company.
 *
 * - Every call needs a signed-in user (an account id), otherwise 401.
 * - Customers pass the P4 company gate (exactly one company), need the customer portal inquiry permissions the other
 *   inquiry pages use (CUSTOMER_PORTAL:INQUIRY:VIEW to read, plus CUSTOMER_PORTAL:INQUIRY:UPDATE to open or answer),
 *   and only ever see or post into CUSTOMER threads of their own company whose inquiry they own. They cannot resolve
 *   a thread.
 * - Staff need the inquiry permissions the inquiry pages use: COMMERCIAL:INQUIRY:VIEW to read, and
 *   COMMERCIAL:INQUIRY:UPDATE plus the Sales write rule (canWriteCommercialRecords) to open, reply or resolve.
 *   Technical Office engineers are refused, as on every commercial inquiry route (assertNotTechnicalOfficeEngineer).
 * - This router serves only CUSTOMER threads that are not a Technical Office request's conversation. INTERNAL threads
 *   (ticket comments, the quotation chat) and the customer messages of a custom cable request have their own pages
 *   and their own access rules, so they are "not found" here.
 * - A thread's company is never taken from a customer's request body and never falls back to a fixed company.
 *
 * Every check fails closed. Refusals never echo another company's data, and a thread or inquiry outside the
 * actor's reach answers 404 exactly like one that does not exist.
 */

import type { RequestActor } from './auth';
import { DomainError } from '../platform/errors/domainError';
import { hasPermission } from '../domain/rbacEngine';
import { assertCanAccessInquiryOwnership, assertNotTechnicalOfficeEngineer, canWriteCommercialRecords } from './rbac';
import { CUSTOMER_VISIBILITY } from './requestCommentRepository';
import { actorRoleCodes } from './orgStructureRepository';
import { primaryStaffRole } from '../domain/staffRoleLabel';

/** The thread statuses the platform uses (column default OPEN; resolve sets RESOLVED). */
export const CLARIFICATION_THREAD_STATUSES = ['OPEN', 'RESOLVED'] as const;
export type ClarificationThreadStatus = (typeof CLARIFICATION_THREAD_STATUSES)[number];

export type ClarificationNeed = 'read' | 'write';

export interface ClarificationDenial {
  status: 400 | 401 | 403 | 404;
  code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'VALIDATION_FAILED';
  error: string;
}

export const THREAD_NOT_FOUND: ClarificationDenial = { status: 404, code: 'NOT_FOUND', error: 'Clarification thread not found.' };
export const ANCHOR_NOT_FOUND: ClarificationDenial = {
  status: 404,
  code: 'NOT_FOUND',
  error: 'The inquiry, line or quotation was not found.',
};

const deny = (status: ClarificationDenial['status'], code: ClarificationDenial['code'], error: string): ClarificationDenial => ({
  status,
  code,
  error,
});

export const isCustomerActor = (actor: RequestActor) => actor.userType === 'customer';

/** 401 unless the request carries a resolved account. Writes store the account id, so an id is required. */
export function signInDenial(actor: RequestActor): ClarificationDenial | null {
  return actor.id ? null : deny(401, 'UNAUTHORIZED', 'Sign in is required.');
}

/**
 * Staff permission for the clarification threads (customers return null: the P4 gate and the ownership checks
 * decide for them). Read: COMMERCIAL:INQUIRY:VIEW. Write (open, reply, resolve): COMMERCIAL:INQUIRY:UPDATE and the
 * Sales write rule. The permission must be held explicitly: an account with no permissions is refused.
 */
export function staffPermissionDenial(actor: RequestActor, need: ClarificationNeed): ClarificationDenial | null {
  if (isCustomerActor(actor)) return null;
  try {
    assertNotTechnicalOfficeEngineer(actor, 'customer clarification threads');
  } catch (err) {
    if (err instanceof DomainError) return deny(403, 'FORBIDDEN', err.message);
    throw err;
  }
  if (need === 'read') {
    return hasPermission(actor, 'COMMERCIAL', 'INQUIRY', 'VIEW')
      ? null
      : deny(403, 'FORBIDDEN', 'Your role cannot view customer clarification threads.');
  }
  if (!hasPermission(actor, 'COMMERCIAL', 'INQUIRY', 'UPDATE') || !canWriteCommercialRecords(actor)) {
    return deny(403, 'FORBIDDEN', 'Your role cannot open, answer or resolve customer clarification threads.');
  }
  return null;
}

/** The customer portal permission codes this router needs (the same codes the inquiry pages check). */
export const CUSTOMER_INQUIRY_VIEW = 'CUSTOMER_PORTAL:INQUIRY:VIEW';
export const CUSTOMER_INQUIRY_UPDATE = 'CUSTOMER_PORTAL:INQUIRY:UPDATE';

/**
 * Customer portal permission for the clarification threads (staff return null: staffPermissionDenial decides for
 * them). Read: CUSTOMER_PORTAL:INQUIRY:VIEW. Write (open a thread, post a message): CUSTOMER_PORTAL:INQUIRY:VIEW and
 * CUSTOMER_PORTAL:INQUIRY:UPDATE. `permissions` is the customer user's active portal permission list; an empty or
 * narrowed list is refused, never let through.
 */
export function customerPortalPermissionDenial(
  actor: RequestActor,
  need: ClarificationNeed,
  permissions: readonly string[]
): ClarificationDenial | null {
  if (!isCustomerActor(actor)) return null;
  if (!permissions.includes(CUSTOMER_INQUIRY_VIEW)) {
    return deny(403, 'FORBIDDEN', `Customer portal permission required: ${CUSTOMER_INQUIRY_VIEW}`);
  }
  if (need === 'write' && !permissions.includes(CUSTOMER_INQUIRY_UPDATE)) {
    return deny(403, 'FORBIDDEN', `Customer portal permission required: ${CUSTOMER_INQUIRY_UPDATE}`);
  }
  return null;
}

/**
 * The authorRole stored on a message: CUSTOMER for a customer, otherwise the author's main staff role (same rule as
 * the Technical Office request comments, requestCommentRepository), so a Sales reply is not labelled Technical Office.
 */
export function messageAuthorRole(actor: RequestActor): string {
  return isCustomerActor(actor) ? 'CUSTOMER' : primaryStaffRole(actorRoleCodes(actor));
}

/** Resolving or reopening a thread is staff work; the customer pages have no such action. */
export function resolveDenial(actor: RequestActor): ClarificationDenial | null {
  return isCustomerActor(actor) ? deny(403, 'FORBIDDEN', 'Customers cannot resolve clarification threads.') : null;
}

/** True when a customer actor owns the inquiry (same rule as the inquiry pages: assertCanAccessInquiryOwnership). */
export function customerOwnsInquiry(actor: RequestActor, inquiry: { customerId: string; customerMasterId?: string | null }): boolean {
  try {
    assertCanAccessInquiryOwnership(actor, inquiry.customerId, inquiry.customerMasterId ?? null);
    return true;
  } catch (err) {
    if (err instanceof DomainError) return false;
    throw err;
  }
}

export interface ClarificationThreadAccessRow {
  visibility?: string | null;
  customerId?: string | null;
  technicalOfficeRequestId?: string | null;
  inquiry?: { customerId: string; customerMasterId?: string | null } | null;
}

/**
 * Whether the actor may read, reply to or resolve this thread (the staff permission is checked before). Anything
 * outside the actor's reach is 404, so thread ids cannot be probed.
 */
export function threadAccessDenial(actor: RequestActor, thread: ClarificationThreadAccessRow | null | undefined): ClarificationDenial | null {
  if (!thread) return THREAD_NOT_FOUND;
  if (thread.visibility !== CUSTOMER_VISIBILITY) return THREAD_NOT_FOUND;
  if (thread.technicalOfficeRequestId) return THREAD_NOT_FOUND;
  if (!isCustomerActor(actor)) return null;
  if (!actor.customerId || thread.customerId !== actor.customerId) return THREAD_NOT_FOUND;
  if (thread.inquiry && !customerOwnsInquiry(actor, thread.inquiry)) return THREAD_NOT_FOUND;
  return null;
}

/** The list filter: CUSTOMER threads only, never a Technical Office request's thread, a customer's own company only. */
export function threadListWhere(actor: RequestActor, query: Record<string, unknown>): Record<string, unknown> | ClarificationDenial {
  const where: Record<string, unknown> = {};
  if (typeof query.inquiryId === 'string' && query.inquiryId) where.inquiryId = query.inquiryId;
  if (typeof query.quotationId === 'string' && query.quotationId) where.quotationId = query.quotationId;
  if (query.status !== undefined) {
    const status = parseThreadStatus(query.status);
    if (!status) return invalidStatus();
    where.status = status;
  }
  if (isCustomerActor(actor)) {
    if (!actor.customerId) return THREAD_NOT_FOUND;
    where.customerId = actor.customerId;
  }
  where.visibility = CUSTOMER_VISIBILITY;
  where.technicalOfficeRequestId = null;
  return where;
}

export function isDenial(value: unknown): value is ClarificationDenial {
  return Boolean(value && typeof value === 'object' && 'status' in value && 'error' in value && 'code' in value);
}

export function parseThreadStatus(raw: unknown): ClarificationThreadStatus | null {
  return typeof raw === 'string' && (CLARIFICATION_THREAD_STATUSES as readonly string[]).includes(raw)
    ? (raw as ClarificationThreadStatus)
    : null;
}

export function invalidStatus(): ClarificationDenial {
  return deny(400, 'VALIDATION_FAILED', `Status must be one of: ${CLARIFICATION_THREAD_STATUSES.join(', ')}.`);
}

/** Lookups the company binding needs (Prisma in the app, plain functions in tests). */
export interface ClarificationAnchorLookups {
  findInquiry(id: string): Promise<{ id: string; customerId: string; customerMasterId: string | null } | null>;
  findInquiryLine(id: string): Promise<{ id: string; inquiryId: string } | null>;
  findQuotation(id: string): Promise<{ id: string; inquiryId: string } | null>;
  /** The ids among `ids` that are Customer Master rows. */
  existingCustomerIds(ids: string[]): Promise<string[]>;
}

export interface NewThreadBinding {
  customerId: string;
  inquiryId: string | null;
  inquiryLineId: string | null;
  quotationId: string | null;
}

const optionalId = (raw: unknown): string | null | 'invalid' => {
  if (raw === undefined || raw === null || raw === '') return null;
  return typeof raw === 'string' ? raw : 'invalid';
};

/**
 * The company and anchors of a new thread. The inquiry is taken from inquiryId, the line or the quotation (they must
 * agree); the company is the inquiry's Customer Master customer. A customer must own that inquiry and its company
 * must be the customer's own; a customer's body customerId is ignored. Staff may name a customer only when no
 * inquiry is given (it must be a Customer Master row), and a staff customerId that differs from the inquiry's
 * company is refused. There is no fallback company.
 */
export async function resolveNewThreadBinding(
  actor: RequestActor,
  body: Record<string, unknown>,
  lookups: ClarificationAnchorLookups
): Promise<NewThreadBinding | ClarificationDenial> {
  const customer = isCustomerActor(actor);
  const inquiryIdIn = optionalId(body.inquiryId);
  const lineIdIn = optionalId(body.inquiryLineId);
  const quotationIdIn = optionalId(body.quotationId);
  const bodyCustomerId = optionalId(body.customerId);
  if ([inquiryIdIn, lineIdIn, quotationIdIn, bodyCustomerId].includes('invalid')) {
    return deny(400, 'VALIDATION_FAILED', 'inquiryId, inquiryLineId, quotationId and customerId must be text.');
  }

  const inquiryIds = new Set<string>();
  if (inquiryIdIn) inquiryIds.add(inquiryIdIn as string);
  if (lineIdIn) {
    const line = await lookups.findInquiryLine(lineIdIn as string);
    if (!line) return ANCHOR_NOT_FOUND;
    inquiryIds.add(line.inquiryId);
  }
  if (quotationIdIn) {
    const quotation = await lookups.findQuotation(quotationIdIn as string);
    if (!quotation) return ANCHOR_NOT_FOUND;
    inquiryIds.add(quotation.inquiryId);
  }

  if (inquiryIds.size === 0) {
    if (customer) {
      if (!actor.customerId) return THREAD_NOT_FOUND;
      return { customerId: actor.customerId, inquiryId: null, inquiryLineId: null, quotationId: null };
    }
    if (!bodyCustomerId) {
      return deny(400, 'VALIDATION_FAILED', 'Choose the inquiry or the customer this clarification is about.');
    }
    const found = await lookups.existingCustomerIds([bodyCustomerId as string]);
    if (!found.includes(bodyCustomerId as string)) return deny(400, 'VALIDATION_FAILED', 'Customer not found.');
    return { customerId: bodyCustomerId as string, inquiryId: null, inquiryLineId: null, quotationId: null };
  }

  const inquiries = [];
  for (const id of inquiryIds) {
    const inquiry = await lookups.findInquiry(id);
    // A customer gets the same 404 for another company's inquiry as for a missing one.
    if (!inquiry || (customer && !customerOwnsInquiry(actor, inquiry))) return ANCHOR_NOT_FOUND;
    inquiries.push(inquiry);
  }
  if (inquiries.length > 1) {
    return deny(400, 'VALIDATION_FAILED', 'The inquiry, line and quotation do not belong to the same inquiry.');
  }
  const inquiry = inquiries[0];
  const candidates = [inquiry.customerMasterId, inquiry.customerId].filter((v): v is string => Boolean(v));
  const existing = await lookups.existingCustomerIds(candidates);
  const companyId = candidates.find((id) => existing.includes(id)) ?? null;
  if (!companyId) {
    return deny(400, 'VALIDATION_FAILED', 'This inquiry has no Customer Master customer, so a clarification cannot be opened on it.');
  }
  if (customer && companyId !== actor.customerId) return ANCHOR_NOT_FOUND;
  if (!customer && bodyCustomerId && bodyCustomerId !== companyId) {
    return deny(400, 'VALIDATION_FAILED', "customerId does not match the inquiry's customer.");
  }
  return {
    customerId: companyId,
    inquiryId: inquiry.id,
    inquiryLineId: (lineIdIn as string | null) ?? null,
    quotationId: (quotationIdIn as string | null) ?? null,
  };
}
