/**
 * Notification Center presentation rules (pure, no DOM): which department/role badge a notification
 * carries, whether it asks the recipient to act, and the All / Unread / Action required filters.
 */

export type NotificationFilter = 'all' | 'unread' | 'action';

export interface NotificationCenterItem {
  id: string;
  read: boolean;
  eventCode?: string | null;
  link?: string | null;
  entityType?: string | null;
  title?: string;
}

export type NotificationBadge = {
  /** Short department / role label shown as a square chip. */
  label: string;
  tone: 'blue' | 'navy' | 'orange' | 'green' | 'grey';
};

const TECHNICAL_OFFICE = new Set([
  'CUSTOMER_TO_TO',
  'CUSTOMER_TO_TO_SALES_OWNER',
  'TO_ASSIGNED_TO_ENGINEER',
  'TO_REASSIGNED_FROM_ENGINEER',
  'TO_SUBMITTED_FOR_APPROVAL',
  'TO_RETURNED_TO_ENGINEER',
  'COSTING_RETURNED_TO_TO',
  'SALES_RETURNED_TO_TO',
  'STANDARD_TO_REQUIRED',
  'TO_REJECTED',
  'CUSTOMER_TCR_MESSAGE',
  'C2_BATCH_PROMOTED',
]);
const COSTING = new Set([
  'TO_TO_COSTING',
  'COSTING_TO_COSTING_APPROVAL',
  'COSTING_APPROVAL_RETURNED',
  'SALES_RETURNED_TO_COSTING',
  'VIP_AUTO_COST_FALLBACK',
]);
const SALES = new Set([
  'CUSTOMER_TO_SALES',
  'CUSTOMER_ACCEPTED_TO_SALES',
  'CUSTOMER_APPROVED_TO_SALES',
  'COSTING_TO_SALES',
  'VIP_AUTO_COSTED_TO_SALES',
  'SALES_ASSIGNED',
  'SALES_OWNER_ASSIGNED',
  'SALES_OWNER_REMOVED',
  'SALES_OWNER_TAKEN',
  'SALES_RELEASED',
  'SALES_WON',
  'SALES_LOST',
  'CUSTOMER_CANCELLED_INQUIRY',
  'CUSTOMER_CANCEL_REQUESTED',
  'INQUIRY_SUBMITTED',
  'INQUIRY_ACCEPTED',
  'COMMERCIAL_ORDER_SUBMITTED_TO_SALES',
  'QUOTATION_GENERATED',
  'STANDARD_QUOTATION_DRAFT_CREATED',
  'STANDARD_CUSTOMER_DECISION',
  'STANDARD_CLARIFICATION_REQUESTED',
]);
const ORDERS = new Set(['SALES_ORDER_CREATED', 'SALES_ORDER_CREATED_TO_PLANNING', 'SALES_ORDER_CREATED_TO_TECHNICAL_OFFICE', 'SALES_ORDER_AMENDED_TO_PLANNING', 'SALES_ORDER_AMENDMENT_PREPARED', 'SALES_ORDER_DOCUMENT_APPROVED', 'AGREEMENT_RELEASED', 'COMMERCIAL_ORDER_APPROVED']);
const CUSTOMER_FACING = new Set([
  'SALES_TO_CUSTOMER',
  'STAFF_TCR_REPLY',
  'QUOTATION_ISSUED',
  'STANDARD_QUOTATION_ISSUED',
  'STANDARD_QUOTATION_RETURNED',
  'QUOTATION_COMMERCIALLY_APPROVED',
  'SALES_CANCEL_REQUEST_CONFIRMED',
  'SALES_CANCEL_REQUEST_DECLINED',
]);

/** Events that hand work to the recipient (assignment, approval, return, offer to decide). */
const ACTION_EVENTS = new Set([
  'CUSTOMER_TO_TO',
  'TO_ASSIGNED_TO_ENGINEER',
  'TO_SUBMITTED_FOR_APPROVAL',
  'TO_RETURNED_TO_ENGINEER',
  'COSTING_RETURNED_TO_TO',
  'SALES_RETURNED_TO_TO',
  'STANDARD_TO_REQUIRED',
  'CUSTOMER_TCR_MESSAGE',
  'TO_TO_COSTING',
  'COSTING_TO_COSTING_APPROVAL',
  'COSTING_APPROVAL_RETURNED',
  'SALES_RETURNED_TO_COSTING',
  'VIP_AUTO_COST_FALLBACK',
  'CUSTOMER_TO_SALES',
  'CUSTOMER_ACCEPTED_TO_SALES',
  'CUSTOMER_APPROVED_TO_SALES',
  'COSTING_TO_SALES',
  'VIP_AUTO_COSTED_TO_SALES',
  'SALES_ASSIGNED',
  'SALES_OWNER_ASSIGNED',
  // The customer asked to cancel after the order: Sales confirms or declines.
  'CUSTOMER_CANCEL_REQUESTED',
  'INQUIRY_SUBMITTED',
  'INQUIRY_ACCEPTED',
  'COMMERCIAL_ORDER_SUBMITTED_TO_SALES',
  'STANDARD_CUSTOMER_DECISION',
  'STANDARD_CLARIFICATION_REQUESTED',
  'SALES_ORDER_CREATED',
  'SALES_TO_CUSTOMER',
  // R13 step 6L: a quotation passed its limit in the recipient's department.
  'QUOTATION_LATE',
  'QUOTATION_ISSUED',
  'STANDARD_QUOTATION_ISSUED',
  'STANDARD_QUOTATION_RETURNED',
  'STAFF_TCR_REPLY',
]);

