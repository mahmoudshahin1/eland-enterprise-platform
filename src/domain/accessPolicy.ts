/**
 * Who may call which part of the server, in one table (owner decisions of 24 and 26 December 2026: every department reads its own data only, on
 * the server too; costs and material prices are for Costing; Order Release is not Procurement's).
 *
 * It is the first check of every /api request (src/server/accessGate.ts). It only ever refuses: a request it lets through still meets the
 * checks of its own route (permission, owner, stage). Pure, so the table is tested without a server.
 *
 *  - Nobody without a session, except the paths of OPEN_PATHS.
 *  - A customer reaches the customer parts only (CUSTOMER_PATHS); any other path is refused, a new one included.
 *  - A member of staff is refused by the first rule of STAFF_RULES that names the path and none of their roles. A path no rule names is left to its route.
 *  - The administrator, and a person who has only roles made in Administration, are not limited here: their permissions decide.
 */
import { INITIAL_ROLES } from './permissionCatalog';
import { normalizeRoleCodes } from './internalNavPolicy';

const SALES = ['SALES_REPRESENTATIVE', 'SALES_MANAGER'] as const;
const SALES_MANAGER = ['SALES_MANAGER'] as const;
const TECHNICAL_OFFICE = ['TECHNICAL_OFFICE_ENGINEER', 'TECHNICAL_OFFICE_MANAGER'] as const;
const COSTING = ['COSTING_USER', 'COSTING_MANAGER'] as const;
const PROCUREMENT = ['PROCUREMENT_USER', 'PROCUREMENT_MANAGER'] as const;
const PLANNING = ['PLANNING_USER'] as const;
const FINANCE = ['FINANCE_USER', 'FINANCE_MANAGER'] as const;
const FINANCE_MANAGER = ['FINANCE_MANAGER'] as const;
/** They read the company overview, never a department's own records. */
const MANAGEMENT = ['REPORT_VIEWER', 'AUDITOR'] as const;
/** The departments a quotation goes through. */
const QUOTATION_PATH = [...SALES, ...TECHNICAL_OFFICE, ...COSTING, ...PROCUREMENT, ...PLANNING] as const;
const NOBODY: readonly string[] = [];

/** Answered without a session. The Outlook bridge has its own secret token; the health check is for the server's own monitor. */
const OPEN_PATHS: readonly RegExp[] = [
  /^\/auth\/(login|logout|refresh-token|forgot-password|reset-password|register|me|change-password)$/,
  /^(\/platform)?\/health$/,
  /^\/mail\/bridge(\/|$)/,
];

/** The parts of the server a customer's own pages use. Whose records they open is decided by each route. */
const CUSTOMER_PATHS: readonly RegExp[] = [
  /^\/auth(\/|$)/,
  /^\/(customer|customer-service|notifications|live|files)(\/|$)/,
  /^\/(inquiries|quotations|commercial-commitments|sales-orders|sales-agreements|agreement-releases)(\/|$)/,
  /^\/v2\/workflows\/(?!templates)/,
  /^\/v2\/(inquiries|cables|container-studies|container-study-results|customer-financial-offers)(\/|$)/,
  /^\/cables\/(search|evaluate)$/,
  /^\/cables\/[^/]+\/tds(\.pdf)?$/,
  /^\/master\/(cables|drums)(\/|$)/,
  /^\/commercial\/clarifications(\/|$)/,
  /^\/technical-office\/(requests|approved-custom-cables)(\/|$)/,
  /^\/custom-cable-requests\/inquiry\/[^/]+\/(status|revision-diff)$/,
  /^\/custom-cable-requests\/[^/]+\/customer[_-][^/]+$/,
  /^\/inquiry-lifecycle\/[^/]+$/,
  /^\/ai\/assistant$/,
];

export interface StaffRule {
  path: RegExp;
  /** 'write': only requests that change something; 'read': only the others; absent: both. */
  on?: 'read' | 'write';
  roles: readonly string[];
  /** Said to the person who is refused. */
  message: string;
  /** Finance, the report viewer and the auditor may change something here too, when they are in `roles`. Everywhere else they only read. */
  readersMayWrite?: true;
}

const COST_MESSAGE = 'Costs and material prices are for Costing.';
const MATERIALS_MESSAGE = 'The materials of a cable are for the Technical Office and Costing.';
const SALES_MESSAGE = 'This page is for Sales.';

