/**
 * Where a clicked notification should take the user (pure, no router / DOM).
 *
 * The server stores an in-app `link` on every notification it creates. The link is untrusted input
 * for navigation purposes (it travels through the API), so it is only followed when it is a plain
 * in-app relative path inside the user's own portal. Anything else (old rows without a link, generic
 * landing links, malformed links) opens the record rebuilt from the stored event and entity.
 */

import { notificationRecordPath } from './notificationTargets';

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

/** Sales links stored before feedback item 5 opened the Technical Office path tab; they now open the quotation. */
const OLD_SALES_PATH_LINK = /^\/internal\/quotations\?tab=technical_path&inquiry=([^&#]+)$/;
/** Older Sales links focused the inquiry in the Sales workbench, whose list may not hold it (Sales-created quotations). */
const OLD_SALES_REQUEST_LINK = /^\/internal\/quotations\?request=([^&#]+)$/;

/**
 * A stored link that does not name the notification's record (a department landing page, or a Sales request
 * focus on another id) is replaced by the record page built from the stored event and entity.
 */
function linkNamesRecord(path: string, entityId: string | null): boolean {
  if (!entityId) return true;
  return path.includes(entityId) || path.includes(encodeURIComponent(entityId));
}

/**
 * Where a clicked notification goes: its stored link when that opens the record, otherwise the record page
 * rebuilt from the stored event and entity (rows stored without a link, or with a generic one, still open
 * their record). `viewerRoles` picks the department for events heard by several departments.
 */
export function resolveNotificationTarget(
  notification: NotificationNavigationInput,
  audience: NotificationAudience,
  viewerRoles: readonly string[] = []
): NotificationTarget {
  const entityId = (notification.entityId || '').trim() || null;
  const kind = (notification.entityType || '').replace(/[^a-z]/gi, '').toLowerCase();
  const inquiryId = entityId && (kind === '' || kind === 'commercialinquiry') ? entityId : undefined;
  const withState = (path: string): NotificationTarget =>
    inquiryId && audience === 'internal' ? { kind: 'path', path, inquiryId } : { kind: 'path', path };

  const stored = sanitizeNotificationLink(notification.link, audience);
  const oldSales = stored ? OLD_SALES_PATH_LINK.exec(stored) : null;
  if (oldSales) return withState(`/internal/quotations?inquiry=${oldSales[1]}`);
  const oldRequest = stored ? OLD_SALES_REQUEST_LINK.exec(stored) : null;
  if (oldRequest && inquiryId && decodeURIComponent(oldRequest[1]) === inquiryId) return withState(`/internal/quotations?inquiry=${oldRequest[1]}`);
  if (stored && linkNamesRecord(stored, entityId)) return withState(stored);

  const rebuilt = sanitizeNotificationLink(notificationRecordPath(notification, audience, viewerRoles), audience);
  if (rebuilt) return withState(rebuilt);
  return stored ? withState(stored) : { kind: 'none' };
}
