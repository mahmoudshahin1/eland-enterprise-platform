/**
 * Server check for the endpoints that return a cable line's cost breakdown (GET line costing, line and inquiry
 * calculate-cost, the V2 costing runs): a Sales representative is refused on a quotation Sales made, the same rule
 * as the inquiry's tab list (src/domain/lineCostingAccess.ts). Nobody else is read from the database or changed.
 */
import { issue } from '../platform/errors/domainError';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import { LINE_COSTING_REFUSED_MESSAGE, isSalesRepresentativeOnly } from '../domain/lineCostingAccess';
import { getPrisma } from './db';
import type { RequestActor } from './auth';

/** True when the actor is the kind of user the rule can refuse (no database read for anyone else). */
export function lineCostingRuleApplies(actor: RequestActor): boolean {
  if (actor.userType === 'customer') return false;
  return isSalesRepresentativeOnly({ roles: actor.roles, role: actor.role, hasCostingPricing: actor.permissions?.costingPricing === true });
}

/** Throws UNAUTHORIZED (403) when a Sales representative asks for the line costing of a Sales quotation. */
export async function assertMayViewLineCostBreakdown(actor: RequestActor, inquiryIdOrNumber: string): Promise<void> {
  if (!lineCostingRuleApplies(actor)) return;
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  const inquiry = await prisma.commercialInquiry.findFirst({
    where: { OR: [{ id: inquiryIdOrNumber }, { inquiryNumber: inquiryIdOrNumber }] },
    select: { commercialMetadata: true },
  });
  // An unknown record is the service's NOT_FOUND to report.
  if (inquiry && isSalesQuotationRecord(inquiry.commercialMetadata)) throw issue('UNAUTHORIZED', LINE_COSTING_REFUSED_MESSAGE);
}
