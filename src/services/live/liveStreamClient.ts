/**
 * The browser end of the live-refresh stream (feedback item 8): the connection, shared by every page that
 * listens. One tab of the browser holds it and relays to the others (liveTabCoordinator); in those other
 * tabs this client is fed the leader's signals and status (`relay`, `relayStatus`) and opens nothing.
 *
 * It reads `GET /api/live/stream` with fetch so the usual `Authorization: Bearer` header goes with it (no
 * token in a URL), parses the server-sent events, and hands each change to the subscribers. When the
 * stream drops (network, deploy, proxy) it says so (`status` 'down', and pages poll instead) and
 * reconnects with back-off; a stream that has been silent for longer than 2.5 heartbeats is treated as
 * dead. When it is back, subscribers get one `resync` so they catch what they missed.
 */

import {
  LIVE_EVENT_CHANGE,
  LIVE_EVENT_EVICTED,
  LIVE_EVENT_READY,
  LIVE_HEARTBEAT_MS,
  LIVE_STREAM_PATH,
  LIVE_UNAVAILABLE_HEADER,
  type LiveChange,
  type LiveMessage,
} from '../../domain/liveTopics';

export type LiveStatus = 'idle' | 'connecting' | 'live' | 'down';

/** A change from the stream, or `resync` after the stream was down (something may have been missed). */
export type LiveSignal = { type: 'change'; change: LiveChange } | { type: 'resync' };

type Listener = (signal: LiveSignal) => void;
type StatusListener = (status: LiveStatus) => void;

export interface LiveStreamClientOptions {
  fetchImpl?: typeof fetch;
  heartbeatMs?: number;
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Retry of a host that said it cannot hold a stream (pages poll meanwhile). */
  unavailableRetryMs?: number;
  /** The page's document (visibility: an evicted stream reconnects when the tab is shown). */
  doc?: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'> | null;
}

/** Splits a text buffer into complete server-sent-event blocks; returns the events and the unfinished rest. */
export function parseEventBlocks(buffer: string): { events: Array<{ event: string; data: string }>; rest: string } {
  const events: Array<{ event: string; data: string }> = [];
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length || event !== 'message') events.push({ event, data: data.join('\n') });
  }
  return { events, rest };
}

export class LiveStreamClient {
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private token: string | null = null;
  private controller: AbortController | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private retryMs: number;
  private wasLive = false;
  private generation = 0;
  private _status: LiveStatus = 'idle';
  private evicted = false;
  private stopWaitingForShow: (() => void) | null = null;
  private readonly opts: Required<Omit<LiveStreamClientOptions, 'doc'>>;
  private readonly doc: LiveStreamClientOptions['doc'];

