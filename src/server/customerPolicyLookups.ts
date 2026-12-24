import type { PrismaClient } from '@prisma/client';
import { companyPolicyWhere } from './customerCompanyStatus';

/**
 * A6 item 2 (Ehab, 19 Dec): a customer company's cable visibility policies apply in all four areas (catalogue, drums,
 * accessories, shipping) whatever the company's status. The lookups read the companies by id only; before A6 they
 * read ACTIVE companies only, so an INACTIVE company fell back to the open (unrestricted) lists.
 * The catalogue lookup is `prismaCatalogPolicyLookup` in customerCatalogScope.ts (same rule).
 */
type CustomerReader = Pick<PrismaClient, 'customer'>;

export async function customerDrumPolicies(prisma: CustomerReader, customerIds: readonly string[]) {
  if (customerIds.length === 0) return [];
  return prisma.customer.findMany({ where: companyPolicyWhere(customerIds), select: { drumPolicy: true } });
}

export async function customerAccessoryPolicies(prisma: CustomerReader, customerIds: readonly string[]) {
  if (customerIds.length === 0) return [];
  return prisma.customer.findMany({ where: companyPolicyWhere(customerIds), select: { accessoryPolicy: true } });
}

export async function customerShippingPolicies(prisma: CustomerReader, customerIds: readonly string[]) {
  if (customerIds.length === 0) return [];
  return prisma.customer.findMany({ where: companyPolicyWhere(customerIds), select: { shippingPolicy: true } });
}

/** Every company named has `drumPolicy = ASSIGNED_ONLY` (and at least one is named). */
export function drumsAreAssignedOnly(policies: ReadonlyArray<{ drumPolicy?: string | null }>): boolean {
  return policies.length > 0 && policies.every((p) => p.drumPolicy === 'ASSIGNED_ONLY');
}

/** Every company named has `accessoryPolicy = RESTRICTED` (and at least one is named). */
export function accessoriesAreRestricted(policies: ReadonlyArray<{ accessoryPolicy?: string | null }>): boolean {
  return policies.length > 0 && policies.every((p) => p.accessoryPolicy === 'RESTRICTED');
}
