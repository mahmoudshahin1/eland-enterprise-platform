import { decideCopyToNewVersion, inquiryVersionNo, type InquiryVersionRow } from '../domain/inquiryVersioning';
import { copyOnPathRefusedReason, flowActorRoles, isSentOnTechnicalOfficePath } from '../domain/quotationFlow';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { isQuotationSalesOwner } from './inquiryPortalLifecycleRepository';

/** One version of the quotation as the flow detail loads it. */
export type FlowFamilyRow = InquiryVersionRow & {
  id: string;
  versionNo: number;
  isCurrent: boolean;
  salesAssigneeUserId?: string | null;
  createdBy?: string | null;
};

export interface FlowVersionAccess {
  /** The newest version when the one shown is older, else null. */
  newestVersion: { id: string; versionNo: number } | null;
  /** True when the version shown is older and this user may press Copy to new version on it (the server checks again on copy). */
  canCopyToNewVersion: boolean;
  /** Why the copy would be refused right now (for example an unsent draft exists), or null. */
  copyBlockedReason: string | null;
}

/**
 * Owner decision (16 Dec): an older version opens read-only, and the Sales owner or a Sales manager copies it to a
 * new version, which becomes the newest. The same rules as POST /api/inquiries/:id/new-version, read for the screen.
 */
export async function flowVersionAccess(
  shown: FlowFamilyRow & { status?: string | null },
  family: FlowFamilyRow[],
  actor: RequestActor,
  options: { onPath: boolean }
): Promise<FlowVersionAccess> {
  const newest = family.find((row) => row.isCurrent) ?? null;
  const newestVersion = !shown.isCurrent && newest && newest.id !== shown.id ? { id: newest.id, versionNo: inquiryVersionNo(newest) } : null;
  const none = { newestVersion, canCopyToNewVersion: false, copyBlockedReason: null };
  // Only an older version gets the banner's Copy; the newest is copied from Inquiries & Quotes as before.
  // Eland (VIP) quotations keep their own copy on the inquiry page.
  if (shown.isCurrent || !options.onPath) return none;
  if (!flowActorRoles(actor).sales) return none;
  const rows = family.length ? family : [shown];
  if (rows.some((row) => isSentOnTechnicalOfficePath(row))) {
    const prisma = getPrisma();
    const owner = prisma ? await isQuotationSalesOwner(prisma, rows, actor) : false;
    if (copyOnPathRefusedReason(actor, owner)) return none;
  }
  const decision = decideCopyToNewVersion({ source: shown, family: rows, mode: 'STAFF', sentOnPath: isSentOnTechnicalOfficePath });
  if (decision.ok === false && !decision.conflict) return none;
  return { newestVersion, canCopyToNewVersion: true, copyBlockedReason: decision.ok === false ? decision.reason : null };
}
