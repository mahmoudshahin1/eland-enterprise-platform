/**
 * One live stream per browser, not per tab (feedback item 8).
 *
 * On-premises the app is served over plain HTTP/1.1, where a browser opens at most six connections to one
 * host across all its tabs: a stream per tab would freeze every API call from the sixth tab on. So the tabs
 * of one signed-in user elect a leader:
 *
 * - With Web Locks (`navigator.locks`) the tab that holds the lock owns the stream; the others queue for the
 *   lock, so when the leader tab closes the next one takes over at once. Browsers offer Web Locks only in a
 *   secure context (HTTPS or localhost), so an on-premises server on plain HTTP always uses the next way.
 * - With BroadcastChannel only, the leader announces itself every `heartbeatMs`; when it goes quiet (or says
 *   goodbye on close) for 2.5 heartbeats, a follower claims the lead and the tab with the smallest id among
 *   the claimants takes over one heartbeat later. A hidden leader's timer is throttled by the browser (down
 *   to once a minute), so followers claim while it is still alive: the leader answers a claim at once (at
 *   most once per half heartbeat), and a follower that heard a leader within the last 2.5 heartbeats ignores
 *   claims. Otherwise claims and answers crossing in flight would restart the election endlessly (a message
 *   storm between the tabs). Two leaders after a split election: the larger id steps down when it hears the
 *   smaller, and the smaller answers a rival's announcement the same rate-limited way.
 * - The leader relays every signal and its status to the other tabs over a BroadcastChannel; their pages
 *   subscribe to their own `LiveStreamClient`, which is fed the relay.
 * - Without BroadcastChannel no relay is possible: every tab keeps its own stream but closes it after
 *   `hiddenGraceMs` hidden, and reopens it (with a resync) when shown, so hidden tabs hold no connection.
 *
 * A new leader resyncs its pages and the other tabs' once its stream is live (changes may have been missed
 * during the hand-over).
 */

import type { LiveSignal, LiveStatus, LiveStreamClient } from './liveStreamClient';

/** The part of the Web Locks API used here. */
export interface LockManagerLike {
  request(name: string, options: { signal?: AbortSignal }, callback: (lock: unknown) => Promise<void>): Promise<unknown>;
}

/** The part of BroadcastChannel used here. */
export interface ChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close(): void;
}

type DocLike = Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>;

export interface LiveTabCoordinatorOptions {
  locks?: LockManagerLike | null;
  channelFactory?: ((name: string) => ChannelLike) | null;
  doc?: DocLike | null;
  /** Window events (pagehide) for the goodbye of a closing leader. */
  win?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
  /** BroadcastChannel-only election: leader heartbeat. */
  heartbeatMs?: number;
  /** No BroadcastChannel: a hidden tab closes its stream after this long. */
  hiddenGraceMs?: number;
  /** This tab's id (tests); a random one by default. */
  tabId?: string;
}

type Relay =
  | { type: 'signal'; from: string; signal: LiveSignal }
  | { type: 'status'; from: string; status: LiveStatus }
  | { type: 'leader'; from: string }
  | { type: 'claim'; from: string }
  | { type: 'bye'; from: string }
  | { type: 'hello'; from: string }
  | { type: 'shown'; from: string };

export type LiveTabMode = 'leader' | 'follower' | 'solo' | 'idle';

/** The user the token belongs to (its `sub`), so two users signed in on one browser never share a stream. */
export function tokenSubject(token: string): string {
  try {
    const part = token.split('.')[1] || '';
    const json = typeof atob === 'function' ? atob(part.replace(/-/g, '+').replace(/_/g, '/')) : Buffer.from(part, 'base64').toString('utf8');
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub ? sub : 'anonymous';
  } catch {
    return 'anonymous';
  }
}

