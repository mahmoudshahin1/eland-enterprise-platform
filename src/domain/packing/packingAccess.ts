import { flowActorRoles } from '../quotationFlow';

/**
 * R13-7A: who may read and who may change the packing and safety master data, as the permission table of the step says
 * ("Edit drum and container safety data, packing options"):
 *
 *  - Change: Technical Office manager level (the manager role, which the Section Heads hold) and the administrator.
 *  - Read: those, and the Technical Office engineers (on the quotation page).
 *  - Costing, Procurement, Sales, Planning, Finance, every other role and customers: neither. A customer never sees a
 *    reel price or this data.
 */
export interface PackingAccess {
  canRead: boolean;
  canEdit: boolean;
}

export function packingAccess(actor: { roles?: readonly string[]; role?: string | null; userType?: string | null }): PackingAccess {
  if (actor.userType === 'customer') return { canRead: false, canEdit: false };
  const flow = flowActorRoles(actor);
  const canEdit = flow.technicalOfficeManager;
  return { canRead: canEdit || flow.technicalOffice, canEdit };
}
