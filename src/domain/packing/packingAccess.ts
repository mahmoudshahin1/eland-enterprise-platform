import { flowActorRoles } from '../quotationFlow';
import { allowedInternalTabs } from '../internalNavPolicy';

/**
 * R13-7A: who may read and who may change the packing and safety master data.
 *
 *  - Change: Technical Office manager level (the manager role, which the Section Heads hold, and the administrator)
 *    and the roles whose menu holds Master Data (Costing, the Procurement manager).
 *  - Read: those, and the Technical Office engineers (on the quotation page).
 *  - Customers, Sales and every other role: neither. A customer never sees a reel price or this data.
 */
export interface PackingAccess {
  canRead: boolean;
  canEdit: boolean;
}

export function packingAccess(actor: { roles?: readonly string[]; role?: string | null; userType?: string | null }): PackingAccess {
  if (actor.userType === 'customer') return { canRead: false, canEdit: false };
  const roleList = [...(actor.roles || []), actor.role || ''].filter(Boolean);
  const flow = flowActorRoles(actor);
  // Only a role the menu policy names counts: an unknown role (menu decided by permissions) is not a Master Data role here.
  const masterDataRole = allowedInternalTabs(roleList)?.includes('master_data') === true;
  const canEdit = flow.technicalOfficeManager || masterDataRole;
  return { canRead: canEdit || flow.technicalOffice, canEdit };
}
