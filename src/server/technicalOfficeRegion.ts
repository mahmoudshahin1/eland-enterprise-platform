/**
 * The market regions a Technical Office person works for, wherever the server is asked (the owner, 27 December 2026: the Technical Office is
 * split into Local, Export Africa and Export Europe). Someone whose Technical Office teams serve regions opens and changes the quotations of
 * those regions only. Someone without such a team works for every region, so a database already in use keeps its access. What is already in
 * their hands, a quotation without a region and the VIP requests stay open to them.
 */
import type { Prisma, QuotationMarketRegion } from '@prisma/client';
import type { RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { getPrisma } from './db';
import { VIP_INQUIRY_WHERE } from './fastTrackInquiryWhere';

/** A Technical Office user with no wider role: the only one this limits. */
export function isLimitedToTechnicalOffice(actor: RequestActor): boolean {
  if (actor.userType !== 'internal' || !actor.id) return false;
  const roles = flowActorRoles(actor);
  const finance = [...(actor.roles || []), actor.role || ''].some((r) => String(r).toUpperCase().startsWith('FINANCE_'));
  return roles.technicalOffice && !roles.admin && !roles.sales && !roles.costing && !roles.procurement && !roles.planning && !finance;
}

/** The regions of the person's Technical Office teams; empty when none of their teams serves a region. */
export async function technicalOfficeRegionsOf(userId: string): Promise<QuotationMarketRegion[]> {
  const rows = await getPrisma()!.orgTeamMember.findMany({
    where: { userId, isActive: true, team: { isActive: true, marketRegion: { not: null }, department: { code: 'TECHNICAL_OFFICE' } } },
    select: { team: { select: { marketRegion: true } } },
  });
  return [...new Set(rows.map((r) => r.team.marketRegion!))];
}

/** The quotations this Technical Office user may open. Null: every quotation. */
export async function technicalOfficeRecordWhere(actor: RequestActor): Promise<Prisma.CommercialInquiryWhereInput | null> {
  if (!isLimitedToTechnicalOffice(actor)) return null;
  const regions = await technicalOfficeRegionsOf(actor.id!);
  if (!regions.length) return null;
  return {
    OR: [
      { marketRegion: { in: regions } },
      { marketRegion: null },
      // Given to them from outside their region (by the administrator, or a manager of the whole office): theirs to open, after the round too.
      { quotationFlow: { is: { OR: [{ holderUserId: actor.id }, { lastHolderUserId: actor.id }] } } },
      { technicalOfficeRequests: { some: { assignedToUserId: actor.id } } },
      VIP_INQUIRY_WHERE,
    ],
  };
}