  constructor(options: LiveStreamClientOptions = {}) {
    this.opts = {
      fetchImpl: options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args)),
      heartbeatMs: options.heartbeatMs ?? LIVE_HEARTBEAT_MS,
      minRetryMs: options.minRetryMs ?? 1_000,
      maxRetryMs: options.maxRetryMs ?? 30_000,
      unavailableRetryMs: options.unavailableRetryMs ?? 5 * 60_000,
    };
    this.doc = options.doc !== undefined ? options.doc : typeof document !== 'undefined' ? document : null;
    this.retryMs = this.opts.minRetryMs;
  }

  get status(): LiveStatus {
    return this._status;
  }

  /** True while this client holds a connection of its own (not a relay of another tab's). */
  get connected(): boolean {
    return this.token !== null;
  }

  /**
   * Opens (or re-opens for a new token) the stream. `resyncOnReady`: the pages may have missed changes before
   * this connection (another tab held the stream and closed; a token change), so they catch up once it is live.
   */
  start(token: string | null | undefined, options: { resyncOnReady?: boolean } = {}) {
    if (!token) return this.stop();
    if (token === this.token && this._status !== 'idle') return;
    const wasConnected = this.token !== null;
    this.stop();
    this.token = token;
    this.wasLive = Boolean(options.resyncOnReady) || wasConnected;
    void this.connect();
  }

  /** Closes the stream (sign-out, tab teardown, another tab took over). */
  stop() {
    this.generation += 1;
    this.token = null;
    this.controller?.abort();
    this.controller = null;
    this.clearTimers();
    this.retryMs = this.opts.minRetryMs;
    this.evicted = false;
    this.setStatus('idle');
  }

  /** A stream waiting for the tab to be shown (evicted) reconnects now. */
  resumeWhenWaiting() {
    if (!this.stopWaitingForShow || this.token === null) return;
    this.stopWaitingForShow();
    this.stopWaitingForShow = null;
    this.evicted = false;
    void this.connect();
  }

  /** Another tab's stream status, in a tab that relays (its pages poll while it is not live). */
  relayStatus(status: LiveStatus) {
    if (this.token === null) this.setStatus(status);
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  /** Delivers a signal to every subscriber (the stream itself, and tests). */
  emit(signal: LiveSignal) {
    for (const listener of [...this.listeners]) {
      try {
        listener(signal);
      } catch {
        /* one page's error does not stop the others */
      }
    }
  }

  private setStatus(status: LiveStatus) {
    if (status === this._status) return;
    this._status = status;
    for (const listener of [...this.statusListeners]) listener(status);
  }

  private clearTimers() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.watchdog) clearTimeout(this.watchdog);
    this.retryTimer = null;
    this.watchdog = null;
    this.stopWaitingForShow?.();
    this.stopWaitingForShow = null;
  }

  /** Reconnects when the tab is next shown (an evicted stream; a hidden tab gives its place to the visible ones). */
  private reconnectWhenShown(generation: number) {
    const doc = this.doc;
    if (!doc) {
      this.retryTimer = setTimeout(() => void this.connect(), this.opts.maxRetryMs);
      return;
    }
    const onShow = () => {
      if (doc.visibilityState === 'hidden' || generation !== this.generation) return;
      this.stopWaitingForShow?.();
      this.stopWaitingForShow = null;
      this.evicted = false;
      void this.connect();
    };
    doc.addEventListener('visibilitychange', onShow);
    this.stopWaitingForShow = () => doc.removeEventListener('visibilitychange', onShow);
  }

  private armWatchdog(generation: number) {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => {
      if (generation === this.generation) this.controller?.abort();
    }, this.opts.heartbeatMs * 2.5);
  }

  private async connect() {
    const generation = ++this.generation;
    const token = this.token;
    if (!token) return;
    this.setStatus(this.wasLive ? 'down' : 'connecting');
    const controller = new AbortController();
    this.controller = controller;
    let refused = false;
    let unavailable = false;
    try {
      const res = await this.opts.fetchImpl(LIVE_STREAM_PATH, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) refused = true;
      if (res.status === 503 && res.headers.get(LIVE_UNAVAILABLE_HEADER)) unavailable = true;
      if (!res.ok || !res.body) throw new Error(`live stream ${res.status}`);
      this.armWatchdog(generation);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || generation !== this.generation) break;
        this.armWatchdog(generation);
        buffer += decoder.decode(value, { stream: true });
        const parsed = parseEventBlocks(buffer);
        buffer = parsed.rest;
        for (const ev of parsed.events) this.handle(ev.event, ev.data);
      }
    } catch {
      /* dropped; reconnect below */
    }
    if (generation !== this.generation) return;
    if (this.watchdog) clearTimeout(this.watchdog);
    this.setStatus('down');
    // Evicted (the user has too many streams open): no reconnect while the tab is visible-in-place; the next
    // time it is shown it tries again. Reconnecting at once would evict another of the user's streams in turn.
    if (this.evicted) {
      this.reconnectWhenShown(generation);
      return;
    }
    // A host that cannot hold streams says so once: pages poll, and the stream is retried only rarely.
    // A refused sign-in does not retry quickly: the page's own requests will sign the user out or refresh the token.
    const wait = unavailable ? this.opts.unavailableRetryMs : refused ? this.opts.maxRetryMs : this.retryMs;
    if (!unavailable) this.retryMs = Math.min(this.retryMs * 2, this.opts.maxRetryMs);
    this.retryTimer = setTimeout(() => void this.connect(), wait);
  }

  private handle(event: string, data: string) {
    if (event === LIVE_EVENT_READY) {
      this.retryMs = this.opts.minRetryMs;
      const reconnected = this.wasLive;
      this.wasLive = true;
      this.setStatus('live');
      if (reconnected) this.emit({ type: 'resync' });
      return;
    }
    if (event === LIVE_EVENT_EVICTED) {
      this.evicted = true;
      return;
    }
    if (event !== LIVE_EVENT_CHANGE) return;
    try {
      const message = JSON.parse(data) as LiveMessage;
      for (const change of message.changes ?? []) this.emit({ type: 'change', change });
    } catch {
      /* malformed message: ignored */
    }
  }
}

/** The tab's live channel: its own stream in the leader tab, the leader's relay in the others. */
export const liveStream = new LiveStreamClient();
