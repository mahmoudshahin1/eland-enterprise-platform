import { inquiryWriteLockedReason, type InquiryVersionRow } from '../domain/inquiryVersioning';
import { issue } from '../platform/errors/domainError';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { assertCanAccessInquiryOwnership } from './rbac';

/**
 * Item 8: one guard for every write on an inquiry version. Throws INVALID_STATE (HTTP 409) with the
 * locked line when the version is approved, an earlier version, or cancelled.
 */
export function assertInquiryVersionWritable(row: InquiryVersionRow): void {
  const reason = inquiryWriteLockedReason(row);
  if (!reason) return;
  const err = new Error(reason) as Error & { code: string };
  err.code = 'INVALID_STATE';
  throw err;
}

/**
 * Same guard for routes whose error mapper only understands DomainError (container study routes).
 * CONFLICT maps to HTTP 409 there and in the V2 route mapper.
 */
export function assertInquiryVersionWritableDomain(row: InquiryVersionRow): void {
  const reason = inquiryWriteLockedReason(row);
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
  if (options.domainError) assertInquiryVersionWritableDomain(versionRow);
  else assertInquiryVersionWritable(versionRow);
}
