/**
 * Who is outside a quotation's region: a person whose teams all belong to other market regions. Their mail about that quotation is left out
 * (Youssef, 27 December 2026); the bell in the app stays. A person without a regional team, and a Technical Office manager, work for every region.
 */
import type { QuotationMarketRegion } from '@prisma/client';
import { getPrisma } from './db';

export async function peopleOfOtherRegions(userIds: readonly string[], region: QuotationMarketRegion | null | undefined): Promise<Set<string>> {
  const prisma = getPrisma();
  if (!prisma || !region || userIds.length === 0) return new Set();
  const people = await prisma.userAccount.findMany({
    where: { id: { in: [...userIds] }, NOT: { roles: { some: { role: { code: 'TECHNICAL_OFFICE_MANAGER' } } } } },
    select: { id: true, orgTeamMemberships: { where: { isActive: true, team: { isActive: true, marketRegion: { not: null } } }, select: { team: { select: { marketRegion: true } } } } },
  });
  const outside = people.filter((p) => p.orgTeamMemberships.length > 0 && !p.orgTeamMemberships.some((m) => m.team.marketRegion === region)).map((p) => p.id);
  // A region nobody covers must not go unheard.
  return outside.length === userIds.length ? new Set() : new Set(outside);
}
