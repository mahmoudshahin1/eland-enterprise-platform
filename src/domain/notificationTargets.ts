/**
 * Where each notification opens (pure, shared by the server and the browser).
 *
 * Every notification is about one record: a quotation (one version of a Sales quotation or a customer
 * inquiry), a Technical Office / custom cable request, or a sales order. The server stores the record's
 * page as the notification's `link`; for rows stored without one (older rows, or callers that pass none),
 * the same rules rebuild the page from the stored event code and entity.
 */

import { isInternalTabAllowed, type InternalNavTab } from './internalNavPolicy';

export type NotificationPortal = 'internal' | 'customer';

/** The department an event is addressed to. `viewer` means the recipient's own role decides. */
export type NotificationDepartment = 'technical_office' | 'costing' | 'sales' | 'orders' | 'procurement' | 'planning' | 'admin' | 'customer' | 'viewer';

const enc = encodeURIComponent;

/** The pages a notification can open. Each one shows a single record. */
export const notificationPaths = {
  /** Technical Office page of one Sales quotation version. */
  toQuotation: (inquiryId: string) => `/internal/technical-office/quotations/${enc(inquiryId)}`,
  /** Technical Office request detail (TCR / custom cable request). */
  toRequest: (requestId: string) => `/internal/technical-office/requests/${enc(requestId)}`,
  /** VIP Custom Cables build page: every cable of the request's inquiry. */
  vipBuildForRequest: (requestId: string) => `/internal/technical-office/vip-cables/request:${enc(requestId)}`,
  /** VIP Custom Cables list: where cables are built and matched against the cable library (Rematch). */
  vipCables: () => '/internal/technical-office/vip-cables',
  /** VIP Custom Cables build page of one inquiry. */
  vipBuildForInquiry: (inquiryId: string) => `/internal/technical-office/vip-cables/${enc(inquiryId)}`,
  /** Sales: the quotation itself (that version) in Inquiries & Quotes. */
  salesQuotation: (inquiryId: string) => `/internal/quotations?inquiry=${enc(inquiryId)}`,
  /** Sales: one request focused in the Sales workbench. */
  salesRequest: (requestId: string) => `/internal/quotations?request=${enc(requestId)}`,
  costingQuotation: (inquiryId: string) => `/internal/costing?tab=quotation_box&inquiry=${enc(inquiryId)}`,
  /** The raw material prices, where a waiting one is approved whatever the stage of its quotation. */
  costingMaterialPrices: () => '/internal/costing?tab=raw_material_prices&approval=SUBMITTED',
  costingRequest: (requestId: string) => `/internal/costing?request=${enc(requestId)}`,
  /** Costing: the custom cable queue opened on the inquiry's request (for rows that stored only the inquiry). */
  costingInquiry: (inquiryId: string) => `/internal/costing?inquiry=${enc(inquiryId)}`,
  /** Procurement: the open price requests from Costing, on top of its box. */
  procurementPrices: () => '/internal/procurement#price-requests',
  departmentBox: (box: 'procurement' | 'planning', inquiryId: string) => `/internal/${box}?inquiry=${enc(inquiryId)}`,
  orderRelease: (salesOrderId: string) => `/internal/order-release?order=${enc(salesOrderId)}`,
  customerInquiry: (inquiryId: string) => `/customer/inquiries/${enc(inquiryId)}`,
  customerCableRequest: (requestId: string) => `/customer/cable-requests?request=${enc(requestId)}`,
  /** Customer Sales orders page with that order selected (optionally on its Production tab). */
  customerOrder: (salesOrderId: string, tab?: 'prod') => `/customer/sales-orders?order=${enc(salesOrderId)}${tab ? `&tab=${tab}` : ''}`,
} as const;

/** Prefix families: `QUOTATION_FLOW_<step>` (Technical Office path) and `ORDER_RELEASE_<handoff>`. */
export const QUOTATION_FLOW_EVENT_PREFIX = 'QUOTATION_FLOW_';
export const ORDER_RELEASE_EVENT_PREFIX = 'ORDER_RELEASE_';

/**
 * Every event code the server stores on a notification, with the department it is addressed to.
 * The notification-type walk test goes through this list, so a new event code must be added here.
 */
