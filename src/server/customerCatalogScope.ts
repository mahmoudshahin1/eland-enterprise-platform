import { likeLiteral } from './likeLiteral';
import { issue } from '../platform/errors/domainError';
import { cableVisibleTo } from '../domain/cableVisibility';
import { getPrisma } from './db';
import { companyPolicyWhere } from './customerCompanyStatus';

/**
 * The customer catalog policy shared by every customer catalog entry point (the v2 cable search and products, and
 * the legacy `/api/cables/search`): a customer sees GLOBAL cables plus the CUSTOMER_ONLY cables of its own company
 * (`cableVisibilityWhere`), and when every one of its companies has `catalogPolicy = ASSIGNED_ONLY` only the
 * cables assigned to it (available and approved). A6: the policy applies whatever the company's status (an INACTIVE
 * company stays restricted). Staff are not restricted (null).
 */
export interface CustomerCatalogScope {
  customerMasterIds: string[] | null;
  assignedOnlyCustomerIds: string[] | null;
}

/** Catalog policies of the given customer companies, whatever their status (A6). */
export type CatalogPolicyLookup = (customerIds: string[]) => Promise<Array<{ catalogPolicy: string | null }>>;

export const prismaCatalogPolicyLookup: CatalogPolicyLookup = async (customerIds) => {
  const prisma = getPrisma();
  if (!prisma || customerIds.length === 0) return [];
  return prisma.customer.findMany({ where: companyPolicyWhere(customerIds), select: { catalogPolicy: true } });
};

export const STAFF_CATALOG_SCOPE: CustomerCatalogScope = { customerMasterIds: null, assignedOnlyCustomerIds: null };

/** Catalog scope of a customer whose company ids are `customerMasterIds` (an empty list keeps GLOBAL cables only). */
export async function customerCatalogScopeFor(
  customerMasterIds: string[],
  lookup: CatalogPolicyLookup = prismaCatalogPolicyLookup
): Promise<CustomerCatalogScope> {
  const ids = [...customerMasterIds];
  const policies = ids.length ? await lookup(ids) : [];
  const assignedOnly = policies.length > 0 && policies.every((p) => p.catalogPolicy === 'ASSIGNED_ONLY');
  return { customerMasterIds: ids, assignedOnlyCustomerIds: assignedOnly ? ids : null };
}

/**
 * A customer may put on a request only a cable of their own catalog: a number typed by hand that belongs to another company's private cable is
 * refused, because the line then carries that cable's description and files. A number the Cable Master does not know stays a free text.
 */
export async function assertCableOpenToCustomer(actor: { userType?: string; customerMasterIds?: string[] }, materialNumber: string | null | undefined): Promise<void> {
  const number = materialNumber?.trim();
  if (actor.userType === 'internal' || !number) return;
  const cable = await getPrisma()?.cableMaster.findFirst({
    where: { materialNumber: { equals: likeLiteral(number), mode: 'insensitive' } },
    select: { visibilityScope: true, ownerCustomerId: true },
  });
  if (cable && !cableVisibleTo(cable, actor.customerMasterIds ?? [])) throw issue('UNAUTHORIZED', 'This cable is not in your catalog.');
}
