/**
 * Live refresh (feedback item 8): the names of what changed, shared by the server that publishes and the
 * pages that listen. A change carries topics; a page refetches when one of its topics is in a change.
 * Payloads hold record ids and kinds only, never record content.
 */

export type LiveChangeKind = 'quotation' | 'version' | 'line' | 'status' | 'assignment' | 'notification' | 'request' | 'order';

export const liveTopics = {
  /** Any quotation (customer inquiry or Sales quotation, any version), its lines or its Technical Office path. */
  quotations: 'quotations',
  quotation: (inquiryId: string) => `quotation:${inquiryId}`,
  /** Any Technical Office / custom cable request. */
  requests: 'requests',
  request: (requestId: string) => `request:${requestId}`,
  orders: 'orders',
  order: (salesOrderId: string) => `order:${salesOrderId}`,
  /** The signed-in user's own notifications (bell). */
  notifications: 'notifications',
} as const;

export interface LiveChange {
  kind: LiveChangeKind;
  topics: string[];
}

/** One `change` message of the stream: every change of one short window, de-duplicated. */
export interface LiveMessage {
  changes: LiveChange[];
  at: string;
}

/** True when a change names one of the page's topics. */
export function changeMatches(change: LiveChange, topics: readonly string[]): boolean {
  return change.topics.some((t) => topics.includes(t));
}

/** Server-sent events names of the live stream. */
export const LIVE_STREAM_PATH = '/api/live/stream';
export const LIVE_EVENT_CHANGE = 'change';
export const LIVE_EVENT_READY = 'ready';
export const LIVE_EVENT_PING = 'ping';
/**
 * The server closed this stream because the user has too many open (other browsers or devices). The browser does
 * not reconnect at once (that would evict another stream in turn): pages poll, and it reconnects when shown again.
 */
export const LIVE_EVENT_EVICTED = 'evicted';
/** Header on the 503 of a host that cannot hold a stream open (serverless): the browser polls and rarely retries. */
export const LIVE_UNAVAILABLE_HEADER = 'x-live-unavailable';
/** The server pings at least this often; a client that hears nothing for 2.5× this reconnects. */
export const LIVE_HEARTBEAT_MS = 25_000;