export const NOTIFICATION_EVENT_DEPARTMENT: Readonly<Record<string, NotificationDepartment>> = {
  // Custom cable / TCR hand-offs (workflowNotificationPlan)
  CUSTOMER_TO_TO: 'technical_office',
  TO_ASSIGNED_TO_ENGINEER: 'technical_office',
  TO_REASSIGNED_FROM_ENGINEER: 'technical_office',
  TO_SUBMITTED_FOR_APPROVAL: 'technical_office',
  TO_RETURNED_TO_ENGINEER: 'technical_office',
  COSTING_RETURNED_TO_TO: 'technical_office',
  SALES_RETURNED_TO_TO: 'technical_office',
  CUSTOMER_TCR_MESSAGE: 'technical_office',
  C2_BATCH_PROMOTED: 'technical_office',
  STANDARD_TO_REQUIRED: 'technical_office',
  TO_TO_COSTING: 'costing',
  COSTING_TO_COSTING_APPROVAL: 'costing',
  COSTING_APPROVAL_RETURNED: 'costing',
  SALES_RETURNED_TO_COSTING: 'costing',
  VIP_AUTO_COST_FALLBACK: 'costing',
  // R13-14.5: a price typed in a quotation waits for a Costing manager.
  RAW_MATERIAL_PRICE_PENDING: 'costing',
  CUSTOMER_TO_SALES: 'sales',
  CUSTOMER_ACCEPTED_TO_SALES: 'sales',
  CUSTOMER_APPROVED_TO_SALES: 'sales',
  CUSTOMER_TO_TO_SALES_OWNER: 'sales',
  COSTING_TO_SALES: 'sales',
  VIP_AUTO_COSTED_TO_SALES: 'sales',
  SALES_ASSIGNED: 'sales',
  // Change owner on a Sales quotation: the new owner, and the earlier one.
  SALES_OWNER_ASSIGNED: 'sales',
  SALES_OWNER_REMOVED: 'sales',
  // Take ownership: the region's Sales managers hear who took an unowned quotation.
  SALES_OWNER_TAKEN: 'sales',
  SALES_RELEASED: 'sales',
  SALES_WON: 'sales',
  SALES_LOST: 'sales',
  CUSTOMER_CANCELLED_INQUIRY: 'sales',
  CUSTOMER_CANCEL_REQUESTED: 'sales',
  // Standard workflow and commercial events
  INQUIRY_SUBMITTED: 'sales',
  COMMERCIAL_ORDER_SUBMITTED_TO_SALES: 'sales',
  STANDARD_QUOTATION_DRAFT_CREATED: 'sales',
  STANDARD_QUOTATION_RETURNED: 'sales',
  STANDARD_QUOTATION_ISSUED: 'customer',
  QUOTATION_COMMERCIALLY_APPROVED: 'customer',
  COMMERCIAL_ORDER_APPROVED: 'customer',
  QUOTATION_ISSUED: 'customer',
  QUOTATION_GENERATED: 'customer',
  INQUIRY_ACCEPTED: 'customer',
  SALES_TO_CUSTOMER: 'customer',
  TO_REJECTED: 'customer',
  STAFF_TCR_REPLY: 'customer',
  SALES_ORDER_CREATED: 'customer',
  SALES_ORDER_DOCUMENT_APPROVED: 'customer',
  SALES_CANCEL_REQUEST_CONFIRMED: 'customer',
  SALES_CANCEL_REQUEST_DECLINED: 'customer',
  ORDER_RELEASED_CUSTOMER: 'customer',
  AGREEMENT_RELEASED: 'orders',
  WORKFLOW_EMERGENCY_PUBLICATION: 'admin',
  // Technical Office path for Sales quotations: one event per step, heard by several departments.
  QUOTATION_FLOW_SEND_TO_TECHNICAL_OFFICE: 'viewer',
  QUOTATION_FLOW_SEND_TO_COSTING: 'costing',
  QUOTATION_FLOW_COSTING_REPLY: 'sales',
  QUOTATION_FLOW_ASSIGN: 'technical_office',
  QUOTATION_FLOW_DELEGATE: 'technical_office',
  QUOTATION_FLOW_HOLD: 'viewer',
  QUOTATION_FLOW_SEND_TO_PROCUREMENT: 'viewer',
  QUOTATION_FLOW_PROCUREMENT_REPLY: 'technical_office',
  QUOTATION_FLOW_RETURN_TO_SALES: 'sales',
  QUOTATION_FLOW_REJECT: 'viewer',
  QUOTATION_FLOW_RELEASE: 'viewer',
  QUOTATION_FLOW_COSTING_COMPLETE: 'sales',
  QUOTATION_FLOW_RETURN_TO_BOX: 'technical_office',
  QUOTATION_FLOW_NEW_VERSION: 'viewer',
  // R13-5 Urgent: the request goes to the region's Sales Managers, the answer to the Sales owner (and, on approval, the Technical Office).
  QUOTATION_URGENT_REQUESTED: 'sales',
  QUOTATION_URGENT_APPROVED: 'viewer',
  QUOTATION_URGENT_REJECTED: 'sales',
  // R13 step 6L: told to four departments with one event code; the notice carries the department's own page as its link.
  QUOTATION_LATE: 'viewer',
  ORDER_RELEASE_PO_VALIDATED: 'orders',
  ORDER_RELEASE_FINANCE_RELEASED: 'orders',
  ORDER_RELEASE_RELEASED_TO_PRODUCTION: 'orders',
  ORDER_RELEASE_RETURNED: 'orders',
};

