import type { InternalPortalTab, ModulePermissions } from '../types';
import { isInternalTabAllowed, isV2PlatformAllowed, type InternalNavTab } from '../domain/internalNavPolicy';
import { isInternalNavItemHidden } from '../domain/technicalOfficeHiddenModules';
import { flowActorRoles, type FlowActorRoles } from '../domain/quotationFlow';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab, isInternalNewInquiryPath, normalizeAppPath } from './shellRoutes';
import { salesViewSearch, salesWorkspaceRoute } from './salesWorkspaceRoute';

/**
 * The internal sidebar menu (pure): which entries a user sees, where each goes and when it is active.
 * An entry shows when the role's menu (internalNavPolicy) includes its page AND the user holds its permission.
 */

export type InternalMenuIcon =
  | 'dashboard'
  | 'company_overview'
  | 'technical_office'
  | 'quotations'
  | 'customer_requests'
  | 'new_quotation'
  | 'costing'
  | 'crm'
  | 'customer_service'
  | 'sales_orders'
  | 'procurement'
  | 'planning'
  | 'order_release'
  | 'logistics'
  | 'master_data'
  | 'audit_trail'
  | 'administration'
  | 'v2';

export interface InternalMenuItem {
  key: string;
  tab: InternalPortalTab;
  label: string;
  group: string;
  path: string;
  icon: InternalMenuIcon;
  /** The Sales Orders entry carries the open-orders count. */
  badge?: 'sales_orders';
}

interface MenuEntry extends Omit<InternalMenuItem, 'path'> {
  path?: string;
  /** Who may open the page (besides the role's menu). */
  allowed: (ctx: { has: (key: keyof ModulePermissions) => boolean; flow: FlowActorRoles }) => boolean;
}

const SALES_QUOTATIONS = internalPathForTab('sales_quotations');

const ENTRIES: readonly MenuEntry[] = [
  // Sales has its own dashboard (its "Dashboard"); /internal is then its "Company overview" (see internalMenuItems).
  { key: 'sales_dashboard', tab: 'sales_dashboard', label: 'Dashboard', group: 'Overview', icon: 'dashboard', allowed: ({ has, flow }) => flow.sales && has('salesQuotations') },
  { key: 'overview', tab: 'overview', label: 'Dashboard', group: 'Overview', icon: 'dashboard', allowed: () => true },
  { key: 'technical_office', tab: 'technical_office', label: 'Technical Office', group: 'Engineering', icon: 'technical_office', allowed: ({ has }) => has('technicalOffice') },
  // Sales: one list of quotations (with where each one is now), customer requests, and one New Quotation entry.
  { key: 'quotations', tab: 'sales_quotations', path: `${SALES_QUOTATIONS}${salesViewSearch('quotations')}`, label: 'Quotations', group: 'Commercial', icon: 'quotations', allowed: ({ has }) => has('salesQuotations') },
  { key: 'customer_requests', tab: 'sales_quotations', path: `${SALES_QUOTATIONS}${salesViewSearch('requests')}`, label: 'Customer requests', group: 'Commercial', icon: 'customer_requests', allowed: ({ has }) => has('salesQuotations') },
  { key: 'new_inquiry', tab: 'sales_quotations', path: INTERNAL_NEW_INQUIRY_PATH, label: 'New Quotation', group: 'Commercial', icon: 'new_quotation', allowed: ({ has }) => has('salesQuotations') },
  { key: 'costing_pricing', tab: 'costing_pricing', label: 'Costing Configuration', group: 'Commercial', icon: 'costing', allowed: ({ has }) => has('costingPricing') },
  { key: 'crm', tab: 'crm', label: 'CRM', group: 'Commercial', icon: 'crm', allowed: ({ has }) => has('salesQuotations') },
  { key: 'customer_service', tab: 'customer_service', label: 'Customer Service Desk', group: 'Commercial', icon: 'customer_service', allowed: ({ has }) => has('salesQuotations') },
  { key: 'sales_orders', tab: 'sales_orders', label: 'Sales Orders', group: 'Commercial', icon: 'sales_orders', badge: 'sales_orders', allowed: ({ has }) => has('salesQuotations') },
  { key: 'procurement_box', tab: 'procurement_box', label: 'Procurement', group: 'Departments', icon: 'procurement', allowed: ({ flow }) => flow.procurement },
  { key: 'planning_box', tab: 'planning_box', label: 'Planning', group: 'Departments', icon: 'planning', allowed: ({ flow }) => flow.planning },
  {
    key: 'order_release',
    tab: 'order_release',
    label: 'Order Release',
    group: 'Operations',
    icon: 'order_release',
    allowed: ({ has }) => has('salesQuotations') || has('financeCollections') || has('ordersProduction'),
  },
  { key: 'shipments_logistics', tab: 'shipments_logistics', label: 'Logistics & Dispatch', group: 'Operations', icon: 'logistics', allowed: ({ has }) => has('ordersProduction') },
  { key: 'master_data', tab: 'master_data', label: 'Master Data', group: 'Administration', icon: 'master_data', allowed: ({ has }) => has('masterData') },
  {
    key: 'audit_trail',
    tab: 'audit_trail',
    label: 'Audit Trail',
    group: 'Administration',
    icon: 'audit_trail',
    allowed: ({ has }) => has('userManagement') || has('financeCollections') || has('reportsAnalytics') || has('costingPricing'),
  },
  { key: 'user_management', tab: 'user_management', label: 'Administration', group: 'Administration', icon: 'administration', allowed: ({ has }) => has('userManagement') },
];

