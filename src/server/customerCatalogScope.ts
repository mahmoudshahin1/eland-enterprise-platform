import { getPrisma } from './db';

/**
 * The customer catalog policy shared by every customer catalog entry point (the v2 cable search and products, and
 * the legacy `/api/cables/search`): a customer sees GLOBAL cables plus the CUSTOMER_ONLY cables of its own company
 * (`cableVisibilityWhere`), and when every one of its ACTIVE companies has `catalogPolicy = ASSIGNED_ONLY` only the
 * cables assigned to it (available and approved). Staff are not restricted (null).
 */
export interface CustomerCatalogScope {
  customerMasterIds: string[] | null;
  assignedOnlyCustomerIds: string[] | null;
}

/** Catalog policies of the given ACTIVE customer companies. */
export type CatalogPolicyLookup = (customerIds: string[]) => Promise<Array<{ catalogPolicy: string | null }>>;

export const prismaCatalogPolicyLookup: CatalogPolicyLookup = async (customerIds) => {
  const prisma = getPrisma();
  if (!prisma || customerIds.length === 0) return [];
  return prisma.customer.findMany({ where: { id: { in: customerIds }, status: 'ACTIVE' }, select: { catalogPolicy: true } });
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
