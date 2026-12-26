/**
 * Server check for the endpoints that return a cable line's cost breakdown (GET line costing, line and inquiry
 * calculate-cost, the V2 costing runs): a Sales representative is refused on a quotation Sales made, the same rule
 * as the inquiry's tab list (src/domain/lineCostingAccess.ts), and a department that reads no costs is refused everywhere.
 */
import { issue } from '../platform/errors/domainError';
import { isSalesQuotationRecord } from '../domain/salesQuotationNumber';
import { COSTING_RUN_REFUSED_MESSAGE, LINE_COSTING_REFUSED_MESSAGE, isSalesRepresentativeOnly } from '../domain/lineCostingAccess';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { assertMayReadCosts } from './bomAccess';

/** True when the actor is the kind of user the rule can refuse (no database read for anyone else). */
export function lineCostingRuleApplies(actor: RequestActor): boolean {
  if (actor.userType === 'customer') return false;
  return isSalesRepresentativeOnly({ roles: actor.roles, role: actor.role, hasCostingPricing: actor.permissions?.costingPricing === true });
}

/** Throws UNAUTHORIZED (403) for a department that reads no costs (bomAccess.ts), and when a Sales representative asks for the line costing of a Sales quotation. */
export async function assertMayViewLineCostBreakdown(actor: RequestActor, inquiryIdOrNumber: string): Promise<void> {
  assertMayReadCosts(actor);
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

/**
 * The inquiry lines (of these ids) whose record a Sales representative may read the cost breakdown of: lines of a
 * record Sales did not make. A line that is not found is left out.
 */
async function linesOpenToRepresentative(lineIds: string[]): Promise<Set<string>> {
  if (lineIds.length === 0) return new Set();
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  const lines = await prisma.commercialInquiryLine.findMany({
    where: { id: { in: lineIds } },
    select: { id: true, inquiry: { select: { commercialMetadata: true } } },
  });
  return new Set(lines.filter((l) => !isSalesQuotationRecord(l.inquiry.commercialMetadata)).map((l) => l.id));
}

/**
 * Costing runs (GET /api/costing, GET /api/costing/:id) hold their raw materials, consumptions and prices. A Sales
 * representative reads a run only when it was made for a line of a record Sales did not make: a run of a Sales
 * quotation is refused (the line costing rule) and so is a run not tied to an inquiry (the Costing pages' work).
 */
export async function assertMayViewCostingRun(actor: RequestActor, run: { inquiryLineId: string | null }): Promise<void> {
  if (!lineCostingRuleApplies(actor)) return;
  if (!run.inquiryLineId) throw issue('UNAUTHORIZED', COSTING_RUN_REFUSED_MESSAGE);
  const open = await linesOpenToRepresentative([run.inquiryLineId]);
  if (!open.has(run.inquiryLineId)) throw issue('UNAUTHORIZED', LINE_COSTING_REFUSED_MESSAGE);
}

/** The runs of a list the actor may read (the same rule, one database read for a Sales representative, none for others). */
export async function costingRunsVisibleTo<T extends { inquiryLineId: string | null }>(actor: RequestActor, runs: T[]): Promise<T[]> {
  if (!lineCostingRuleApplies(actor)) return runs;
  const open = await linesOpenToRepresentative([...new Set(runs.map((r) => r.inquiryLineId).filter((id): id is string => Boolean(id)))]);
  return runs.filter((r) => r.inquiryLineId !== null && open.has(r.inquiryLineId));
}
