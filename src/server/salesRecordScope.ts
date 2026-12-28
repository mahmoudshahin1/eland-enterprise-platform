/**
 * Which quotations a Sales user opens and changes, wherever the server is asked (the owner's rule, 26 December 2026: Sales sees its own
 * quotations and where they are; a manager sees the region; the administrator sees all).
 *
 *  - Read: their own, those of the customers their Sales team looks after, those of their Sales teams' regions, and those nobody in Sales owns yet (a customer's new request waits to be taken).
 *  - Change: a representative only their own or one nobody owns; a Sales manager also those of the managed regions.
 *  - The Head of Sales and the administrator: every quotation. A VIP customer's requests keep their own rules and are not limited here.
 * Other departments are not Sales and are not limited here: the quotation path decides what they do.
 */
import { Prisma, type QuotationMarketRegion } from '@prisma/client';
import type { RequestActor } from './auth';
import { flowActorRoles } from '../domain/quotationFlow';
import { SALES_OWNER_CHANGE_KEY } from '../domain/quotationSalesOwner';
import { getPrisma } from './db';
import { findInquiryIdByLegacyNumber } from './legacyInquiryNumber';
import { isSalesSectionHead, salesOwnerWhere } from './quotationFlowService';
import { isUserHeadOfSales, salesTeamRegions } from './quotationSalesOwnerRepository';
import { ownedCustomerIdsOf } from './salesWorkbenchRepository';
import { technicalOfficeRecordWhere } from './technicalOfficeRegion';
import { VIP_INQUIRY_WHERE } from './fastTrackInquiryWhere';

export const OTHER_SALES_OWNER_MESSAGE = 'This quotation belongs to another Sales owner or region.';

type Where = Prisma.CommercialInquiryWhereInput;
export type SalesScopeMode = 'read' | 'write';

function hasRole(actor: RequestActor, code: string): boolean {
  return [...(actor.roles || []), actor.role || ''].some((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_') === code);
}

/** A Sales user with no wider role: the only one this scope limits. */
export function isLimitedToSales(actor: RequestActor): boolean {
  if (actor.userType !== 'internal' || !actor.id) return false;
  const roles = flowActorRoles(actor);
  return roles.sales && !roles.admin && !roles.technicalOffice && !roles.costing && !roles.procurement && !roles.planning && !hasRole(actor, 'FINANCE_MANAGER');
}

/** No Sales user owns it: the other side of salesOwnerWhere. A creator who is not a Sales user (the customer) is no owner. */
async function unownedWhere(): Promise<Where> {
  const prisma = getPrisma()!;
  const people = await prisma.userAccount.findMany({
    where: { userType: 'internal', roles: { some: { role: { code: { in: ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] } } } } },
    select: { fullName: true, email: true },
  });
  const names = [...new Set(people.flatMap((p) => [p.fullName, p.email]).filter((v): v is string => Boolean(v)))];
  return {
    commercialMetadata: { path: [SALES_OWNER_CHANGE_KEY, 'userId'], equals: Prisma.AnyNull },
    OR: [
      { quotationFlow: { is: { salesUserId: null } } },
      { quotationFlow: { is: null }, salesAssigneeUserId: null, OR: [{ createdBy: null }, { createdBy: { notIn: names } }] },
    ],
  };
}

/** One request asks this many times (the gate, the route, each list) with the same actor: the condition is worked out once for it. */
const worked = new WeakMap<RequestActor, Partial<Record<SalesScopeMode, Promise<Where | null>>>>();

/** The quotations this actor may read or change, as a condition. Null: every quotation (not limited to Sales, or Head of Sales). */
export function salesRecordWhere(actor: RequestActor, mode: SalesScopeMode = 'read'): Promise<Where | null> {
  const known = worked.get(actor) ?? {};
  worked.set(actor, known);
  return (known[mode] ??= workOutWhere(actor, mode));
}

async function workOutWhere(actor: RequestActor, mode: SalesScopeMode): Promise<Where | null> {
  if (!isLimitedToSales(actor)) return technicalOfficeRecordWhere(actor);
  const prisma = getPrisma();
  if (!prisma) return { id: { in: [] } };
  const manager = hasRole(actor, 'SALES_MANAGER');
  if (manager && (await isUserHeadOfSales(prisma, actor.id!))) return null;
  const own_regions = (await salesTeamRegions(prisma, actor.id!)) as QuotationMarketRegion[];
  // A Sales section head (a Supervisor of a Sales team) changes the region's quotations as its manager does.
  const leads = manager || (await isSalesSectionHead(actor));
  const regions = mode === 'read' || leads ? own_regions : [];
  // A quotation nobody owns waits for its own region; without a region of their own, or of the quotation, it waits for everyone.
  const nobodys = await unownedWhere();
  const unowned: Where = own_regions.length ? { AND: [nobodys, { OR: [{ marketRegion: { in: own_regions } }, { marketRegion: null }] }] } : nobodys;
  const customers = await ownedCustomerIdsOf(actor.id!);
  const own: Where[] = [salesOwnerWhere(actor, actor.id!), ...(customers.length ? [{ customerMasterId: { in: customers } }] : [])];
  return { OR: [...own, unowned, VIP_INQUIRY_WHERE, ...(regions.length ? [{ marketRegion: { in: regions } }] : [])] };
}

/** True when the actor may open (or change) this quotation. An id that names no quotation is left to the route (404). */
export async function maySalesUseInquiry(actor: RequestActor, inquiryIdOrNumber: string, mode: SalesScopeMode): Promise<boolean> {
  const where = await salesRecordWhere(actor, mode);
  if (!where) return true;
  const prisma = getPrisma();
  if (!prisma) return false;
  const named = { OR: [{ id: inquiryIdOrNumber }, { inquiryNumber: inquiryIdOrNumber }] };
  if (await prisma.commercialInquiry.findFirst({ where: { AND: [named, where] }, select: { id: true } })) return true;
  const found = await prisma.commercialInquiry.findFirst({ where: named, select: { id: true } });
  if (found) return false;
  const id = await findInquiryIdByLegacyNumber(prisma, inquiryIdOrNumber);
  if (!id) return true;
  return (await prisma.commercialInquiry.count({ where: { AND: [{ id }, where] } })) > 0;
}

/** The rows of a list this actor may see, by the quotation each row belongs to. A row of no quotation is kept only for the person who made it. */
export async function rowsInSalesScope<T>(actor: RequestActor, rows: T[], inquiryIdOf: (row: T) => string | null | undefined, madeBy?: (row: T) => string | null | undefined): Promise<T[]> {
  const where = await salesRecordWhere(actor, 'read');
  if (!where || !rows.length) return rows;
  const ids = [...new Set(rows.map(inquiryIdOf).filter((id): id is string => Boolean(id)))];
  const seen = new Set((await getPrisma()!.commercialInquiry.findMany({ where: { AND: [{ id: { in: ids } }, where] }, select: { id: true } })).map((r) => r.id));
  const me = [actor.id, actor.name, actor.email].filter(Boolean);
  return rows.filter((row) => {
    const id = inquiryIdOf(row);
    if (id) return seen.has(id);
    return madeBy ? me.includes(madeBy(row) ?? '') || hasRole(actor, 'SALES_MANAGER') : true;
  });
}