/** Technical Office events addressed to one engineer: they open the VIP build page, where the cable is built. */
const ENGINEER_BUILD_EVENTS = new Set(['TO_ASSIGNED_TO_ENGINEER', 'TO_RETURNED_TO_ENGINEER']);

export interface NotificationRecordInput {
  eventCode?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}

export function notificationDepartment(eventCode: string | null | undefined): NotificationDepartment | null {
  const code = (eventCode || '').trim();
  if (!code) return null;
  if (NOTIFICATION_EVENT_DEPARTMENT[code]) return NOTIFICATION_EVENT_DEPARTMENT[code];
  if (code.startsWith(QUOTATION_FLOW_EVENT_PREFIX)) return 'viewer';
  if (code.startsWith(ORDER_RELEASE_EVENT_PREFIX)) return 'orders';
  return null;
}

type EntityKind = 'inquiry' | 'request' | 'order' | 'other';

function entityKind(entityType: string | null | undefined): EntityKind {
  const t = (entityType || '').replace(/[^a-z]/gi, '').toLowerCase();
  // Older rows stored only the inquiry id, without an entity type.
  if (t === '' || t === 'commercialinquiry' || t === 'inquiry') return 'inquiry';
  if (t === 'technicalofficerequest' || t === 'customcablerequest') return 'request';
  if (t === 'epcsalesorder' || t === 'salesorder') return 'order';
  return 'other';
}

/** The department a viewer works in, for events heard by several departments (Technical Office path steps). */
export function viewerDepartment(roles: readonly string[] | null | undefined): NotificationDepartment {
  const set = new Set((roles || []).map((r) => String(r || '').toUpperCase()));
  if ([...set].some((r) => r.startsWith('TECHNICAL_OFFICE'))) return 'technical_office';
  if ([...set].some((r) => r.startsWith('COSTING'))) return 'costing';
  if ([...set].some((r) => r.startsWith('PROCUREMENT'))) return 'procurement';
  if ([...set].some((r) => r.startsWith('PLANNING'))) return 'planning';
  return 'sales';
}

function internalInquiryPath(department: NotificationDepartment, eventCode: string, inquiryId: string): string {
  // A late notice (R13 step 6L) is about a quotation on the path, like a step: it opens the department's own page for it.
  const flowStep = eventCode.startsWith(QUOTATION_FLOW_EVENT_PREFIX) || eventCode === 'QUOTATION_LATE';
  switch (department) {
    case 'technical_office':
      // A Sales quotation on the Technical Office path has its own TO page; a customer (VIP) inquiry's cables are built on its build page.
      return flowStep ? notificationPaths.toQuotation(inquiryId) : notificationPaths.vipBuildForInquiry(inquiryId);
    case 'costing':
      return flowStep ? notificationPaths.costingQuotation(inquiryId) : notificationPaths.costingInquiry(inquiryId);
    case 'procurement':
    case 'planning':
      return notificationPaths.departmentBox(department, inquiryId);
    default:
      return notificationPaths.salesQuotation(inquiryId);
  }
}

