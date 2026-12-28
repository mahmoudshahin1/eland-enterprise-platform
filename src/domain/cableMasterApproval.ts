/**
 * Cables that came with a Master Data import (the official C2 files included) wait in the Cable Master for the Technical Office manager or a
 * Section Head (owner decision, 28 Dec 2026). Until then nobody offers, uses or costs them. A cable already in the master stays approved, and a
 * cable uploaded inside a quotation keeps its own state (PENDING_TO_APPROVAL): that quotation goes on.
 */
export const CABLE_WAITS_AFTER_IMPORT = 'PENDING_IMPORT_APPROVAL';
export const CABLE_IMPORT_REFUSED = 'REJECTED';

export const cableWaitsAfterImport = (approvalStatus: string | null | undefined): boolean => approvalStatus === CABLE_WAITS_AFTER_IMPORT;

/** Why this cable is not costed, or null. */
export function cableNotCostedReason(materialNumber: string, approvalStatus: string | null | undefined): string | null {
  if (cableWaitsAfterImport(approvalStatus)) {
    return `Cable ${materialNumber} was imported and waits for the approval of the Technical Office manager or Section Head (Technical Office, Cable import). It cannot be priced before that.`;
  }
  if (approvalStatus === CABLE_IMPORT_REFUSED) return `Cable ${materialNumber} was rejected by the Technical Office, so it cannot be priced. Choose another cable.`;
  return null;
}
