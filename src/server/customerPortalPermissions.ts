import { getPrisma } from './db';
import { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { ACTIVE_COMPANY_LINK } from './customerCompanyStatus';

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

/** What the company's owner has to have given a user for this request, on the paths that do not ask for it themselves. */
export function customerRightFor(method: string, path: string): CustomerPortalPermissionCode | null {
  if (/^\/(quotations|commercial-commitments|sales-orders|sales-agreements|agreement-releases|v2\/customer-financial-offers)(\/|$)/.test(path)) return 'CUSTOMER_PORTAL:QUOTATION:VIEW';
  if (/^\/(v2\/)?inquiries\/[^/]+\/(quotations?|customer-financial-offer)(\/|$)/.test(path)) return 'CUSTOMER_PORTAL:QUOTATION:VIEW';
  if (/^\/(inquiry-lifecycle|custom-cable-requests\/inquiry)\//.test(path)) return 'CUSTOMER_PORTAL:INQUIRY:VIEW';
  if (!/^\/(v2\/)?inquiries(\/|$)/.test(path)) return null;
  if (method === 'GET' || method === 'HEAD') return 'CUSTOMER_PORTAL:INQUIRY:VIEW';
  return /^\/(v2\/)?inquiries(\/[^/]+\/copy)?$/.test(path) ? 'CUSTOMER_PORTAL:INQUIRY:CREATE' : 'CUSTOMER_PORTAL:INQUIRY:UPDATE';
}

/** A user whose rights nobody has set yet has the usual ones: they are written the first time somebody opens the page of users. */
export async function customerMay(actor: RequestActor, code: CustomerPortalPermissionCode): Promise<boolean> {
  const prisma = getPrisma();
  if (!prisma || !actor.id) return false;
  const rows = await prisma.customerUserPermission.findMany({
    where: { customerUser: { userAccountId: actor.id, ...ACTIVE_COMPANY_LINK } },
    select: { permissionCode: true, active: true },
  });
  return rows.length === 0 ? DEFAULT_CUSTOMER_PORTAL_PERMISSION_CODES.includes(code) : rows.some((r) => r.active && r.permissionCode === code);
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