/** The menu entries this user sees, in order. */
export function internalMenuItems(roles: readonly string[], has: (key: keyof ModulePermissions) => boolean): InternalMenuItem[] {
  const flow = flowActorRoles({ roles });
  const items = ENTRIES.filter(
    (e) => !isInternalNavItemHidden(e.tab, roles) && isInternalTabAllowed(e.tab as InternalNavTab, roles) && e.allowed({ has, flow })
  ).map(({ allowed: _allowed, ...e }) => ({ ...e, path: e.path || internalPathForTab(e.tab) }));
  // Two dashboards in one menu: the user's own keeps "Dashboard" and /internal reads "Company overview".
  // The administrator's menu keeps "Dashboard" for the overview and names the Sales one.
  const salesAt = items.findIndex((i) => i.key === 'sales_dashboard');
  if (salesAt >= 0) {
    if (flow.admin) {
      const [sales] = items.splice(salesAt, 1);
      const overviewAt = items.findIndex((i) => i.key === 'overview');
      items.splice(overviewAt + 1, 0, { ...sales, label: 'Sales dashboard' });
    } else {
      for (const item of items) if (item.key === 'overview') Object.assign(item, { label: 'Company overview', icon: 'company_overview' });
    }
  }
  if (isV2PlatformAllowed(roles)) {
    items.push({ key: 'v2', tab: 'overview', label: 'V2 Platform', group: 'Administration', icon: 'v2', path: '/v2' });
  }
  return items;
}


/** True when the entry is the page now open (the Sales entries share one page and differ by ?tab=). */
export function isInternalMenuItemActive(item: InternalMenuItem, pathname: string, search: string): boolean {
  const path = normalizeAppPath(pathname);
  if (item.key === 'new_inquiry') return isInternalNewInquiryPath(path);
  if (item.key === 'quotations' || item.key === 'customer_requests') {
    if (path !== SALES_QUOTATIONS) return false;
    // The same rule the page uses to pick its view, so old links highlight the entry they open.
    const onRequests = salesWorkspaceRoute(search).view === 'requests';
    return item.key === 'customer_requests' ? onRequests : !onRequests;
  }
  const base = item.path.split('?')[0];
  if (base === '/internal') return path === '/internal';
  return path === base || path.startsWith(`${base}/`);
}
