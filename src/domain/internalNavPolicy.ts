/**
 * Internal navigation per role (pure, no React / router).
 *
 * Every seeded internal role has its own menu and its own landing page: the menu and the landing are
 * role-driven, not derived from permission flags (a shared permission such as container study VIEW must not
 * put another department's page in a menu). The page guards in App.tsx and the sidebar read the same lists.
 * A user who is also SYSTEM_ADMINISTRATOR keeps the full, permission-driven admin view; a custom role
 * that is not listed here keeps the permission-driven menu too.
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
  | 'audit_trail'
  | 'procurement_box'
  | 'planning_box'
  | 'sales_dashboard';

/**
 * Pages retired for everyone (feedback items 28-29): Power BI Analytics repeats the overview's numbers,
 * Department Workspaces repeats the sidebar (its Procurement and Planning boxes have their own pages),
 * and Production / Finance are stages of Order Release. Their old links redirect (App.tsx).
 */
export const RETIRED_INTERNAL_TABS: readonly InternalNavTab[] = [
  'reports_analytics',
  'departments',
  'orders_production',
  'finance_collections',
];

// The read-only company overview (/internal) is open to every internal role (feedback item 30).
// Sales also has its own dashboard (/internal/sales-dashboard), where it lands.
const SALES: readonly InternalNavTab[] = ['sales_dashboard', 'overview', 'sales_quotations', 'crm', 'customer_service', 'sales_orders', 'order_release'];
const TO_ENGINEER: readonly InternalNavTab[] = ['overview', 'technical_office'];
// Master Data stays for the manager: Import Center approvals (approve / execute) are his job and live there.
const TO_MANAGER: readonly InternalNavTab[] = ['overview', 'technical_office', 'master_data'];
const COSTING: readonly InternalNavTab[] = ['overview', 'costing_pricing', 'master_data', 'audit_trail'];

const ROLE_TABS: Readonly<Record<string, readonly InternalNavTab[]>> = {
  TECHNICAL_OFFICE_ENGINEER: TO_ENGINEER,
  TECHNICAL_OFFICE_MANAGER: TO_MANAGER,
  COSTING_USER: COSTING,
  COSTING_MANAGER: COSTING,
  SALES_REPRESENTATIVE: SALES,
  SALES_MANAGER: SALES,
  PROCUREMENT_USER: ['overview', 'procurement_box'],
  // The Procurement manager also holds raw-material rights (Master Data) and production visibility (Order Release).
  PROCUREMENT_MANAGER: ['overview', 'procurement_box', 'order_release', 'master_data'],
  PLANNING_USER: ['overview', 'planning_box', 'order_release', 'shipments_logistics'],
  FINANCE_USER: ['overview', 'order_release'],
  FINANCE_MANAGER: ['overview', 'order_release', 'sales_orders'],
  REPORT_VIEWER: ['overview'],
  AUDITOR: ['overview', 'audit_trail', 'user_management'],
};

/** Where a role lands: a tab and, when the page opens on one of its own sections, that section's query. */
export interface RoleHome {
  tab: InternalNavTab;
  search: string;
}

/**
 * Landing per role, in priority order for a user holding several roles (feedback items 18 and 25).
 * TO manager: his Dashboard (R3; its cards open his Incoming page). TO engineer: his box. Sales: the Sales dashboard
 * (its own page; /internal stays the company overview). Other departments: their box or their stage of Order Release.
 */
const ROLE_HOME: ReadonlyArray<readonly [string, RoleHome]> = [
  ['TECHNICAL_OFFICE_MANAGER', { tab: 'technical_office', search: '?tab=manager-dashboard' }],
  ['TECHNICAL_OFFICE_ENGINEER', { tab: 'technical_office', search: '?tab=quotations' }],
  ['SALES_MANAGER', { tab: 'sales_dashboard', search: '' }],
  ['SALES_REPRESENTATIVE', { tab: 'sales_dashboard', search: '' }],
  ['COSTING_MANAGER', { tab: 'costing_pricing', search: '?tab=quotation_box' }],
  ['COSTING_USER', { tab: 'costing_pricing', search: '?tab=quotation_box' }],
  ['PROCUREMENT_MANAGER', { tab: 'procurement_box', search: '' }],
  ['PROCUREMENT_USER', { tab: 'procurement_box', search: '' }],
  ['PLANNING_USER', { tab: 'planning_box', search: '' }],
  ['FINANCE_MANAGER', { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' }],
  ['FINANCE_USER', { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' }],
  ['AUDITOR', { tab: 'overview', search: '' }],
  ['REPORT_VIEWER', { tab: 'overview', search: '' }],
];

export function normalizeRoleCodes(roles: readonly string[]): string[] {
  return roles.map((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_')).filter(Boolean);
}

export function isSystemAdministrator(roles: readonly string[]): boolean {
  return normalizeRoleCodes(roles).includes('SYSTEM_ADMINISTRATOR');
}

function focusedRoles(roles: readonly string[]): string[] {
  const codes = normalizeRoleCodes(roles);
  if (codes.includes('SYSTEM_ADMINISTRATOR')) return [];
  return codes.filter((code) => code in ROLE_TABS);
}

/** True when the user's menu is decided by role (every seeded internal role except the administrator). */
export function isFocusedWorkspaceUser(roles: readonly string[]): boolean {
  return focusedRoles(roles).length > 0;
}

/** Allowed internal tabs, or null when the menu is permission-driven (administrator, unknown roles). */
export function allowedInternalTabs(roles: readonly string[]): readonly InternalNavTab[] | null {
  const focused = focusedRoles(roles);
  if (focused.length === 0) return null;
  return Array.from(new Set(focused.flatMap((code) => ROLE_TABS[code])));
}

export function isRetiredInternalTab(tab: InternalNavTab): boolean {
  return RETIRED_INTERNAL_TABS.includes(tab);
}

export function isInternalTabAllowed(tab: InternalNavTab, roles: readonly string[]): boolean {
  if (isRetiredInternalTab(tab)) return false;
  const allowed = allowedInternalTabs(roles);
  return allowed === null || allowed.includes(tab);
}

/** The V2 Platform is a parallel admin shell: only system administrators see it (feedback item 28). */
export function isV2PlatformAllowed(roles: readonly string[]): boolean {
  return isSystemAdministrator(roles);
}

/** Landing of a role-driven user, or null for the administrator and unknown roles (they land on /internal). */
export function roleHome(roles: readonly string[]): RoleHome | null {
  const focused = focusedRoles(roles);
  for (const [role, home] of ROLE_HOME) {
    if (focused.includes(role)) return home;
  }
  return null;
}

/** Landing tab of a role-driven user, or null for every other internal user. */
export function focusedHomeTab(roles: readonly string[]): InternalNavTab | null {
  return roleHome(roles)?.tab ?? null;
}

/**
 * Order Release holds the Production and Finance views (feedback item 29): with no stage asked for, it opens
 * on the stage the role works. Finance releases financially; Planning and the Procurement manager follow the
 * production release; everyone else starts at PO review.
 */
export function orderReleaseStageForRoles(roles: readonly string[]): 'FINANCIAL_RELEASE' | 'TECHNICAL_RELEASE' | null {
  const codes = normalizeRoleCodes(roles);
  if (codes.includes('SYSTEM_ADMINISTRATOR')) return null;
  if (codes.includes('FINANCE_USER') || codes.includes('FINANCE_MANAGER')) return 'FINANCIAL_RELEASE';
  if (codes.includes('PLANNING_USER') || codes.includes('PROCUREMENT_MANAGER')) return 'TECHNICAL_RELEASE';
  return null;
}
