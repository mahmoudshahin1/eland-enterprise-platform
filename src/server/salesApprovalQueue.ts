/**
 * R13-4 review: "Waiting for my approval" on the Sales manager's pilot dashboard (and the list its chip opens).
 *
 * A quotation waits for this manager's approval when its current version is still a draft (not issued), carries a
 * pricing alarm that needs approval (R13-0, src/domain/pricingAlarms.ts), no stored approval covers the live alarm set
 * (alarmApprovalMatches) and this reader may approve its pricing by the same rule the Approve pricing button uses
 * (salesPricingApprovalFor: not the owner, not who priced it, a Sales manager of the quotation's region or an
 * administrator). The count and the list come from this one function, so the number a chip shows is the number of rows
 * its list opens. R13-5 adds the pending Urgent requests this reader decides (same ids, same list).
 */

import type { RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { PRICING_ALARM_APPROVAL_REQUIRED_CODES, alarmApprovalMatches, approvalRequiredLineSnapshot, asAlarmCodeArray, hasHardBlockAlarm } from '../domain/pricingAlarms';
import { LIVE_INQUIRY, prismaOrThrow } from './quotationFlowService';
import { salesScopeWhere } from './quotationChatAccess';
import { salesPricingApprovalFor } from './salesPricingApproval';
import { listUrgentRequests } from './urgentRequestService';

/** The most draft quotations with an approval-required alarm looked at in one read (newest activity first). */
const CANDIDATE_LIMIT = 300;

/** The current inquiry versions whose pricing waits for this reader's approval. Empty for anyone who is not a Sales manager or an administrator. */
export async function approvalWaitingInquiryIds(actor: RequestActor): Promise<string[]> {
  const roles = flowActorRoles(actor);
  const manager = [...(actor.roles || []), actor.role || ''].map((r) => String(r).trim().toUpperCase()).includes('SALES_MANAGER');
  if (!actor.id || !roles.sales || !(manager || roles.admin)) return [];
  const prisma = prismaOrThrow();
  const scope = await salesScopeWhere(actor, roles);
  const candidates = await prisma.commercialQuotation.findMany({
    where: {
      isCurrent: true,
      issuedAt: null,
      status: { in: ['DRAFT', 'OPEN'] },
      inquiry: { AND: [LIVE_INQUIRY, ...(scope ? [scope] : [])] },
      lines: { some: { OR: PRICING_ALARM_APPROVAL_REQUIRED_CODES.map((code) => ({ alarmCodes: { array_contains: [code] } })) } },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: CANDIDATE_LIMIT,
    select: {
      id: true,
      inquiryId: true,
      quotationNumber: true,
      versionNo: true,
      sellingPrice: true,
      commercialPricingStatus: true,
      commercialOfferSnapshot: true,
      pricingAlarmApprovedCodes: true,
      lines: { select: { id: true, alarmCodes: true }, orderBy: { lineNumber: 'asc' } },
    },
  });
  const waiting: string[] = [];
  for (const q of candidates) {
    // A cable with no cost blocks the approval itself, so there is nothing for the manager to decide yet.
    if (q.lines.some((l) => hasHardBlockAlarm(asAlarmCodeArray(l.alarmCodes)))) continue;
    const snapshot = approvalRequiredLineSnapshot(q.lines);
    if (!snapshot.length || alarmApprovalMatches(q.pricingAlarmApprovedCodes, snapshot)) continue;
    const view = await salesPricingApprovalFor(q.inquiryId, q, actor);
    if (view.applies && view.canApprove) waiting.push(q.inquiryId);
  }
  // R13-5: an Urgent request waiting for this manager (or, with no Sales Manager for its region, for an administrator)
  // is a thing waiting for their approval too. Added here and nowhere else, so the chip, the list and the dashboard
  // count stay one number.
  for (const request of (await listUrgentRequests(actor)).requests) waiting.push(request.inquiryId);
  return [...new Set(waiting)];
}
