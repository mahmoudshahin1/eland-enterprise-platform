/**
 * Where a clicked notification should take the user (pure, no router / DOM).
 *
 * The server stores an in-app `link` on every notification it creates. The link is untrusted input
 * for navigation purposes (it travels through the API), so it is only followed when it is a plain
 * in-app relative path inside the user's own portal. Anything else falls back to the previous
 * behaviour so old notifications without a link, and malformed links, keep working.
 */

export type NotificationAudience = 'internal' | 'customer';

export interface NotificationNavigationInput {
  link?: string | null;
  eventCode?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}

export type NotificationTarget =
  /** Follow this in-app path (query string included). `inquiryId` rides along as router state for inquiry-based rows. */
  | { kind: 'path'; path: string; inquiryId?: string }
  /** Old customer behaviour: open the inquiry detail. */
  | { kind: 'customer_inquiry'; inquiryId: string }
  /** Old internal behaviour: open the Sales quotations module on that inquiry. */
  | { kind: 'internal_inquiry'; inquiryId: string }
  | { kind: 'none' };

const PORTAL_PREFIX: Record<NotificationAudience, string> = {
  internal: '/internal',
  customer: '/customer',
};

/**
 * Returns the link when it is a safe in-app path of the audience's portal, otherwise null.
 * Rejected: not starting with `/`, containing `//` or `://`, backslashes or control characters
 * (open-redirect guards), and paths outside `/internal` (internal) / `/customer` (customer).
 */
export function sanitizeNotificationLink(link: unknown, audience: NotificationAudience): string | null {
  if (typeof link !== 'string') return null;
  const value = link.trim();
  if (!value.startsWith('/')) return null;
  if (value.includes('//') || value.includes('://') || value.includes('\\')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return null;
  const prefix = PORTAL_PREFIX[audience];
  const boundary = value.charAt(prefix.length);
  if (!value.startsWith(prefix) || !(boundary === '' || boundary === '/' || boundary === '?' || boundary === '#')) return null;
  return value;
}

const TO_EVENT_CODES = new Set([
  'CUSTOMER_TO_TO',
  'TO_ASSIGNED_TO_ENGINEER',
  'TO_REASSIGNED_FROM_ENGINEER',
  'TO_SUBMITTED_FOR_APPROVAL',
  'TO_RETURNED_TO_ENGINEER',
  'COSTING_RETURNED_TO_TO',
  'STANDARD_TO_REQUIRED',
  'TO_REJECTED',
  'CUSTOMER_TCR_MESSAGE',
  'C2_BATCH_PROMOTED',
]);
const SALES_EVENT_CODES = new Set(['SALES_ASSIGNED', 'SALES_RELEASED', 'SALES_WON', 'SALES_LOST', 'CUSTOMER_CANCELLED_INQUIRY', 'CUSTOMER_CANCEL_REQUESTED']);
const COSTING_EVENT_CODES = new Set(['SALES_RETURNED_TO_COSTING', 'TO_TO_COSTING', 'COSTING_TO_COSTING_APPROVAL', 'COSTING_APPROVAL_RETURNED', 'VIP_AUTO_COST_FALLBACK']);

/** Internal fallback for link-less (older) notifications: Technical Office / Costing events open their own workspace. */
function internalEventFallbackPath(eventCode: string | null | undefined): string | null {
  if (!eventCode) return null;
  if (SALES_EVENT_CODES.has(eventCode)) return '/internal/quotations';
  if (eventCode === 'SALES_RETURNED_TO_TO') return '/internal/technical-office?tab=custom_cables';
  if (TO_EVENT_CODES.has(eventCode)) return '/internal/technical-office?tab=custom_cables';
  if (COSTING_EVENT_CODES.has(eventCode)) return '/internal/costing';
  return null;
}

export function resolveNotificationTarget(
  notification: NotificationNavigationInput,
  audience: NotificationAudience
): NotificationTarget {
  const entityId = notification.entityId || null;
  const inquiryId = notification.entityType !== 'TechnicalOfficeRequest' && entityId ? entityId : undefined;

  const path = sanitizeNotificationLink(notification.link, audience);
  if (path) return inquiryId && audience === 'internal' ? { kind: 'path', path, inquiryId } : { kind: 'path', path };

  // Fallback: the behaviour before notifications carried a link.
  if (audience === 'internal') {
    const eventPath = internalEventFallbackPath(notification.eventCode);
    if (eventPath) return { kind: 'path', path: eventPath };
  }
  if (audience === 'customer' && notification.eventCode === 'STAFF_TCR_REPLY') return { kind: 'path', path: '/customer/cable-requests' };
  if (!entityId) return { kind: 'none' };
  if (audience === 'customer') return { kind: 'customer_inquiry', inquiryId: entityId };
  return inquiryId ? { kind: 'internal_inquiry', inquiryId } : { kind: 'none' };
}
