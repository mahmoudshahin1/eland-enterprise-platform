import type { Prisma } from '@prisma/client';
import { DomainError, issue } from '../platform/errors/domainError';

/**
 * A6 (Ehab, 19 Dec): the customer company's status is the controlling rule for its customer users.
 *
 * - A CustomerUser link counts only when the link is ACTIVE and its company is ACTIVE. Users of an INACTIVE company
 *   resolve to no company: sign-in is refused with a clear message, existing sessions get 403 on every customer
 *   endpoint (the P4 gate), and customer notifications are not sent to them.
 * - Nothing is deleted or switched off on the user: accounts, links and portal permissions stay as they are, so
 *   reactivating the company restores the same users with the same permissions.
 * - No new inquiry, RFQ, quotation or offer is created for an INACTIVE company ("Activate customer before quoting").
 * - The company's cable visibility policies (catalogue, drums, accessories, shipping) apply whatever its status.
 */

/** Prisma filter for a CustomerUser link that counts: the link and its company are both ACTIVE. */
export const ACTIVE_COMPANY_LINK = {
  status: 'ACTIVE',
  customer: { status: 'ACTIVE' },
} as const satisfies Prisma.CustomerUserWhereInput;

/** Prisma filter for an ACTIVE link whose company is INACTIVE (the company was deactivated). */
export const INACTIVE_COMPANY_LINK = {
  status: 'ACTIVE',
  customer: { status: 'INACTIVE' },
} as const satisfies Prisma.CustomerUserWhereInput;

/**
 * Prisma filter for a customer user whose company is INACTIVE: an ACTIVE link to an INACTIVE company and no ACTIVE
 * link to an ACTIVE company. Used with NOT to keep such users out of notification recipients.
 */
export const CUSTOMER_OF_INACTIVE_COMPANY = {
  userType: 'customer',
  customerUsers: { some: INACTIVE_COMPANY_LINK, none: ACTIVE_COMPANY_LINK },
} as const satisfies Prisma.UserAccountWhereInput;

/** Where-filter for the company policy lookups: by id only, whatever the company's status (A6 item 2). */
export function companyPolicyWhere(customerIds: readonly string[]): Prisma.CustomerWhereInput {
  return { id: { in: [...customerIds] } };
}

export interface CompanyLinkState {
  status: string;
  customer?: { status: string } | null;
}

/** True when the link counts for access: the link is ACTIVE and its company is ACTIVE. */
export function linkCountsForAccess(link: CompanyLinkState): boolean {
  return link.status === 'ACTIVE' && link.customer?.status === 'ACTIVE';
}

/**
 * True when a customer user's access is closed because its company is INACTIVE: it has an ACTIVE link to an INACTIVE
 * company and no ACTIVE link to an ACTIVE company. A user with no ACTIVE link at all is not in this case (it keeps the
 * "no active customer assignment" outcome). Staff are never in this case.
 */
export function customerCompanyIsInactive(user: { userType?: string | null; links: readonly CompanyLinkState[] }): boolean {
  if (user.userType !== 'customer') return false;
  if (user.links.some(linkCountsForAccess)) return false;
  return user.links.some((link) => link.status === 'ACTIVE' && link.customer?.status === 'INACTIVE');
}

export const COMPANY_INACTIVE_CODE = 'COMPANY_INACTIVE';
export const COMPANY_INACTIVE_SIGN_IN_MESSAGE = 'Your company account is inactive. Contact your account manager.';

/** The sign-in / refresh refusal for a customer user of an INACTIVE company (HTTP 403). */
export function companyInactiveSignInError(): Error & { code: string; http: number } {
  return Object.assign(new Error(COMPANY_INACTIVE_SIGN_IN_MESSAGE), { code: COMPANY_INACTIVE_CODE, http: 403 });
}

export const CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE = 'Activate customer before quoting';
export const CUSTOMER_INACTIVE_REASON = 'CUSTOMER_INACTIVE';

/** The refusal for a new inquiry / RFQ / quotation / offer for an INACTIVE company: CONFLICT (HTTP 409). */
export function customerInactiveForQuotingError(customerMasterId: string): DomainError {
  return issue('CONFLICT', CUSTOMER_INACTIVE_FOR_QUOTING_MESSAGE, { reason: CUSTOMER_INACTIVE_REASON, customerMasterId });
}

export function isCustomerInactiveForQuotingError(err: unknown): err is DomainError {
  return err instanceof DomainError && err.code === 'CONFLICT' && err.details?.reason === CUSTOMER_INACTIVE_REASON;
}

/** Pure rule: throws when the company is known and INACTIVE. An unknown or missing company is left to other checks. */
export function assertCompanyStatusAllowsQuoting(customerMasterId: string | null | undefined, status: string | null | undefined): void {
  if (customerMasterId && status === 'INACTIVE') throw customerInactiveForQuotingError(customerMasterId);
}

/** The PrismaClient or a transaction client (only `customer` is read). */
export type CustomerStatusReader = Pick<Prisma.TransactionClient, 'customer'>;

/**
 * Server-side quotation refusal (A6 item 3): reads the company and refuses an INACTIVE one with 409
 * "Activate customer before quoting". Used by every path that creates an inquiry, RFQ, quotation or offer.
 */
export async function assertCustomerActiveForQuoting(db: CustomerStatusReader, customerMasterId: string | null | undefined): Promise<void> {
  if (!customerMasterId) return;
  const company = await db.customer.findUnique({ where: { id: customerMasterId }, select: { status: true } });
  assertCompanyStatusAllowsQuoting(customerMasterId, company?.status);
}

type JsonResponder = { status: (code: number) => { json: (body: unknown) => unknown } };

/** Routes: answers 409 with the refusal and returns true when `err` is the INACTIVE-company quoting refusal. */
export function respondIfCustomerInactiveForQuoting(err: unknown, res: JsonResponder): boolean {
  if (!isCustomerInactiveForQuotingError(err)) return false;
  res.status(409).json({ error: err.message, code: err.code, details: err.details });
  return true;
}
