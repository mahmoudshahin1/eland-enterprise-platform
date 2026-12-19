/**
 * Who may read a cable line's cost breakdown (the Costing workbench), one rule for the screen and the server (pure).
 *
 * A Sales representative (not a Sales manager, an administrator or a Costing user) on a quotation Sales made does
 * not get the Costing workbench: the inquiry's tab list hides it, and the server refuses the endpoints that return
 * a line's cost breakdown. Everyone else keeps what they had.
 */
import { normalizeRoleCodes } from './internalNavPolicy';

export interface LineCostingViewer {
  roles?: readonly string[] | null;
  role?: string | null;
  /** Holds the Costing permission (costingPricing). */
  hasCostingPricing: boolean;
}

/** A Sales representative who is not also a Sales manager, an administrator or a Costing user. */
export function isSalesRepresentativeOnly(viewer: LineCostingViewer): boolean {
  const codes = new Set(normalizeRoleCodes([...(viewer.roles || []), viewer.role || '']));
  return codes.has('SALES_REPRESENTATIVE') && !codes.has('SALES_MANAGER') && !codes.has('SYSTEM_ADMINISTRATOR') && !viewer.hasCostingPricing;
}

/** May this internal user read the line cost breakdown of this record? `salesQuotation`: a quotation Sales made. */
export function mayViewLineCostBreakdown(viewer: LineCostingViewer, salesQuotation: boolean): boolean {
  return !(salesQuotation && isSalesRepresentativeOnly(viewer));
}

export const LINE_COSTING_REFUSED_MESSAGE = 'A Sales representative does not see the line costing of a Sales quotation. Ask a Sales manager or Costing.';

/** A costing run that is not tied to a quotation line is the Costing department's work: not for a Sales representative. */
export const COSTING_RUN_REFUSED_MESSAGE = 'A Sales representative does not see costing runs. Ask a Sales manager or Costing.';
