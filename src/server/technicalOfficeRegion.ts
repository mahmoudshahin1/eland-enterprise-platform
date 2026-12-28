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

export interface OfficeRegionScope {
  limited: boolean;
  /** For a path-row query: the reader's regions, a quotation without one, and what they hold or held. `{}`: every region. */
  flow: Prisma.QuotationFlowWhereInput;
  /** Tells one reader's kept answer from another's: a limited reader's figures are their own. */
  key: string;
  /** The rows (steps, finished work) whose quotation is one of the reader's. */
  keep<T extends { inquiryId: string }>(rows: T[]): Promise<T[]>;
}

/** What the Technical Office home figures of this reader count: the same rows their lists show (officeRegionWhere in the flow service). */
export async function officeRegionScope(who: { id: string; roles: { admin?: boolean } }): Promise<OfficeRegionScope> {
  const regions = who.roles.admin ? [] : await technicalOfficeRegionsOf(who.id);
  if (!regions.length) return { limited: false, flow: {}, key: 'all', keep: async (rows) => rows };
  const flow: Prisma.QuotationFlowWhereInput = { OR: [{ inquiry: { OR: [{ marketRegion: { in: regions } }, { marketRegion: null }] } }, { holderUserId: who.id }, { lastHolderUserId: who.id }] };
  return {
    limited: true,
    flow,
    key: `${[...regions].sort().join(',')}:${who.id}`,
    async keep(rows) {
      const ids = [...new Set(rows.map((r) => r.inquiryId))];
      const ours = new Set<string>();
      for (let i = 0; i < ids.length; i += 5000) {
        const found = await getPrisma()!.quotationFlow.findMany({ where: { AND: [{ inquiryId: { in: ids.slice(i, i + 5000) } }, flow] }, select: { inquiryId: true } });
        for (const f of found) ours.add(f.inquiryId);
      }
      return rows.filter((r) => ours.has(r.inquiryId));
    },
  };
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