/** First match decides. Keep the narrow paths above the wide ones. */
export const STAFF_RULES: readonly StaffRule[] = [
  // The mail that went out holds other departments' offers and orders. No page of the app reads it.
  { path: /^\/notifications\/emails(\/|$)/, roles: NOBODY, message: 'The outgoing mail is for the administrator.' },
  { path: /^\/(auth|notifications|live|org\/me|admin\/platform\/ui-pilot-r13)(\/|$)/, roles: [...QUOTATION_PATH, ...FINANCE, ...MANAGEMENT], message: 'Your role cannot do this.', readersMayWrite: true },

  // Order Release: Sales checks the PO, Finance releases, Planning releases to production.
  { path: /^\/order-release\/audit$/, roles: [...COSTING, 'AUDITOR'], message: 'Your role cannot view the audit trail.' },
  { path: /^\/order-release(\/|$)/, roles: [...SALES, ...FINANCE, ...PLANNING], message: 'Order Release is for Sales, Finance and Planning.', readersMayWrite: true },
  { path: /^\/logistics(\/|$)/, roles: PLANNING, message: 'Logistics is for Planning.' },
  { path: /^\/crm\/finance(\/|$)/, on: 'read', roles: [...SALES, ...FINANCE], message: 'Your role cannot view customer finance data.' },
  { path: /^\/crm\/finance(\/|$)/, roles: FINANCE, message: 'Finance enters customer finance data.', readersMayWrite: true },

  // Costs and material prices.
  { path: /^\/costing(\/|$)/, roles: COSTING, message: COST_MESSAGE },
  { path: /^\/quotations\/[^/]+\/costing$/, roles: [...SALES, ...COSTING], message: COST_MESSAGE },
  { path: /^\/(v2\/)?inquiries\/[^/]+\/lines\/[^/]+\/costing(-runs)?(\/|$)/, roles: [...SALES, ...COSTING], message: COST_MESSAGE },
  { path: /^\/v2\/inquiries\/[^/]+\/lines\/[^/]+\/commercial-pricing\/preview$/, roles: COSTING, message: COST_MESSAGE },
  { path: /^\/v2\/inquiries\/[^/]+\/engineering-status$/, roles: TECHNICAL_OFFICE, message: 'The Technical Office moves a request through its own steps.' },
  { path: /^\/master\/(raw-material-prices(-export)?|raw-material-price-readiness)(\/|$)/, roles: [...COSTING, ...PROCUREMENT], message: COST_MESSAGE },
  { path: /^\/master\/export\/raw-material-prices$/, roles: [...COSTING, ...PROCUREMENT], message: COST_MESSAGE },
  { path: /^\/master\/export\/(raw-materials|cable-boms)$/, roles: [...TECHNICAL_OFFICE, ...COSTING, ...PROCUREMENT], message: MATERIALS_MESSAGE },
  { path: /^\/master\/market-metals(\/|$)/, roles: COSTING, message: COST_MESSAGE },
  { path: /^\/master\/raw-materials\/[^/]+\/prices$/, roles: [...COSTING, ...PROCUREMENT], message: COST_MESSAGE },

  // What a cable is made of.
  { path: /^\/master\/(raw-materials|boms|bom-[^/]+|readiness|quality|engineering-mappings(-export)?|costing-readiness|keys|uniqueness|sot-status)(\/|$)/, roles: [...TECHNICAL_OFFICE, ...COSTING, ...PROCUREMENT], message: MATERIALS_MESSAGE },
  { path: /^\/cable-versions(\/|$)/, roles: [...TECHNICAL_OFFICE, ...COSTING, ...PROCUREMENT, ...SALES], message: MATERIALS_MESSAGE },

  // Sales' own work. The Finance manager reads offers and orders to release and collect them.
  { path: /^\/crm\/(settings|quotas)$/, on: 'write', roles: SALES_MANAGER, message: 'A Sales manager changes the CRM settings and targets.' },
  { path: /^\/(crm|customer-service|sales-workbench|rfq-intake|commercial\/clarifications)(\/|$)/, roles: SALES, message: SALES_MESSAGE },
  { path: /^\/sales-orders\/(by-inquiry\/[^/]+|[^/]+\/revisions)$/, on: 'read', roles: [...SALES, ...PLANNING, ...FINANCE], message: 'Sales orders are for Sales, Planning and Finance.' },
  // A direct order carries the price it is typed with and no approval step, so it is the Sales manager's.
  { path: /^\/sales-orders\/direct-mts$/, roles: SALES_MANAGER, message: 'A direct order sets its own price, so a Sales manager makes it.' },
  { path: /^\/(quotations|sales-orders|sales-agreements|agreement-releases|commercial-commitments)(\/|$)/, roles: [...SALES, ...FINANCE_MANAGER], message: SALES_MESSAGE },
  { path: /^\/inquiries\/[^/]+\/technical-office-requests$/, roles: [...SALES, ...TECHNICAL_OFFICE], message: SALES_MESSAGE },

  // The quotation on its way through the departments.
  { path: /^\/custom-cable-requests\/inquiry\/[^/]+\/attach-tds$/, roles: [...SALES, ...TECHNICAL_OFFICE], message: 'The Technical Office and Sales attach a TDS.' },
  { path: /^\/custom-cable-requests\/[^/]+\/customer-messages$/, roles: [...SALES, ...TECHNICAL_OFFICE], message: 'The Technical Office and Sales write to the customer.' },
  { path: /^\/(custom-cable-requests|quotation-flow)(\/|$)/, roles: QUOTATION_PATH, message: 'Your role does not take part in the quotation path.' },
  { path: /^\/inquiry-lifecycle(\/|$)/, roles: [...QUOTATION_PATH, ...FINANCE], message: 'Your role does not take part in the quotation path.' },
  { path: /^\/(technical-office\/delegations|org\/team-engineers)(\/|$)/, roles: TECHNICAL_OFFICE, message: 'This page is for the Technical Office.' },

  // Numbers of the whole company, and the platform's own pages.
  { path: /^\/admin\/platform\/dashboard\/(kpis|overview)$/, roles: MANAGEMENT, message: 'The whole-company numbers are for management.' },
  { path: /^\/admin\/platform\/reports(\/|$)/, roles: [...COSTING, ...MANAGEMENT], message: 'Reports are for management.' },
  { path: /^\/v2\/workflows\/templates(\/|$)/, roles: NOBODY, message: 'Workflow templates are for the administrator.' },
  { path: /^\/v2\/(audit|security)(\/|$)/, roles: ['AUDITOR'], message: 'This page is for the administrator.' },
  { path: /^\/(v2\/(boundary|modules|data-ownership|master-data-sot|metadata|integrations|ia|number-sequences)|platform|d365|advaris)(\/|$)/, roles: NOBODY, message: 'This page is for the administrator.' },
];

