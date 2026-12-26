/** The team of a Technical Office Section Head, read from the database with every use of the right (src/domain/technicalOfficeSectionHead.ts). */
import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { flowActorRoles, isMarketRegion } from '../domain/quotationFlow';
import type { SectionHeadTeam } from '../domain/technicalOfficeSectionHead';

const OF_TECHNICAL_OFFICE = { isActive: true, department: { code: 'TECHNICAL_OFFICE' } } satisfies Prisma.OrgTeamWhereInput;

/** Undefined: not a Section Head (a manager or an administrator has the whole office and needs no team). Null: a Section Head without a team. */
export async function sectionHeadTeamOf(actor: RequestActor): Promise<SectionHeadTeam | null | undefined> {
  const roles = flowActorRoles(actor);
  if (!actor.id || actor.technicalOfficeSectionHead !== true || !roles.technicalOffice || roles.technicalOfficeManager) return undefined;
  const teams = await getPrisma()!.orgTeam.findMany({
    where: { ...OF_TECHNICAL_OFFICE, members: { some: { userId: actor.id, isActive: true } } },
    select: { id: true, marketRegion: true, members: { where: { isActive: true, user: { isActive: true } }, select: { userId: true } } },
  });
  if (teams.length === 0) return null;
  return {
    teamIds: teams.map((t) => t.id).sort(),
    memberUserIds: [...new Set([actor.id, ...teams.flatMap((t) => t.members.map((m) => m.userId))])],
    regions: [...new Set(teams.map((t) => t.marketRegion).filter(isMarketRegion))],
  };
}

/** The accounts marked Section Head whose own team this person is in. */
export const sectionHeadsOfWhere = (userId: string | null | undefined): Prisma.UserAccountWhereInput => ({
  isTechnicalOfficeSectionHead: true,
  orgTeamMemberships: { some: { isActive: true, team: { ...OF_TECHNICAL_OFFICE, members: { some: { userId: userId ?? '', isActive: true } } } } },
});
