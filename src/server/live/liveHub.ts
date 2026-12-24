/**
 * Live refresh hub (feedback item 8): the open server-sent-event connections of this process and the
 * delivery of change notes to them.
 *
 * - One connection per browser tab, registered with the signed-in user's id, user type and roles.
 * - Writes publish "pending changes" (record ids, not content). They are collected for a short window,
 *   their line/thread references resolved to the inquiry they belong to, de-duplicated, and sent as one
 *   `change` message per connection: a burst of writes (one save touching ten lines) is one refetch.
 * - Each change has a scope: quotation, request and order changes go to internal users only; a
 *   notification goes to its own user (or the members of its role). Customers never hear about records.
 * - A heartbeat keeps proxies from closing idle streams and lets the browser notice a dead one.
 */

import type { Response } from 'express';
import { LIVE_EVENT_CHANGE, LIVE_EVENT_EVICTED, LIVE_EVENT_PING, LIVE_HEARTBEAT_MS, liveTopics, type LiveChange, type LiveChangeKind, type LiveMessage } from '../../domain/liveTopics';

export type LiveScope = { kind: 'internal' } | { kind: 'users'; userIds: string[] } | { kind: 'roles'; roles: string[] };

/** A change as written: its record references may still need resolving (a drum plan names a line, not an inquiry). */
export interface PendingChange {
  kind: LiveChangeKind;
  scope: LiveScope;
  inquiryIds?: string[];
  requestIds?: string[];
  orderIds?: string[];
  /** Inquiry lines: resolved to their inquiry when the window closes. */
  lineIds?: string[];
  /** Technical clarification threads (inquiry chat): resolved to their inquiry / request. */
  threadIds?: string[];
  /** Extra topics as they are (e.g. `notifications`). */
  topics?: string[];
}

export interface LiveReferenceResolver {
  /** line id -> its inquiry id */
  inquiriesOfLines(lineIds: string[]): Promise<Map<string, string>>;
  /** thread id -> the inquiry and / or request it is about */
  recordsOfThreads(threadIds: string[]): Promise<Map<string, { inquiryId?: string | null; requestId?: string | null }>>;
}

export interface LiveConnectionInfo {
  userId: string;
  userType: 'internal' | 'customer' | string;
  roles: string[];
}

interface Connection extends LiveConnectionInfo {
  id: number;
  res: Response;
  openedAt: number;
}

export interface LiveHubOptions {
  /** How long writes are collected before one message goes out. */
  windowMs?: number;
  heartbeatMs?: number;
  /** Oldest connections of a user beyond this are closed (a user with many stale tabs). */
  maxConnectionsPerUser?: number;
  resolver?: LiveReferenceResolver;
}

const unique = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => Boolean(v)))];

function scopeAllows(scope: LiveScope, c: LiveConnectionInfo): boolean {
  if (scope.kind === 'internal') return c.userType === 'internal';
  if (scope.kind === 'users') return scope.userIds.includes(c.userId);
  return scope.roles.some((r) => c.roles.includes(r));
}

/** The topics of a resolved change. */
export function topicsOf(change: PendingChange): string[] {
  const topics = new Set<string>(change.topics ?? []);
  const inquiries = change.inquiryIds ?? [];
  if (inquiries.length || change.lineIds?.length || change.threadIds?.length || change.kind === 'quotation' || change.kind === 'version' || change.kind === 'line') {
    topics.add(liveTopics.quotations);
  }
  for (const id of inquiries) topics.add(liveTopics.quotation(id));
  if ((change.requestIds ?? []).length || change.kind === 'request') topics.add(liveTopics.requests);
  for (const id of change.requestIds ?? []) topics.add(liveTopics.request(id));
  if ((change.orderIds ?? []).length || change.kind === 'order') topics.add(liveTopics.orders);
  for (const id of change.orderIds ?? []) topics.add(liveTopics.order(id));
  if (change.kind === 'notification') topics.add(liveTopics.notifications);
  return [...topics];
}