const randomId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export class LiveTabCoordinator {
  readonly tabId: string;
  private token: string | null = null;
  private _mode: LiveTabMode = 'idle';
  private channel: ChannelLike | null = null;
  private releaseLock: (() => void) | null = null;
  private lockAbort: AbortController | null = null;
  private cleanups: Array<() => void> = [];
  private leaderSeenAt = 0;
  /** When this tab last announced itself as the leader (heartbeat, or the answer to a hello or a claim). */
  private announcedAt = 0;
  private leaderId: string | null = null;
  private electionTimer: ReturnType<typeof setInterval> | null = null;
  private hiddenTimer: ReturnType<typeof setTimeout> | null = null;
  private session = 0;
  private everFollowed = false;
  private readonly opts: Required<Omit<LiveTabCoordinatorOptions, 'tabId'>>;

  constructor(
    private readonly client: LiveStreamClient,
    options: LiveTabCoordinatorOptions = {}
  ) {
    const g = globalThis as unknown as { navigator?: { locks?: LockManagerLike }; BroadcastChannel?: new (name: string) => ChannelLike; document?: DocLike; window?: Window };
    this.tabId = options.tabId ?? randomId();
    this.opts = {
      locks: options.locks !== undefined ? options.locks : (g.navigator?.locks ?? null),
      channelFactory: options.channelFactory !== undefined ? options.channelFactory : g.BroadcastChannel ? (name) => new g.BroadcastChannel!(name) : null,
      doc: options.doc !== undefined ? options.doc : (g.document ?? null),
      win: options.win !== undefined ? options.win : (g.window ?? null),
      heartbeatMs: options.heartbeatMs ?? 2_000,
      hiddenGraceMs: options.hiddenGraceMs ?? 15_000,
    };
  }

  get mode(): LiveTabMode {
    return this._mode;
  }

  /** Signed in (or a new token): join the browser's live channel. */
  start(token: string | null | undefined) {
    if (!token) return this.stop();
    if (this.token && tokenSubject(this.token) === tokenSubject(token) && this._mode !== 'idle') {
      // Same user, refreshed token: the leader reconnects with it (and its pages resync for the gap).
      this.token = token;
      if (this._mode === 'leader' || (this._mode === 'solo' && this.client.connected)) this.client.start(token);
      return;
    }
    this.stop();
    this.token = token;
    const session = ++this.session;
    const name = `energya-live:${tokenSubject(token)}`;
    if (!this.opts.channelFactory) return this.startSolo(session);
    this.channel = this.opts.channelFactory(name);
    this.channel.onmessage = (event) => this.onRelay(event.data as Relay, session);
    this.watchShown();
    this.becomeFollower();
    if (this.opts.locks) this.electWithLock(name, session);
    else this.electWithHeartbeat(session);
  }

  /** Signed out or torn down: close the stream, give up the lead (the next tab takes over). */
  stop() {
    this.session += 1;
    if (this._mode === 'leader') this.post({ type: 'bye', from: this.tabId });
    this.client.stop();
    this.releaseLock?.();
    this.releaseLock = null;
    this.lockAbort?.abort();
    this.lockAbort = null;
    if (this.electionTimer) clearInterval(this.electionTimer);
    this.electionTimer = null;
    if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
    this.hiddenTimer = null;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    if (this.channel) {
      this.channel.onmessage = null;
      this.channel.close();
    }
    this.channel = null;
    this.token = null;
    this.leaderId = null;
    this.everFollowed = false;
    this._mode = 'idle';
  }

  private post(message: Relay) {
    try {
      this.channel?.postMessage(message);
    } catch {
      /* channel closed */
    }
  }

  private announce() {
    this.announcedAt = Date.now();
    this.post({ type: 'leader', from: this.tabId });
  }

  /** The leader was heard within 2.5 heartbeats (BroadcastChannel-only election). */
  private leaderHeardLately() {
    return Date.now() - this.leaderSeenAt <= this.opts.heartbeatMs * 2.5;
  }

  private hidden() {
    return this.opts.doc?.visibilityState === 'hidden';
  }

  private becomeFollower() {
    this._mode = 'follower';
    // Until the leader says otherwise the pages poll.
    this.client.relayStatus('connecting');
    this.post({ type: 'hello', from: this.tabId });
  }

  private becomeLeader(session: number) {
    if (session !== this.session || !this.token) return;
    this._mode = 'leader';
    this.leaderId = this.tabId;
    const offSignal = this.client.subscribe((signal) => this.post({ type: 'signal', from: this.tabId, signal }));
    const offStatus = this.client.onStatus((status) => this.post({ type: 'status', from: this.tabId, status }));
    this.cleanups.push(offSignal, offStatus);
    this.announce();
    // Taking over from another tab's stream: changes may have been missed in between, so every page resyncs once live.
    this.client.start(this.token, { resyncOnReady: this.everFollowed });
    const onPageHide = () => this.post({ type: 'bye', from: this.tabId });
    this.opts.win?.addEventListener('pagehide', onPageHide);
    this.cleanups.push(() => this.opts.win?.removeEventListener('pagehide', onPageHide));
  }

  private stepDown() {
    if (this._mode !== 'leader') return;
    this.client.stop();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.watchShown();
    this.becomeFollower();
  }

  /** Web Locks: the holder of the lock leads until the tab closes or signs out; the others wait in line. */
  private electWithLock(name: string, session: number) {
    const abort = new AbortController();
    this.lockAbort = abort;
    void this.opts
      .locks!.request(name, { signal: abort.signal }, () => {
        if (session !== this.session) return Promise.resolve();
        this.becomeLeader(session);
        return new Promise<void>((resolve) => {
          this.releaseLock = resolve;
        });
      })
      .catch(() => undefined);
  }

  /** BroadcastChannel only: the leader's heartbeat; a quiet leader is replaced by the smallest-id claimant. */
  private electWithHeartbeat(session: number) {
    const hb = this.opts.heartbeatMs;
    const tick = () => {
      if (session !== this.session) return;
      if (this._mode === 'leader') {
        this.announce();
        return;
      }
      if (this.leaderHeardLately()) return;
      if (!this.claimedAt) {
        this.claim();
        return;
      }
      if (Date.now() - this.claimedAt < hb) return;
      // One heartbeat after the claim: the smallest id among the claimants leads, the others wait for its heartbeat.
      const winner = [...this.claimants].sort()[0];
      this.claimedAt = 0;
      this.claimants.clear();
      if (winner === this.tabId) this.becomeLeader(session);
      else this.leaderSeenAt = Date.now();
    };
    this.electionTimer = setInterval(tick, Math.max(10, Math.floor(hb / 2)));
    // A new tab hears an existing leader within one heartbeat; otherwise it claims.
    this.leaderSeenAt = Date.now() - hb * 2;
  }

  private claimedAt = 0;
  private claimants = new Set<string>();

  private claim() {
    this.claimedAt = Date.now();
    this.claimants.add(this.tabId);
    this.post({ type: 'claim', from: this.tabId });
  }

  private onRelay(message: Relay, session: number) {
    if (session !== this.session || !message || typeof message !== 'object' || message.from === this.tabId) return;
    // Heard another tab's stream: if this tab takes over later, its pages may have missed changes in between.
    if (this._mode === 'follower' && (message.type === 'leader' || message.type === 'status' || message.type === 'signal')) this.everFollowed = true;
    switch (message.type) {
      case 'signal':
        if (this._mode === 'follower') this.client.emit(message.signal);
        return;
      case 'status':
        // Only the current leader's status (two leaders for a moment after a split election would flicker it).
        if (this._mode === 'follower' && (!this.leaderId || message.from === this.leaderId)) this.client.relayStatus(message.status);
        return;
      case 'hello':
        if (this._mode === 'leader') {
          this.announce();
          this.post({ type: 'status', from: this.tabId, status: this.client.status });
        }
        return;
      case 'shown':
        // A tab came to the front: an evicted leader stream may try again.
        if (this._mode === 'leader') this.client.resumeWhenWaiting();
        return;
      case 'claim':
        if (this._mode === 'leader') {
          // A follower lost the heartbeat (this tab's timer may be throttled while hidden): answer now, but once
          // per half heartbeat only, as every follower that claimed in the meantime hears the same answer.
          if (Date.now() - this.announcedAt >= this.opts.heartbeatMs / 2) this.announce();
          return;
        }
        if (this.opts.locks) return;
        // A leader was heard lately: the claim crossed its answer in flight, so there is no election to join.
        if (this.leaderHeardLately()) return;
        // An election is on: take part (the smallest id among the claimants wins).
        this.claimants.add(message.from);
        if (!this.claimedAt) this.claim();
        return;
      case 'leader':
        this.leaderSeenAt = Date.now();
        this.claimedAt = 0;
        this.claimants.clear();
        if (this._mode === 'leader') {
          if (this.opts.locks) return;
          // Two leaders (a split election): the larger id steps down. The smaller one answers the rival now (once
          // per half heartbeat), as its own heartbeat may be throttled while hidden: otherwise a follower that missed
          // this tab's last answer and won alone would keep a second stream open until that timer fires.
          if (message.from > this.tabId) {
            if (Date.now() - this.announcedAt >= this.opts.heartbeatMs / 2) this.announce();
            return;
          }
          this.stepDown();
        }
        this.leaderId = message.from;
        return;
      case 'bye':
        if (message.from === this.leaderId) {
          this.leaderSeenAt = 0;
          this.leaderId = null;
          if (this._mode === 'follower') this.client.relayStatus('down');
        }
        return;
    }
  }

  /** Tell the leader when this tab is shown (an evicted stream reconnects when someone looks). */
  private watchShown() {
    const doc = this.opts.doc;
    if (!doc) return;
    const onVisibility = () => {
      if (doc.visibilityState !== 'hidden') this.post({ type: 'shown', from: this.tabId });
    };
    doc.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));
  }

  /** No BroadcastChannel: own stream while visible; closed after a grace period hidden, reopened with a resync when shown. */
  private startSolo(session: number) {
    this._mode = 'solo';
    const doc = this.opts.doc;
    if (!this.hidden()) this.client.start(this.token);
    if (!doc) return;
    const onVisibility = () => {
      if (session !== this.session || !this.token) return;
      if (doc.visibilityState === 'hidden') {
        if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
        this.hiddenTimer = setTimeout(() => {
          this.hiddenTimer = null;
          if (session === this.session && this.hidden()) this.client.stop();
        }, this.opts.hiddenGraceMs);
        return;
      }
      if (this.hiddenTimer) clearTimeout(this.hiddenTimer);
      this.hiddenTimer = null;
      if (!this.client.connected) this.client.start(this.token, { resyncOnReady: true });
      else this.client.resumeWhenWaiting();
    };
    doc.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(() => doc.removeEventListener('visibilitychange', onVisibility));
  }
}
