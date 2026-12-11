import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';

export const CUSTOMER_PORTAL_PERMISSION_PREFIX = 'CUSTOMER_PORTAL:';

export const CUSTOMER_PORTAL_PERMISSION_CODES = [
  'CUSTOMER_PORTAL:CATALOG:VIEW',
  'CUSTOMER_PORTAL:INQUIRY:VIEW',
  'CUSTOMER_PORTAL:INQUIRY:CREATE',
  'CUSTOMER_PORTAL:INQUIRY:UPDATE',
  'CUSTOMER_PORTAL:QUOTATION:VIEW',
  'CUSTOMER_PORTAL:DOCUMENT:VIEW',
  'CUSTOMER_PORTAL:SERVICE_CASE:VIEW',
  'CUSTOMER_PORTAL:SERVICE_CASE:CREATE',
  'CUSTOMER_PORTAL:SERVICE_CASE:UPDATE',
  'CUSTOMER_PORTAL:USER:VIEW',
  'CUSTOMER_PORTAL:USER:UPDATE',
] as const;

/** Baseline access for a newly assigned customer user. User administration remains owner-only. */
export const DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES: CustomerPortalPermissionCode[] = [
  'CUSTOMER_PORTAL:CATALOG:VIEW',
  'CUSTOMER_PORTAL:INQUIRY:VIEW',
  'CUSTOMER_PORTAL:INQUIRY:CREATE',
  'CUSTOMER_PORTAL:INQUIRY:UPDATE',
  'CUSTOMER_PORTAL:QUOTATION:VIEW',
  'CUSTOMER_PORTAL:DOCUMENT:VIEW',
  'CUSTOMER_PORTAL:SERVICE_CASE:VIEW',
  'CUSTOMER_PORTAL:SERVICE_CASE:CREATE',
  'CUSTOMER_PORTAL:SERVICE_CASE:UPDATE',
];

export type CustomerPortalPermissionCode = (typeof CUSTOMER_PORTAL_PERMISSION_CODES)[number];

export function assertCustomerPortalPermissionCode(code: string): asserts code is CustomerPortalPermissionCode {
  if (!CUSTOMER_PORTAL_PERMISSION_CODES.includes(code as CustomerPortalPermissionCode)) {
    throw issue('VALIDATION_FAILED', `Unsupported customer portal permission: ${code}`);
  }
}

export async function resolveCustomerPortalPermissions(actor: RequestActor): Promise<string[]> {
  if (actor.userType !== 'customer' || !actor.id) return [];
  const prisma = getPrisma();
  if (!prisma) return [];
  const links = await prisma.customerUser.findMany({
    where: { userAccountId: actor.id, status: 'ACTIVE' },
    select: { permissions: { where: { active: true }, select: { permissionCode: true } } },
  });
  return [...new Set(links.flatMap((link) => link.permissions.map((permission) => permission.permissionCode)))];
}

export async function assertCustomerPortalPermission(actor: RequestActor, code: CustomerPortalPermissionCode) {
  if (actor.userType !== 'customer') return;
  const permissions = await resolveCustomerPortalPermissions(actor);
  if (!permissions.includes(code)) {
    throw issue('UNAUTHORIZED', `Customer portal permission required: ${code}`);
  }
}
