import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { ACTIVE_COMPANY_LINK } from './customerCompanyStatus';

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
    // A6: only links whose company is ACTIVE give portal permissions.
    where: { userAccountId: actor.id, ...ACTIVE_COMPANY_LINK },
    select: { permissions: { where: { active: true }, select: { permissionCode: true } } },
  });
  return [...new Set(links.flatMap((link) => link.permissions.map((permission) => permission.permissionCode)))];
}

/** Exact AuditEvent filters written whenever an owner or admin sets customer portal permissions. */
export const EXPLICIT_PORTAL_PERMISSION_AUDIT_FILTERS = [
  { entity: 'CustomerUser', action: 'UPDATE_PORTAL_PERMISSIONS' },
  { entity: 'CustomerUserPermission', action: 'UPDATE_CUSTOMER_PORTAL_PERMISSIONS' },
] as const;

export type CustomerPermissionDbClient = {
  customerUserPermission: {
    count: (args: { where: { customerUserId: string } }) => Promise<number>;
    createMany: (args: {
      data: Array<{ customerUserId: string; permissionCode: string; createdBy: string }>;
      skipDuplicates?: boolean;
    }) => Promise<unknown>;
  };
};

/**
 * Idempotently seeds DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES for a CustomerUser
 * only when the link has zero permission rows (preserving intentionally narrowed sets).
 */
export async function ensureDefaultCustomerPortalPermissions(
  client: CustomerPermissionDbClient,
  customerUserId: string,
  createdBy = 'system'
): Promise<{ seeded: boolean; count: number }> {
  const existingCount = await client.customerUserPermission.count({
    where: { customerUserId },
  });
  if (existingCount > 0) {
    return { seeded: false, count: 0 };
  }
  await client.customerUserPermission.createMany({
    data: DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.map((permissionCode) => ({
      customerUserId,
      permissionCode,
      createdBy,
    })),
    skipDuplicates: true,
  });
  return { seeded: true, count: DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.length };
}

export async function assertCustomerPortalPermission(actor: RequestActor, code: CustomerPortalPermissionCode) {
  if (actor.userType !== 'customer') return;
  const permissions = await resolveCustomerPortalPermissions(actor);
  if (!permissions.includes(code)) {
    throw issue('FORBIDDEN', `Customer portal permission required: ${code}`);
  }
}
