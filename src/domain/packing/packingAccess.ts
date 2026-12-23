import { flowActorRoles } from '../quotationFlow';
import { allowedInternalTabs } from '../internalNavPolicy';

/**
 * R13-7A (owner decision O41): who may read and who may change the packing and safety master data. It follows the permission table.
 *
 *  - Change (edit, add a version, verify, retire, approve the pallet footprint): Technical Office manager level only (the manager role,
 *    which the Section Heads hold, and the administrator). One person may verify. Costing and the Procurement manager do not change it.
 *  - Read: those, the Technical Office engineers (on the quotation page and the Technical Office tab), and Costing and the Procurement
 *    manager (Costing reads what it needs to price a line; the Costing screen also shows the alarms of a line).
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
  const canEdit = flow.technicalOfficeManager;
  return { canRead: canEdit || flow.technicalOffice || masterDataRole, canEdit };
}
