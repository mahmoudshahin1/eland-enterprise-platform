import { DomainError, issue } from '../platform/errors/domainError';

/**
 * Second guard for customer data (P4). The route gate (`assertCustomerBusinessScope`) already answers 403 when a
 * customer user has no or several active company links. This module repeats that rule where the customer filter is
 * built, so a path that skipped the gate still fails closed: a customer actor gets exactly one company or a
 * FORBIDDEN error (HTTP 403), never an empty scope that a where-builder would read as "no filter".
 * Staff (any userType other than 'customer') pass through unchanged. Pure: no database access.
 */

export type CustomerScopeDenialReason = 'none' | 'ambiguous';

export interface CustomerScopeActor {
  userType?: string;
  customerScopeStatus?: string;
}

export interface CustomerScopeKeys {
  matchKeys: string[];
  masterIds: string[];
}

export const CUSTOMER_SCOPE_NONE_MESSAGE =
  'Customer user has no active customer assignment. Access to customer records is denied until an administrator assigns exactly one customer.';
export const CUSTOMER_SCOPE_AMBIGUOUS_MESSAGE =
  'Customer user is linked to more than one customer company. Access to customer records is denied until an administrator leaves exactly one active assignment.';

function uniqueNonEmpty(values: ReadonlyArray<string | null | undefined> | undefined): string[] {
  return [...new Set((values || []).filter((v): v is string => Boolean(v && String(v).trim())))];
}

export function isCustomerActor(actor: CustomerScopeActor | null | undefined): boolean {
  return actor?.userType === 'customer';
}

/** The reason the signed-in status says the company is not established, or null (staff, resolved, or no status). */
export function customerScopeStatusDenial(actor: CustomerScopeActor): CustomerScopeDenialReason | null {
  if (!isCustomerActor(actor)) return null;
  if (actor.customerScopeStatus === 'none') return 'none';
  if (actor.customerScopeStatus === 'ambiguous') return 'ambiguous';
  return null;
}

/** The reason from the number of ACTIVE company links of a persisted customer account, or null for exactly one. */
export function activeLinkCountDenial(activeLinkCount: number): CustomerScopeDenialReason | null {
  if (activeLinkCount === 1) return null;
  return activeLinkCount > 1 ? 'ambiguous' : 'none';
}

/** The reason a resolved scope does not name exactly one company for a customer actor, or null. */
export function resolvedScopeDenial(actor: CustomerScopeActor, scope: CustomerScopeKeys): CustomerScopeDenialReason | null {
  if (!isCustomerActor(actor)) return null;
  const masterIds = uniqueNonEmpty(scope.masterIds);
  if (masterIds.length > 1) return 'ambiguous';
  if (masterIds.length === 0 && uniqueNonEmpty(scope.matchKeys).length === 0) return 'none';
  return null;
}

export function customerScopeForbidden(reason: CustomerScopeDenialReason): DomainError {
  return issue('FORBIDDEN', reason === 'ambiguous' ? CUSTOMER_SCOPE_AMBIGUOUS_MESSAGE : CUSTOMER_SCOPE_NONE_MESSAGE, {
    customerScopeStatus: reason,
  });
}

/** True only for the error raised by this guard, so routes can answer 403 without remapping any other FORBIDDEN. */
export function isCustomerScopeForbidden(err: unknown): boolean {
  if (!(err instanceof DomainError) || err.code !== 'FORBIDDEN') return false;
  const status = err.details?.customerScopeStatus;
  return status === 'none' || status === 'ambiguous';
}

/** Throws FORBIDDEN unless the signed-in status allows a customer actor at all. Staff pass. */
export function assertCustomerScopeStatus(actor: CustomerScopeActor): void {
  const reason = customerScopeStatusDenial(actor);
  if (reason) throw customerScopeForbidden(reason);
}

/**
 * Returns the scope when a customer actor has exactly one established company (or the actor is staff).
 * Throws FORBIDDEN for a customer actor whose status is none/ambiguous, whose scope is empty, or whose scope names
 * two or more companies.
 */
export function requireSingleCustomerScope<T extends CustomerScopeKeys>(actor: CustomerScopeActor, scope: T): T {
  const reason = customerScopeStatusDenial(actor) ?? resolvedScopeDenial(actor, scope);
  if (reason) throw customerScopeForbidden(reason);
  return scope;
}

export interface CustomerOwnershipFilter {
  customerIds?: string[];
  customerMasterIds?: string[];
}

/**
 * Where-builder guard. Returns null when no customer filter was asked for (staff lists). When one was asked for
 * (either array present, or the caller says the actor is a customer) it returns the keys, and denies with FORBIDDEN
 * when there is none: an empty customer filter is never dropped into an unfiltered query.
 */
export function customerOwnershipKeys(
  filter: CustomerOwnershipFilter | null | undefined,
  options: { customerActor?: boolean } = {}
): { customerIds: string[]; customerMasterIds: string[] } | null {
  const requested =
    Boolean(options.customerActor) || filter?.customerIds !== undefined || filter?.customerMasterIds !== undefined;
  if (!requested) return null;
  const customerIds = uniqueNonEmpty(filter?.customerIds);
  const customerMasterIds = uniqueNonEmpty(filter?.customerMasterIds);
  if (customerIds.length === 0 && customerMasterIds.length === 0) throw customerScopeForbidden('none');
  return { customerIds, customerMasterIds };
}