export class LiveHub {
  private connections = new Map<number, Connection>();
  private nextId = 1;
  private queue: PendingChange[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly windowMs: number;
  private readonly heartbeatMs: number;
  private readonly maxPerUser: number;
  private resolver: LiveReferenceResolver | null;

  constructor(options: LiveHubOptions = {}) {
    this.windowMs = options.windowMs ?? 150;
    this.heartbeatMs = options.heartbeatMs ?? LIVE_HEARTBEAT_MS;
    this.maxPerUser = options.maxConnectionsPerUser ?? 12;
    this.resolver = options.resolver ?? null;
  }

  setResolver(resolver: LiveReferenceResolver | null) {
    this.resolver = resolver;
  }

  get connectionCount() {
    return this.connections.size;
  }

  connectionsOf(userId: string) {
    return [...this.connections.values()].filter((c) => c.userId === userId).length;
  }

  /** Registers an open stream; returns the function that removes it (also run when the client goes away). */
  add(res: Response, info: LiveConnectionInfo): () => void {
    const id = this.nextId++;
    const conn: Connection = { ...info, id, res, openedAt: Date.now() };
    this.connections.set(id, conn);
    const mine = [...this.connections.values()].filter((c) => c.userId === info.userId).sort((a, b) => a.openedAt - b.openedAt || a.id - b.id);
    // Told why before it is closed: the browser then waits to be shown before reconnecting (no eviction loop).
    for (const stale of mine.slice(0, Math.max(0, mine.length - this.maxPerUser))) {
      this.write(stale, LIVE_EVENT_EVICTED, { reason: 'too-many-streams', max: this.maxPerUser });
      this.close(stale.id);
    }
    this.ensureHeartbeat();
    return () => this.remove(id);
  }

  private remove(id: number) {
    this.connections.delete(id);
    if (this.connections.size === 0 && this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private close(id: number) {
    const conn = this.connections.get(id);
    this.remove(id);
    try {
      conn?.res.end();
    } catch {
      /* already gone */
    }
  }

  private ensureHeartbeat() {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => this.heartbeat(), this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  heartbeat() {
    for (const conn of [...this.connections.values()]) this.write(conn, LIVE_EVENT_PING, { at: new Date().toISOString() });
  }

  private write(conn: Connection, event: string, data: unknown) {
    try {
      if (conn.res.writableEnded || conn.res.destroyed) {
        this.remove(conn.id);
        return;
      }
      conn.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    } catch {
      this.remove(conn.id);
    }
  }

  /** Queues changes; they go out together when the collection window closes. */
  publish(changes: PendingChange | PendingChange[]) {
    const list = Array.isArray(changes) ? changes : [changes];
    if (list.length === 0) return;
    this.queue.push(...list);
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => void this.flush(), this.windowMs);
      this.flushTimer.unref?.();
    }
  }

  /** Resolves, de-duplicates and delivers the queued changes now. */
  async flush(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    const batch = this.queue;
    this.queue = [];
    if (batch.length === 0 || this.connections.size === 0) return;
    const resolved = await this.resolve(batch);
    const at = new Date().toISOString();
    for (const conn of [...this.connections.values()]) {
      const seen = new Set<string>();
      const changes: LiveChange[] = [];
      for (const { change, scope } of resolved) {
        if (!scopeAllows(scope, conn)) continue;
        const key = `${change.kind}|${change.topics.join(',')}`;
        if (seen.has(key)) continue;
        seen.add(key);
        changes.push(change);
      }
      if (changes.length) this.write(conn, LIVE_EVENT_CHANGE, { changes, at } satisfies LiveMessage);
    }
  }

  private async resolve(batch: PendingChange[]): Promise<Array<{ change: LiveChange; scope: LiveScope }>> {
    const lineIds = unique(batch.flatMap((c) => c.lineIds ?? []));
    const threadIds = unique(batch.flatMap((c) => c.threadIds ?? []));
    let lineInquiry = new Map<string, string>();
    let threadRecord = new Map<string, { inquiryId?: string | null; requestId?: string | null }>();
    // One lookup per window for all lines and one for all threads; a failed lookup only makes a change less precise.
    if (this.resolver && lineIds.length) lineInquiry = await this.resolver.inquiriesOfLines(lineIds).catch(() => new Map());
    if (this.resolver && threadIds.length) threadRecord = await this.resolver.recordsOfThreads(threadIds).catch(() => new Map());
    return batch.map((c) => {
      const threads = (c.threadIds ?? []).map((t) => threadRecord.get(t));
      const inquiryIds = unique([...(c.inquiryIds ?? []), ...(c.lineIds ?? []).map((l) => lineInquiry.get(l)), ...threads.map((t) => t?.inquiryId)]);
      const requestIds = unique([...(c.requestIds ?? []), ...threads.map((t) => t?.requestId)]);
      const change: LiveChange = { kind: c.kind, topics: topicsOf({ ...c, inquiryIds, requestIds }) };
      return { change, scope: c.scope };
    });
  }

  /** Closes every stream (server shutdown and tests). */
  closeAll() {
    for (const id of [...this.connections.keys()]) this.close(id);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    this.queue = [];
  }
}

/** The process-wide hub (one per Node process; the deployment runs one app process). */
export const liveHub = new LiveHub();
