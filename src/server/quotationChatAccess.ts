/**
 * R13-4: who reads and writes the internal quotation chat of one quotation.
 * Technical Office, Costing, Procurement, Planning and administrators read every quotation chat (they work the
 * quotations of every region). Sales is scoped: the owning rep, a Sales manager of the quotation's region, the
 * Head of Sales and administrators. Customers never.
 */

import { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { getPrisma } from './db';
import { flowActorRoles, type FlowActorRoles } from '../domain/quotationFlow';
import { QuotationFlowError, salesOwnerWhere } from './quotationFlowService';
import { isUserHeadOfSales, salesTeamRegions } from './quotationSalesOwnerRepository';

function hasRole(actor: RequestActor, code: string): boolean {
  return [...(actor.roles || []), actor.role || ''].map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')).includes(code);
}

export function requireChatReader(actor: RequestActor): FlowActorRoles {
  if (!actor.id) throw new QuotationFlowError('Sign in is required.', 'UNAUTHORIZED');
  if (actor.userType === 'customer') throw new QuotationFlowError('Customers cannot open the quotation chat.', 'FORBIDDEN');
  const roles = flowActorRoles(actor);
  if (!(roles.technicalOffice || roles.procurement || roles.costing || roles.planning || roles.sales)) {
    throw new QuotationFlowError('Your role does not take part in the quotation path.', 'FORBIDDEN');
  }
  return roles;
}

/** Refuses a Sales user whose quotation or region this is not. Other departments pass. */
export async function assertChatScope(actor: RequestActor, roles: FlowActorRoles, inquiry: { id: string; marketRegion: string | null }): Promise<void> {
  if (roles.admin || roles.technicalOffice || roles.costing || roles.procurement || roles.planning) return;
  await assertSalesScope(actor, roles, inquiry);
}

/**
 * The Sales owner of the quotation, a Sales manager of its region, the Head of Sales, or an administrator.
 * Anyone else (another rep, a manager of another region, a department that is not Sales) is refused.
 */
export async function assertSalesScope(actor: RequestActor, roles: FlowActorRoles, inquiry: { id: string; marketRegion: string | null }): Promise<void> {
  if (roles.admin) return;
  if (!roles.sales) throw new QuotationFlowError('Only Sales does this.', 'FORBIDDEN');
  const prisma = getPrisma();
  if (!prisma || !actor.id) throw new QuotationFlowError('Database is not configured.', 'INVALID_STATE');
  if (hasRole(actor, 'SALES_MANAGER')) {
    if (await isUserHeadOfSales(prisma, actor.id)) return;
    const regions = await salesTeamRegions(prisma, actor.id);
    if (inquiry.marketRegion && regions.includes(inquiry.marketRegion)) return;
    // A manager is also a possible owner of the quotation itself.
  }
  const own = await prisma.commercialInquiry.count({ where: { AND: [{ id: inquiry.id }, salesOwnerWhere(actor, actor.id)] } satisfies Prisma.CommercialInquiryWhereInput });
  if (!own) throw new QuotationFlowError('This quotation belongs to another Sales owner or region.', 'FORBIDDEN');
}