function internalRequestPath(department: NotificationDepartment, eventCode: string, requestId: string): string {
  switch (department) {
    case 'costing':
      return notificationPaths.costingRequest(requestId);
    case 'sales':
      return notificationPaths.salesRequest(requestId);
    default:
      return ENGINEER_BUILD_EVENTS.has(eventCode) ? notificationPaths.vipBuildForRequest(requestId) : notificationPaths.toRequest(requestId);
  }
}

/** The menu entry each department's pages live under (a viewer without it cannot open them). */
const DEPARTMENT_TAB: Record<NotificationDepartment, InternalNavTab> = {
  technical_office: 'technical_office',
  costing: 'costing_pricing',
  sales: 'sales_quotations',
  orders: 'order_release',
  procurement: 'procurement_box',
  planning: 'planning_box',
  admin: 'user_management',
  customer: 'sales_quotations',
  viewer: 'sales_quotations',
};

const DEPARTMENT_HOME: Record<NotificationDepartment, string> = {
  technical_office: '/internal/technical-office',
  costing: '/internal/costing',
  sales: '/internal/quotations',
  orders: '/internal/order-release',
  procurement: '/internal/procurement',
  planning: '/internal/planning',
  admin: '/internal/administration?tab=workflows',
  customer: '/internal/quotations',
  viewer: '/internal/quotations',
};

/**
 * The record page for a notification stored without a link (or with an unusable one).
 * `viewerRoles` decides between departments when one event is heard by several (Technical Office path steps).
 * Returns null only when nothing identifies a page.
 */
export function notificationRecordPath(
  input: NotificationRecordInput,
  portal: NotificationPortal,
  viewerRoles: readonly string[] = []
): string | null {
  const eventCode = (input.eventCode || '').trim();
  const entityId = (input.entityId || '').trim();
  const kind = entityKind(input.entityType);

  if (portal === 'customer') {
    if (eventCode === 'STAFF_TCR_REPLY' || kind === 'request') return entityId ? notificationPaths.customerCableRequest(entityId) : '/customer/cable-requests';
    if (kind === 'order') return entityId ? notificationPaths.customerOrder(entityId, eventCode === 'ORDER_RELEASED_CUSTOMER' ? 'prod' : undefined) : '/customer/sales-orders';
    if (kind === 'inquiry' && entityId) return notificationPaths.customerInquiry(entityId);
    return eventCode ? '/customer/inquiries' : null;
  }

  if (eventCode === 'C2_BATCH_PROMOTED') return notificationPaths.vipCables();
  if (eventCode === 'WORKFLOW_EMERGENCY_PUBLICATION') return DEPARTMENT_HOME.admin;

  const declared = notificationDepartment(eventCode);
  const byViewer = declared === 'viewer' || declared === 'customer' || declared === null;
  const hasViewer = viewerRoles.some(Boolean);
  let department: NotificationDepartment = !byViewer
    ? declared
    : hasViewer
      ? viewerDepartment(viewerRoles)
      : kind === 'request'
        ? 'technical_office'
        : 'sales';
  // The addressed department's page is not in this viewer's menu (an event several departments hear about):
  // open the record in the viewer's own department instead of a page that would send them home.
  if (hasViewer && !isInternalTabAllowed(DEPARTMENT_TAB[department], viewerRoles)) department = viewerDepartment(viewerRoles);

  if (kind === 'order') return entityId ? notificationPaths.orderRelease(entityId) : DEPARTMENT_HOME.orders;
  if (kind === 'request' && entityId) return internalRequestPath(department, eventCode, entityId);
  if (kind === 'inquiry' && entityId) return internalInquiryPath(department, eventCode, entityId);
  if (!eventCode && !entityId) return null;
  return DEPARTMENT_HOME[department];
}
