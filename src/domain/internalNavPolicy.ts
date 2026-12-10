/**
 * Focused internal workspaces (pure, no React / router).
 *
 * Technical Office engineers, the Technical Office manager (Tech Lead) and Costing users see only
 * the modules of their own workspace. Every other internal role keeps the permission-driven menu.
 * A user who is also SYSTEM_ADMINISTRATOR keeps the full admin view.
 */

export type InternalNavTab =
  | 'overview'
  | 'technical_office'
  | 'cable_configurator'
  | 'costing_pricing'
  | 'sales_quotations'
  | 'sales_orders'
  | 'orders_production'
  | 'shipments_logistics'
  | 'finance_collections'
  | 'master_data'
  | 'reports_analytics'
  | 'user_management'
  | 'crm'
  | 'departments'
  | 'customer_service'
  | 'order_release'
  | 'audit_trail';

const TECHNICAL_OFFICE_ONLY: readonly InternalNavTab[] = ['technical_office'];
const TECH_LEAD: readonly InternalNavTab[] = ['overview', 'technical_office', 'master_data', 'reports_analytics'];
const COSTING: readonly InternalNavTab[] = ['costing_pricing', 'master_data', 'reports_analytics', 'audit_trail'];

const ROLE_TABS: Readonly<Record<string, readonly InternalNavTab[]>> = {
  TECHNICAL_OFFICE_ENGINEER: TECHNICAL_OFFICE_ONLY,
  TECHNICAL_OFFICE_MANAGER: TECH_LEAD,
  COSTING_USER: COSTING,
  COSTING_MANAGER: COSTING,
};

/** Role priority for the landing page when a user holds several focused roles. */
const ROLE_HOME: ReadonlyArray<readonly [string, InternalNavTab]> = [
  ['TECHNICAL_OFFICE_MANAGER', 'technical_office'],
  ['TECHNICAL_OFFICE_ENGINEER', 'technical_office'],
  ['COSTING_MANAGER', 'costing_pricing'],
  ['COSTING_USER', 'costing_pricing'],
];

function normalized(roles: readonly string[]): string[] {
  return roles.map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')).filter(Boolean);
}

function focusedRoles(roles: readonly string[]): string[] {
  const codes = normalized(roles);
  if (codes.includes('SYSTEM_ADMINISTRATOR')) return [];
  return codes.filter((code) => code in ROLE_TABS);
}

/** True when the user is limited to a focused workspace (not an administrator). */
export function isFocusedWorkspaceUser(roles: readonly string[]): boolean {
  return focusedRoles(roles).length > 0;
}

/** Allowed internal tabs, or null when the user is not restricted by this policy. */
export function allowedInternalTabs(roles: readonly string[]): readonly InternalNavTab[] | null {
  const focused = focusedRoles(roles);
  if (focused.length === 0) return null;
  return Array.from(new Set(focused.flatMap((code) => ROLE_TABS[code])));
}

export function isInternalTabAllowed(tab: InternalNavTab, roles: readonly string[]): boolean {
  const allowed = allowedInternalTabs(roles);
  return allowed === null || allowed.includes(tab);
}

/** The V2 Platform entry is hidden for focused workspaces. */
export function isV2PlatformAllowed(roles: readonly string[]): boolean {
  return !isFocusedWorkspaceUser(roles);
}

/** Landing tab of a focused-workspace user, or null for every other internal user. */
export function focusedHomeTab(roles: readonly string[]): InternalNavTab | null {
  const focused = focusedRoles(roles);
  for (const [role, tab] of ROLE_HOME) {
    if (focused.includes(role)) return tab;
  }
  return null;
}
