/**
 * The regions a Sales manager sees (D8, one rule for the Sales dashboard and the Sales list, so a card's number and the list it opens agree).
 * A Sales manager with regions assigned sees quotations of those regions only; the Head of Sales (the explicit flag) and the administrator see
 * all; a Sales manager with no region assigned sees none. A Sales representative is not region-scoped here (the list's own Mine / All scope applies).
 */
import type { Prisma, PrismaClient, QuotationMarketRegion } from '@prisma/client';
import type { RequestActor } from './auth';
import { isUserHeadOfSales, salesTeamRegions } from './quotationSalesOwnerRepository';

const rolesOf = (actor: RequestActor) => [...(actor.roles || []), actor.role || ''].map((r) => String(r).toUpperCase());

/** A Sales manager (or the administrator): the team view. */
export function isSalesTeamViewer(actor: RequestActor): boolean {
  const roles = rolesOf(actor);
  return roles.includes('SALES_MANAGER') || roles.includes('SYSTEM_ADMINISTRATOR');
}

export interface SalesRegionScope {
  team: boolean;
  isAdmin: boolean;
  isHeadOfSales: boolean;
  managedRegions: QuotationMarketRegion[];
  /** Applied to the quotations the viewer may list; `{}` when the viewer is not region-scoped. */
  regionFilter: Prisma.CommercialInquiryWhereInput;
  /** A Sales manager with no region and no Head of Sales flag: nothing to show. */
  noRegionAssigned: boolean;
}

export async function salesRegionScopeOf(prisma: PrismaClient, actor: RequestActor, userId: string): Promise<SalesRegionScope> {
  const team = isSalesTeamViewer(actor);
  const isAdmin = rolesOf(actor).includes('SYSTEM_ADMINISTRATOR');
  // The team's market region is the QuotationMarketRegion column; salesTeamRegions reads it as plain strings.
  const managedRegions = (team && !isAdmin ? await salesTeamRegions(prisma, userId) : []) as QuotationMarketRegion[];
  // D8: Head of Sales is the administrator or the explicit UserAccount.isHeadOfSales flag only (no region-count heuristic, no name comparison).
  const isHeadOfSales = isAdmin || (team && (await isUserHeadOfSales(prisma, userId)));
  const scoped = team && !isHeadOfSales;
  return {
    team,
    isAdmin,
    isHeadOfSales,
    managedRegions,
    regionFilter: scoped ? { marketRegion: { in: managedRegions } } : {},
    noRegionAssigned: scoped && managedRegions.length === 0,
  };
}
