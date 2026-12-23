/**
 * R13-5: every sales region keeps an active Sales Manager (owner answer, 21 Dec).
 *
 * An Urgent request is decided by the region's Sales Manager, and the Administrator decides only where the region has
 * none. So Administration warns about a region without a manager, and the last active Sales Manager of a region cannot be
 * deactivated, locked, stripped of the Sales Manager role or removed from the region's team until another one is in
 * place (the server refuses, with the region named; there is no override).
 *
 * "Active Sales Manager of a region" is the definition the approval already uses (salesManagersInRegion).
 */

import type { QuotationMarketRegion } from '@prisma/client';
import { getPrisma } from './db';
import { REGION_LABEL } from '../domain/quotationFlow';
import { salesManagersInRegion } from './salesPricingApproval';

export const MARKET_REGION_CODES = Object.keys(REGION_LABEL) as QuotationMarketRegion[];

export interface RegionCoverageGap {
  region: QuotationMarketRegion;
  label: string;
}

export interface RegionCoverage {
  gaps: RegionCoverageGap[];
  /** One sentence for banners; null when every region has a Sales Manager. */
  warning: string | null;
}

export function coverageWarning(gaps: RegionCoverageGap[]): string | null {
  if (gaps.length === 0) return null;
  return `No active Sales Manager for ${gaps.map((g) => g.label).join(', ')}. Urgent requests of ${gaps.length === 1 ? 'this region' : 'these regions'} wait for an administrator until one is added to the region's Sales team.`;
}

/** The regions that have no active Sales Manager now. */
export async function regionCoverage(): Promise<RegionCoverage> {
  const gaps: RegionCoverageGap[] = [];
  for (const region of MARKET_REGION_CODES) {
    if ((await salesManagersInRegion(region)).length === 0) gaps.push({ region, label: REGION_LABEL[region] });
  }
  return { gaps, warning: coverageWarning(gaps) };
}

export type RegionManagerChange = { kind: 'DEACTIVATE' | 'LOCK' | 'REMOVE_MANAGER_ROLE' } | { kind: 'LEAVE_TEAM'; teamId: string };

/**
 * The reason a change would leave a region without a Sales Manager, or null when it is fine. Only a user who is an
 * active Sales Manager of the region now can leave it uncovered; anyone else passes.
 */
export async function lastRegionManagerRefusal(userId: string, change: RegionManagerChange): Promise<string | null> {
  const prisma = getPrisma();
  if (!prisma) return null;
  const memberships = await prisma.orgTeamMember.findMany({
    where: { userId, isActive: true, team: { isActive: true, marketRegion: { not: null }, department: { code: 'SALES' } } },
    select: { teamId: true, team: { select: { marketRegion: true } } },
  });
  let regions = [...new Set(memberships.map((m) => m.team.marketRegion).filter((r): r is QuotationMarketRegion => Boolean(r)))];
  if (change.kind === 'LEAVE_TEAM') {
    const leaving = memberships.find((m) => m.teamId === change.teamId)?.team.marketRegion ?? null;
    if (!leaving) return null;
    // Still in another active Sales team of the same region: the region keeps this manager.
    if (memberships.some((m) => m.teamId !== change.teamId && m.team.marketRegion === leaving)) return null;
    regions = [leaving];
  }
  for (const region of regions) {
    const managers = await salesManagersInRegion(region);
    if (!managers.some((m) => m.id === userId)) continue; // not a manager of it today, so nothing is lost
    if (managers.every((m) => m.id === userId)) {
      return `This is the last active Sales Manager for ${REGION_LABEL[region]}. Add another Sales Manager to the ${REGION_LABEL[region]} Sales team first.`;
    }
  }
  return null;
}
