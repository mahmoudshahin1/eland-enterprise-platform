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
  // R5: the Sales dashboard is part of the Sales home page (/internal); its old link opens the home.
  'sales_dashboard',
];

// Every internal role's home page is /internal (R5): the role's own work first, the company overview under it.
const SALES: readonly InternalNavTab[] = ['overview', 'sales_quotations', 'crm', 'customer_service', 'sales_orders', 'order_release'];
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
  // The Procurement manager also holds raw-material rights (Master Data). Order Release is not Procurement's (owner decision, 26 Dec 2026).
  PROCUREMENT_MANAGER: ['overview', 'procurement_box', 'master_data'],
  PLANNING_USER: ['overview', 'planning_box', 'order_release', 'shipments_logistics'],
  FINANCE_USER: ['overview', 'order_release'],
  FINANCE_MANAGER: ['overview', 'order_release', 'sales_orders'],
  REPORT_VIEWER: ['overview'],
  AUDITOR: ['overview', 'audit_trail', 'user_management'],
};

/** A page of the app: a tab and, when the page opens on one of its own sections, that section's query. */
export interface RoleHome {
  tab: InternalNavTab;
  search: string;
}

/** Every internal user's one home page (R5): /internal. */
export const HOME_PAGE: RoleHome = { tab: 'overview', search: '' };

/** The work a home page puts first (R5): the role's own box, queue or dashboard. */
export type RoleWork =
  | 'technical_office_manager'
  | 'technical_office_engineer'
  | 'sales'
  | 'costing'
  | 'procurement'
  | 'planning'
  | 'finance';

/**
 * The per-role landing rules (feedback items 18 and 25), in priority order for a user holding several roles. They say
 * what the home page puts first and which page its main button opens: TO manager his Dashboard (button: Incoming),
 * TO engineer his box, Sales the Sales dashboard (button: the quotations), Costing, Procurement and Planning their
 * box, Finance its stage of Order Release. The page is also where the role lands (roleHome), except Sales and the TO
 * manager, who land on the home page. The Auditor and the Report viewer read the company overview.
 */
const ROLE_WORK: ReadonlyArray<readonly [string, RoleWork, RoleHome]> = [
  ['TECHNICAL_OFFICE_MANAGER', 'technical_office_manager', { tab: 'technical_office', search: '?tab=incoming' }],
  ['TECHNICAL_OFFICE_ENGINEER', 'technical_office_engineer', { tab: 'technical_office', search: '?tab=quotations' }],
  ['SALES_MANAGER', 'sales', { tab: 'sales_quotations', search: '?tab=quotations' }],
  ['SALES_REPRESENTATIVE', 'sales', { tab: 'sales_quotations', search: '?tab=quotations' }],
  ['COSTING_MANAGER', 'costing', { tab: 'costing_pricing', search: '?tab=quotation_box' }],
  ['COSTING_USER', 'costing', { tab: 'costing_pricing', search: '?tab=quotation_box' }],
  ['PROCUREMENT_MANAGER', 'procurement', { tab: 'procurement_box', search: '' }],
  ['PROCUREMENT_USER', 'procurement', { tab: 'procurement_box', search: '' }],
  ['PLANNING_USER', 'planning', { tab: 'planning_box', search: '' }],
  ['FINANCE_MANAGER', 'finance', { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' }],
  ['FINANCE_USER', 'finance', { tab: 'order_release', search: '?stage=FINANCIAL_RELEASE' }],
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

/** The Master Data sections that not everybody who opens Master Data may read, with the roles that may (the server refuses the others). */
const MASTER_DATA_SECTION_ROLES: Readonly<Record<string, readonly string[]>> = {
  customers: [],
  import: ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER', 'COSTING_MANAGER'],
  metals: ['COSTING_USER', 'COSTING_MANAGER'],
  shipping: ['TECHNICAL_OFFICE_MANAGER'],
};

export function isMasterDataSectionShown(section: string, roles: readonly string[]): boolean {
  const readers = MASTER_DATA_SECTION_ROLES[section];
  const focused = focusedRoles(roles);
  return !readers || focused.length === 0 || focused.some((role) => readers.includes(role));
}

/** The V2 Platform is a parallel admin shell: only system administrators see it (feedback item 28). */
export function isV2PlatformAllowed(roles: readonly string[]): boolean {
  return isSystemAdministrator(roles);
}

/**
 * R13-1: the whole-company "Across the company" view (every department's numbers, not only the reader's own) is
 * for management only — the system administrator, the Auditor and the Report viewer. Every other internal role
 * (Sales, Technical Office, Costing, Procurement, Planning, Finance) reads only its own department's own numbers,
 * from the my-department endpoint, never this one. An explicit allowlist, not "has no role-driven work of its
 * own", so a role this file does not yet list never falls into the company-wide view by default.
 */
export function canViewCompanyOverview(roles: readonly string[]): boolean {
  const codes = normalizeRoleCodes(roles);
  return codes.includes('SYSTEM_ADMINISTRATOR') || codes.includes('AUDITOR') || codes.includes('REPORT_VIEWER');
}

/** The roles whose landing is the home page itself: their dashboard lives there since R5 (Sales, the TO manager). */
const LANDS_ON_HOME: ReadonlySet<RoleWork> = new Set<RoleWork>(['sales', 'technical_office_manager']);

/**
 * Landing of a role-driven user (WP-A's per-role landing, kept in R5), or null for the administrator and unknown roles
 * (they land on /internal). Roles whose landing was their box or their stage (Costing, Procurement, Planning, Finance,
 * TO engineers) land there, with Home in their menu; Sales and the TO manager land on the home page, where their
 * dashboard lives; the Auditor and the Report viewer land on the home page (the company overview).
 */
export function roleHome(roles: readonly string[]): RoleHome | null {
  if (focusedRoles(roles).length === 0) return null;
  const found = roleWork(roles);
  return found && !LANDS_ON_HOME.has(found.work) ? found.page : HOME_PAGE;
}

/** Landing tab of a role-driven user, or null for every other internal user. */
export function focusedHomeTab(roles: readonly string[]): InternalNavTab | null {
  return roleHome(roles)?.tab ?? null;
}

/** The work the home page puts first and the page of that work (WP-A's landing), or null (the overview is the page). */
export function roleWork(roles: readonly string[]): { work: RoleWork; page: RoleHome } | null {
  const focused = focusedRoles(roles);
  for (const [role, work, page] of ROLE_WORK) {
    if (focused.includes(role)) return { work, page };
  }
  return null;
}

/**
 * Order Release holds the Production and Finance views (feedback item 29): with no stage asked for, it opens
 * on the stage the role works. Finance releases financially; Planning follows the
 * production release; everyone else starts at PO review.
 */
export function orderReleaseStageForRoles(roles: readonly string[]): 'FINANCIAL_RELEASE' | 'TECHNICAL_RELEASE' | null {
  const codes = normalizeRoleCodes(roles);
  if (codes.includes('SYSTEM_ADMINISTRATOR')) return null;
  if (codes.includes('FINANCE_USER') || codes.includes('FINANCE_MANAGER')) return 'FINANCIAL_RELEASE';
  if (codes.includes('PLANNING_USER')) return 'TECHNICAL_RELEASE';
  return null;
}
