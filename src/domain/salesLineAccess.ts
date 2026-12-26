/**
 * Who works on the cables of an ordinary quotation (owner decision, 26 Dec), one rule for the server and the screens (pure).
 *
 * Sales sends the customer's data and the request (a file or pasted text). The Technical Office adds the cables. So no Sales
 * user adds, changes, copies, moves or removes a cable line, its quantity, cutting or drums, in a draft too. Sales still sees
 * the lines, and prices and sends the quotation as before. A new version, a revised offer and Send to Technical Office carry
 * the Technical Office's lines along; that is not a line change.
 *
 * Not touched by the rule: the VIP customer's inquiry (VIP_FAST_TRACK), and a customer's own lines on their own request.
 */
import { getInquiryProcessCode } from './inquiryProcessCommands';
import { isFocusedWorkspaceUser, normalizeRoleCodes } from './internalNavPolicy';
import { flowActorRoles } from './quotationFlow';

export const SALES_LINES_REFUSED =
  "The Technical Office adds and changes the cables, quantities and drums of a quotation. Attach the customer's request and send it to them.";

/** What a Sales user reads where a quotation has no cable yet. */
export const SALES_NO_LINES_YET = "The Technical Office adds the cables from the customer's request.";

export interface SalesLineActor {
  userType?: string | null;
  roles?: readonly string[] | null;
  role?: string | null;
  permissions?: object | null;
}

/**
 * A user who works for Sales here: a Sales role, or a role the application does not list (or an old account without a role)
 * that has the Sales permission. An administrator and the Technical Office keep the cables.
 */
export function worksOnQuotationsAsSales(actor: SalesLineActor | null | undefined): boolean {
  if (!actor || actor.userType === 'customer') return false;
  const codes = normalizeRoleCodes([...(actor.roles || []), actor.role || '']);
  const roles = flowActorRoles({ roles: codes });
  if (roles.admin || roles.technicalOffice) return false;
  if (roles.sales || codes.some((code) => code.startsWith('SALES'))) return true;
  if (isFocusedWorkspaceUser(codes)) return false;
  const permissions = (actor.permissions || {}) as Record<string, unknown>;
  return permissions.salesQuotations === true && permissions.technicalOffice !== true;
}

/** Why this user may not change the cable lines of this quotation, or null when this rule does not stop them. */
export function salesLineChangeRefusal(actor: SalesLineActor | null | undefined, inquiry: { commercialMetadata?: unknown }): string | null {
  if (getInquiryProcessCode(inquiry) === 'VIP_FAST_TRACK') return null;
  return worksOnQuotationsAsSales(actor) ? SALES_LINES_REFUSED : null;
}
