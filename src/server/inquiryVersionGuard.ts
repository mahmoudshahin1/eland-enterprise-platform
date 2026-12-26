import { inquiryWriteLockedReason, type InquiryVersionRow } from '../domain/inquiryVersioning';
import { getInquiryProcessCode } from '../domain/inquiryProcessCommands';
import { flowPricingBlockedReason, flowWriteLockedReason, readFlowLockMeta } from '../domain/quotationFlow';
import { isCustomerRequestOnPath } from '../domain/customerRequest';
import { salesLineChangeRefusal } from '../domain/salesLineAccess';
import { isV2InquiryMetadata } from '../domain/v2InquiryWorkflow';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { assertCanAccessInquiryOwnership } from './rbac';

/**
 * Item 8: one guard for every write on an inquiry version. Throws INVALID_STATE (HTTP 409) with the
 * locked line when the version is approved, an earlier version, or cancelled.
 */
/**
 * Owner decision (16 Dec): a VIP version the customer approved and sent to Sales is fixed for the customer.
 * Any change is made in a new version (Edit). Staff and Sales keep their own work on it (TDS, pricing, issue).
 * An ordinary customer's request on the Technical Office path is fixed the same way once it is with Sales; a file may still be added.
 */
export function customerSentVersionLockedReason(row: InquiryVersionRow, actor?: RequestActor | null): string | null {
  if (!actor || actor.userType !== 'customer') return null;
  const meta =
    row.commercialMetadata && typeof row.commercialMetadata === 'object'
      ? (row.commercialMetadata as Record<string, unknown>)
      : {};
  if (meta.submittedToSales !== true) return null;
  if (isCustomerRequestOnPath(row)) return 'This request is already with Sales. Make a new version for any change; you can still add a file to this one.';
  if (getInquiryProcessCode({ commercialMetadata: row.commercialMetadata }) !== 'VIP_FAST_TRACK') return null;
  return `V${row.versionNo || 1} was approved and sent to Sales. Press Edit to make a new version for any change.`;
}

/**
 * Technical Office path: while a version is away from Sales only the department working on it may change it,
 * and once it was sent, Sales makes any change in a new version. The lock is written for one version id, so a
 * copy to a new version is free again.
 */
export function quotationFlowLockedReason(row: InquiryVersionRow, actor?: RequestActor | null): string | null {
  return flowWriteLockedReason(readFlowLockMeta(row.commercialMetadata, row.id), actor ?? null);
}

/** Plain reason a quotation cannot be made from this version yet (Technical Office path), or null. */
export function quotationFlowPricingBlockedReason(row: InquiryVersionRow): string | null {
  const lock = readFlowLockMeta(row.commercialMetadata, row.id);
  // An earlier version on the path, even one the Technical Office released, was replaced by a newer
  // version with other cables: the offer is made from the current version once it is released.
  if (lock && row.isCurrent === false) {
    return `V${row.versionNo || 1} is an earlier version on the Technical Office path and cannot be priced. Price the current version once it is released.`;
  }
  // A V2 configuration quotation is priced from the costing Costing done locks: it also waits for Costing done.
  return flowPricingBlockedReason(lock, { requireCostingDone: isV2InquiryMetadata(row.commercialMetadata) });
}

/**
 * Refuses (INVALID_STATE) to submit, price, approve or issue a version still waiting for the Technical Office (and,
 * for a V2 configuration quotation, for Costing done).
 */
export function assertVersionPriceable(row: InquiryVersionRow | null | undefined): void {
  if (!row) return;
  const reason = quotationFlowPricingBlockedReason(row);
  if (!reason) return;
  const err = new Error(reason) as Error & { code: string };
  err.code = 'INVALID_STATE';
  throw err;
}

export function assertInquiryVersionWritable(row: InquiryVersionRow, actor?: RequestActor | null, options: { addingFile?: boolean } = {}): void {
  const sent = options.addingFile && isCustomerRequestOnPath(row) ? null : customerSentVersionLockedReason(row, actor);
  const reason = inquiryWriteLockedReason(row) ?? sent ?? quotationFlowLockedReason(row, actor);
  if (!reason) return;
  const err = new Error(reason) as Error & { code: string };
  err.code = 'INVALID_STATE';
  throw err;
}

/**
 * The one guard of every write on a cable line (add, change, copy, move, remove, quantity, cutting, drums): refuses a Sales
 * user on an ordinary quotation (src/domain/salesLineAccess.ts), at any stage, drafts included. 403 on every route.
 */
export function assertMayChangeLines(row: { commercialMetadata?: unknown }, actor?: RequestActor | null): void {
  const refused = salesLineChangeRefusal(actor, row);
  if (refused) throw issue('UNAUTHORIZED', refused, { reason: 'SALES_CHANGES_NO_LINES' });
}

/**
 * An ordinary customer's request reads "sent to Sales" for the customer, which closes it for changes. While it is with the Technical
 * Office its cables and drums are the engineer's work, as on a quotation Sales made (the path's lock has already said who may write).
 */
export function technicalOfficeWorksOnRequest(row: InquiryVersionRow, actor?: RequestActor | null): boolean {
  if (!actor || actor.userType === 'customer' || !isCustomerRequestOnPath(row)) return false;
  return String(row.status || '').toUpperCase() === 'DRAFT' && readFlowLockMeta(row.commercialMetadata, row.id)?.stage === 'TECHNICAL_OFFICE';
}

/**
 * Same guard for routes whose error mapper only understands DomainError (container study routes).
 * CONFLICT maps to HTTP 409 there and in the V2 route mapper.
 */
export function assertInquiryVersionWritableDomain(row: InquiryVersionRow, actor?: RequestActor | null): void {
  const reason = inquiryWriteLockedReason(row) ?? customerSentVersionLockedReason(row, actor) ?? quotationFlowLockedReason(row, actor);
  if (!reason) return;
  throw issue('CONFLICT', reason, { versionLocked: true });
}

/**
 * Loads the inquiry by id or number, checks the actor may see it, then applies the version guard.
 * Use it before work that loads heavier context (drum plans, costing, container study), so a locked
 * version is refused with 409 before anything else is read or written. A missing inquiry is left to
 * the caller, which reports its own NOT_FOUND.
 */
export async function assertInquiryIdWritable(
  inquiryId: string,
  actor: RequestActor,
  options: { domainError?: boolean } = {}
): Promise<void> {
  const prisma = getPrisma();
  if (!prisma) return;
  const row = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryId }, { inquiryNumber: inquiryId }] },
    select: {
      id: true,
      versionNo: true,
      isCurrent: true,
      status: true,
      commercialMetadata: true,
      customerId: true,
      customerMasterId: true,
    },
  });
  if (!row) return;
  assertCanAccessInquiryOwnership(actor, row.customerId, row.customerMasterId);
  const versionRow: InquiryVersionRow = {
    id: row.id,
    versionNo: row.versionNo,
    isCurrent: row.isCurrent,
    status: row.status,
    commercialMetadata: row.commercialMetadata as Record<string, unknown> | null,
  };
  if (options.domainError) assertInquiryVersionWritableDomain(versionRow, actor);
  else assertInquiryVersionWritable(versionRow, actor);
}
