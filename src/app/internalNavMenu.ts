import type { InternalPortalTab, ModulePermissions } from '../types';
import { isInternalTabAllowed, isV2PlatformAllowed, type InternalNavTab } from '../domain/internalNavPolicy';
import { isInternalNavItemHidden } from '../domain/technicalOfficeHiddenModules';
import { flowActorRoles, type FlowActorRoles } from '../domain/quotationFlow';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab, isInternalNewInquiryPath, normalizeAppPath } from './shellRoutes';
import { salesViewSearch, salesWorkspaceRoute } from './salesWorkspaceRoute';
import { MY_ORDERS_LABEL, MY_QUOTATIONS_LABEL, isSalesStaff } from '../domain/salesQuotationPage';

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
  /** What a Sales representative or Sales manager reads instead of the label. */
  salesLabel?: string;
  /** Who may open the page (besides the role's menu). */
  allowed: (ctx: { has: (key: keyof ModulePermissions) => boolean; flow: FlowActorRoles }) => boolean;
}

const SALES_QUOTATIONS = internalPathForTab('sales_quotations');
const TECHNICAL_OFFICE = internalPathForTab('technical_office');

/** The Technical Office manager (not the administrator, who keeps the one Technical Office entry): his Incoming page (R3). */
const isTechnicalOfficeManagerMenu = (flow: FlowActorRoles) => flow.technicalOfficeManager && !flow.admin;

const ENTRIES: readonly MenuEntry[] = [
  // R5: one home page per user (/internal): the role's own work first, the company overview under it.
  { key: 'overview', tab: 'overview', label: 'Home', group: 'Overview', icon: 'dashboard', allowed: () => true },
  { key: 'technical_office', tab: 'technical_office', label: 'Technical Office', group: 'Engineering', icon: 'technical_office', allowed: ({ has, flow }) => !isTechnicalOfficeManagerMenu(flow) && has('technicalOffice') },
  {
    key: 'to_incoming',
    tab: 'technical_office',
    path: `${TECHNICAL_OFFICE}?tab=incoming`,
    label: 'Incoming',
    group: 'Engineering',
    icon: 'technical_office',
    allowed: ({ has, flow }) => isTechnicalOfficeManagerMenu(flow) && has('technicalOffice'),
  },
  // Sales: one list of quotations (with where each one is now), customer requests, and one New Quotation entry.
  { key: 'quotations', tab: 'sales_quotations', path: `${SALES_QUOTATIONS}${salesViewSearch('quotations')}`, label: 'Quotations', salesLabel: MY_QUOTATIONS_LABEL, group: 'Commercial', icon: 'quotations', allowed: ({ has }) => has('salesQuotations') },
  { key: 'customer_requests', tab: 'sales_quotations', path: `${SALES_QUOTATIONS}${salesViewSearch('requests')}`, label: 'Customer requests', group: 'Commercial', icon: 'customer_requests', allowed: ({ has }) => has('salesQuotations') },
  { key: 'new_inquiry', tab: 'sales_quotations', path: INTERNAL_NEW_INQUIRY_PATH, label: 'New Quotation', group: 'Commercial', icon: 'new_quotation', allowed: ({ has }) => has('salesQuotations') },
  { key: 'costing_pricing', tab: 'costing_pricing', label: 'Costing Configuration', group: 'Commercial', icon: 'costing', allowed: ({ has }) => has('costingPricing') },
  { key: 'crm', tab: 'crm', label: 'CRM', group: 'Commercial', icon: 'crm', allowed: ({ has }) => has('salesQuotations') },
  { key: 'customer_service', tab: 'customer_service', label: 'Customer Service Desk', group: 'Commercial', icon: 'customer_service', allowed: ({ has }) => has('salesQuotations') },
  { key: 'sales_orders', tab: 'sales_orders', label: 'Sales Orders', salesLabel: MY_ORDERS_LABEL, group: 'Commercial', icon: 'sales_orders', badge: 'sales_orders', allowed: ({ has }) => has('salesQuotations') },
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
  ).map(({ allowed: _allowed, salesLabel, ...e }) => ({ ...e, label: (isSalesStaff({ roles }) && salesLabel) || e.label, path: e.path || internalPathForTab(e.tab) }));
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
  // The manager's Technical Office page is Incoming; the pages under it (a quotation, a VIP request) are opened from it.
  if (item.key === 'to_incoming') return path === TECHNICAL_OFFICE || path.startsWith(`${TECHNICAL_OFFICE}/`);
  const base = item.path.split('?')[0];
  if (base === '/internal') return path === '/internal';
  return path === base || path.startsWith(`${base}/`);
}