/**
 * Technical Office path steps (QUOTATION_FLOW_<step>) that hand the quotation, or a question on it, to the
 * receiver: the box or the engineer who held it, an assignment or delegation, a question to Costing or its
 * answer to Sales, Procurement's answer to the engineer, the quotation back with Sales, back in the box.
 */
const FLOW_ACTION_STEPS = new Set([
  'SEND_TO_TECHNICAL_OFFICE',
  'SEND_TO_COSTING',
  'COSTING_REPLY',
  'ASSIGN',
  'DELEGATE',
  'PROCUREMENT_REPLY',
  'RETURN_TO_SALES',
  'COSTING_COMPLETE',
  'RETURN_TO_BOX',
]);

/**
 * Steps heard by several departments with one event code: only the copy whose page is where the next work is
 * asks to act (the others only inform: a manager hears about a send to Procurement, Sales about a release).
 */
const FLOW_ACTION_STEP_PAGES: Record<string, string> = {
  SEND_TO_PROCUREMENT: '/internal/procurement',
  RELEASE: '/internal/costing',
  REJECT: '/internal/quotations',
};

function flowStepRequiresAction(step: string, link: string): boolean {
  if (FLOW_ACTION_STEPS.has(step)) return true;
  const page = FLOW_ACTION_STEP_PAGES[step];
  return Boolean(page && link.startsWith(page));
}

/** Events that only inform, even though their link opens one record (which would otherwise count as work). */
const INFO_EVENTS = new Set(['SALES_OWNER_REMOVED', 'SALES_OWNER_TAKEN']);

export function notificationBadge(item: Pick<NotificationCenterItem, 'eventCode' | 'link'>, audience: 'internal' | 'customer'): NotificationBadge {
  const code = (item.eventCode || '').trim();
  const link = item.link || '';
  if (audience === 'customer') {
    if (code === 'STAFF_TCR_REPLY' || link.startsWith('/customer/cable-requests')) return { label: 'Technical reply', tone: 'navy' };
    if (code.includes('QUOTATION') || code === 'SALES_TO_CUSTOMER') return { label: 'Offer', tone: 'orange' };
    if (code.includes('ORDER') || code === 'AGREEMENT_RELEASED') return { label: 'Order', tone: 'green' };
    return { label: 'Update', tone: 'blue' };
  }
  if (TECHNICAL_OFFICE.has(code) || link.startsWith('/internal/technical-office')) return { label: 'Technical Office', tone: 'navy' };
  if (COSTING.has(code) || link.startsWith('/internal/costing')) return { label: 'Costing', tone: 'orange' };
  if (ORDERS.has(code) || link.startsWith('/internal/order-release') || link.startsWith('/internal/sales-orders')) return { label: 'Orders', tone: 'green' };
  if (SALES.has(code) || CUSTOMER_FACING.has(code) || link.startsWith('/internal/quotations')) return { label: 'Sales', tone: 'blue' };
  return { label: 'System', tone: 'grey' };
}

/** True when the notification asks the recipient to do something (and is still open). */
export function isActionRequired(item: NotificationCenterItem): boolean {
  if (item.read) return false;
  const code = (item.eventCode || '').trim();
  if (ACTION_EVENTS.has(code)) return true;
  if (INFO_EVENTS.has(code)) return false;
  // Technical Office path steps are decided step by step (hold and new version only inform).
  if (code.startsWith('QUOTATION_FLOW_')) return flowStepRequiresAction(code.slice('QUOTATION_FLOW_'.length), item.link || '');
  // Deep links that focus one request / inquiry are work items even for older event codes.
  return /[?&](request|inquiry|order|approvePricing)=/.test(item.link || '');
}

export function filterNotifications<T extends NotificationCenterItem>(items: T[], filter: NotificationFilter): T[] {
  if (filter === 'unread') return items.filter((n) => !n.read);
  if (filter === 'action') return items.filter((n) => isActionRequired(n));
  return items;
}

export function notificationCounts(items: NotificationCenterItem[]): Record<NotificationFilter, number> {
  return {
    all: items.length,
    unread: items.filter((n) => !n.read).length,
    action: items.filter((n) => isActionRequired(n)).length,
  };
}