const KNOWN_STAFF_ROLES: ReadonlySet<string> = new Set(INITIAL_ROLES.filter((r) => r.userType === 'internal').map((r) => r.code));

export interface AccessCaller {
  signedIn: boolean;
  userType?: string | null;
  roles: readonly string[];
}

export type AccessAnswer = { allowed: true } | { allowed: false; status: 401 | 403; message: string };

const ALLOWED: AccessAnswer = { allowed: true };

/** The path in one spelling: letter case, a last slash, doubled slashes and %-writing make no other path of it. */
export function normalizeApiPath(path: string): string {
  let clean = path.split(/[?#]/)[0];
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // Not a valid spelling: compared as it was sent.
  }
  return clean.replace(/\/{2,}/g, '/').replace(/\/+$/, '').toLowerCase() || '/';
}

const isWrite = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

/** The administrator, and a person who has only roles made in Administration. Such a role beside a department's own does not open the rest to that department. */
const isOutsideTheTable = (roles: readonly string[]) => roles.includes('SYSTEM_ADMINISTRATOR') || (roles.length > 0 && !roles.some((r) => KNOWN_STAFF_ROLES.has(r)));

/** Costs and margins: Costing works them out, Sales reads those of its own quotations (salesRecordScope.ts). The other departments work without them. */
export function maySeeCosts(roleCodes: readonly string[]): boolean {
  const roles = normalizeRoleCodes(roleCodes);
  return !roles.some((r) => KNOWN_STAFF_ROLES.has(r)) || isOutsideTheTable(roles) || roles.some((r) => ([...COSTING, ...SALES] as string[]).includes(r));
}

/** What a Sales manager does and a representative does not: the CRM's settings and targets, and a direct order, which sets its own price. */
export function isSalesManagement(roleCodes: readonly string[]): boolean {
  const roles = normalizeRoleCodes(roleCodes);
  return isOutsideTheTable(roles) || roles.includes(SALES_MANAGER[0]);
}

/** Costing works with the price of a material and Procurement answers it; the Technical Office works with the material without its price. */
export function maySeeMaterialPrices(roleCodes: readonly string[]): boolean {
  const roles = normalizeRoleCodes(roleCodes);
  return isOutsideTheTable(roles) || roles.some((r) => ([...COSTING, ...PROCUREMENT] as string[]).includes(r));
}

export function isOpenPath(path: string): boolean {
  const clean = normalizeApiPath(path);
  return OPEN_PATHS.some((p) => p.test(clean));
}

/** `path` is the path under /api, for example /inquiries/abc. */
export function decideAccess(caller: AccessCaller, method: string, path: string): AccessAnswer {
  const clean = normalizeApiPath(path);
  if (OPEN_PATHS.some((p) => p.test(clean))) return ALLOWED;
  if (!caller.signedIn) return { allowed: false, status: 401, message: 'Sign in is required.' };
  if (caller.userType !== 'internal') {
    // An account whose type is not known is held to the customer's rule.
    return CUSTOMER_PATHS.some((p) => p.test(clean)) ? ALLOWED : { allowed: false, status: 403, message: 'This page is not part of the customer portal.' };
  }
  const roles = normalizeRoleCodes(caller.roles);
  if (isOutsideTheTable(roles)) return ALLOWED;
  const write = isWrite(method);
  const has = (allowed: readonly string[]) => allowed.some((r) => roles.includes(r));
  const rule = STAFF_RULES.find((r) => (!r.on || (r.on === 'write') === write) && r.path.test(clean));
  if (rule && !has(rule.roles)) return { allowed: false, status: 403, message: rule.message };
  if (write && !has(QUOTATION_PATH) && !rule?.readersMayWrite) return { allowed: false, status: 403, message: 'Your role can view this but not change it.' };
  return ALLOWED;
}
