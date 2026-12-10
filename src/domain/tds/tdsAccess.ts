import { CABLE_VISIBILITY_GLOBAL, cableVisibleTo, type CableVisibilityFields } from '../cableVisibility';
import { isTestCableMaterialNumber } from '../catalogTestCableExclusion';

/**
 * Who may open a cable's Technical Data Sheet.
 * - Internal users: any cable.
 * - Customers: an approved catalog cable (GLOBAL, ACTIVE, not a test cable), a custom cable owned by their own
 *   company, or a cable that is on a line of one of their own inquiries.
 */

export interface TdsAccessCable extends CableVisibilityFields {
  materialNumber: string;
  status?: string | null;
}

export type TdsAccessDecision = 'ALLOW' | 'FORBIDDEN';

export interface TdsAccessInput {
  cable: TdsAccessCable;
  /** null for internal users. */
  customerMasterIds: readonly string[] | null;
  /** True when the material number is on a line of an inquiry the customer owns. */
  onOwnInquiryLine: boolean;
}

export function canViewTds({ cable, customerMasterIds, onOwnInquiryLine }: TdsAccessInput): TdsAccessDecision {
  if (customerMasterIds === null) return 'ALLOW';
  if (onOwnInquiryLine) return 'ALLOW';
  if (!cableVisibleTo(cable, customerMasterIds)) return 'FORBIDDEN';
  const isCatalogCable = (cable.visibilityScope || CABLE_VISIBILITY_GLOBAL) === CABLE_VISIBILITY_GLOBAL;
  if (!isCatalogCable) return 'ALLOW';
  const active = !cable.status || String(cable.status).toUpperCase() === 'ACTIVE';
  return active && !isTestCableMaterialNumber(cable.materialNumber) ? 'ALLOW' : 'FORBIDDEN';
}
