/**
 * Cable Master visibility. GLOBAL cables are in every customer's catalog; CUSTOMER_ONLY cables
 * (custom cables created by the Technical Office) are visible only to the owning customer.
 * Internal users are never restricted (pass `null`).
 */
import { CABLE_WAITS_AFTER_IMPORT } from './cableMasterApproval';

export const CABLE_VISIBILITY_GLOBAL = 'GLOBAL';
export const CABLE_VISIBILITY_CUSTOMER_ONLY = 'CUSTOMER_ONLY';

export interface CableVisibilityFields {
  visibilityScope?: string | null;
  ownerCustomerId?: string | null;
}

export function cableVisibleTo(cable: CableVisibilityFields, customerMasterIds: readonly string[] | null): boolean {
  if (customerMasterIds === null) return true;
  const scope = cable.visibilityScope || CABLE_VISIBILITY_GLOBAL;
  if (scope === CABLE_VISIBILITY_GLOBAL) return true;
  return scope === CABLE_VISIBILITY_CUSTOMER_ONLY && !!cable.ownerCustomerId && customerMasterIds.includes(cable.ownerCustomerId);
}

/** Prisma-compatible where fragment (null = no restriction, for internal users). */
export function cableVisibilityWhere(customerMasterIds: readonly string[] | null | undefined): Record<string, unknown> | null {
  if (customerMasterIds == null) return null;
  const ids = [...customerMasterIds].filter(Boolean);
  return {
    OR: [
      { visibilityScope: CABLE_VISIBILITY_GLOBAL },
      ...(ids.length > 0 ? [{ visibilityScope: CABLE_VISIBILITY_CUSTOMER_ONLY, ownerCustomerId: { in: ids } }] : []),
    ],
  };
}

/** What a customer's own catalog and searches show: the visible cables, without those that wait for the Technical Office after an import. */
export function catalogVisibilityWhere(customerMasterIds: readonly string[] | null | undefined): Record<string, unknown> | null {
  const visible = cableVisibilityWhere(customerMasterIds);
  return visible && { ...visible, approvalStatus: { not: CABLE_WAITS_AFTER_IMPORT } };
}
