/**
 * One live stream per browser (feedback item 8, review finding 1): tabs elect a leader that owns the stream and
 * relays it; hand-over when the leader closes; without BroadcastChannel a hidden tab gives its stream up.
 * Plus the stream client's eviction and "not available" handling, and the refresh controller's poll and
 * minimum interval.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveStreamClient, type LiveSignal } from './liveStreamClient';
import { LiveTabCoordinator, tokenSubject, type ChannelLike, type LockManagerLike } from './liveTabCoordinator';
import { createLiveRefresh } from './liveRefresh';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (check: () => boolean, label: string, ms = 1500) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${label}`);
    await sleep(5);
  }
};

const token = (sub: string, n = 1) => `h.${Buffer.from(JSON.stringify({ sub, n })).toString('base64url')}.s`;

/** A fetch whose streams the test writes to; counts how many are open. */
function streamingFetch() {
  const opened: Array<{ push: (text: string) => void; end: () => void; aborted: boolean; token: string }> = [];
  const impl = (async (_url: string, init: RequestInit) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
    const enc = new TextEncoder();
    const entry = {
      push: (text: string) => controller.enqueue(enc.encode(text)),
      end: () => controller.close(),
      aborted: false,
      token: String((init.headers as Record<string, string>).Authorization),
    };
    opened.push(entry);
    init.signal?.addEventListener('abort', () => {
      entry.aborted = true;
      try {
        controller.error(new Error('aborted'));
      } catch {
        /* closed */
      }
    });
    return new Response(body, { status: 200 });
  }) as unknown as typeof fetch;
  return { impl, opened, open: () => opened.filter((o) => !o.aborted) };
}

/**
 * BroadcastChannel stand-in: messages reach every other channel of the same name, asynchronously (after
 * `latencyMs`, as between browser processes). Counts what was posted, by type.
 */
function fakeBus(latencyMs = 0) {
  const members = new Set<ChannelLike & { name: string }>();
  const posted: Record<string, number> = {};
  const factory = (name: string): ChannelLike => {
    const ch: ChannelLike & { name: string } = {
      name,
      onmessage: null,
      postMessage(message) {
        const type = String((message as { type?: unknown }).type);
        posted[type] = (posted[type] ?? 0) + 1;
        const copy = JSON.parse(JSON.stringify(message));
        for (const other of members) if (other !== ch && other.name === name) setTimeout(() => other.onmessage?.({ data: copy }), latencyMs);
      },
      close() {
        members.delete(ch);
      },
    };
    members.add(ch);
    return ch;
  };
  const total = () => Object.values(posted).reduce((a, b) => a + b, 0);
  const reset = () => {
    for (const k of Object.keys(posted)) delete posted[k];
  };
  return { factory, posted, total, reset };
}

/** Web Locks stand-in: one holder per name, the others wait in line; an aborted request leaves the line. */
function fakeLocks(): LockManagerLike {
  const lines = new Map<string, Array<{ cb: (l: unknown) => Promise<void>; done: () => void }>>();
  const held = new Set<string>();
  const pump = (name: string) => {
    if (held.has(name)) return;
    const next = lines.get(name)?.shift();
    if (!next) return;
    held.add(name);
    void Promise.resolve(next.cb({})).then(() => {
      held.delete(name);
      next.done();
      pump(name);
    });
  };
  return {
    request(name, options, cb) {
      return new Promise<void>((done) => {
        const entry = { cb, done };
        const line = lines.get(name) ?? [];
        line.push(entry);
        lines.set(name, line);
        options.signal?.addEventListener('abort', () => {
          const i = line.indexOf(entry);
          if (i >= 0) {
            line.splice(i, 1);
            done();
          }
        });
        pump(name);
      });
    },
  };
}

function fakeDoc(initial: DocumentVisibilityState = 'visible') {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: initial,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    set(state: DocumentVisibilityState) {
      doc.visibilityState = state;
      for (const fn of [...listeners]) fn();
    },
  };
  return doc;
}

function tab(fetchImpl: typeof fetch, opts: ConstructorParameters<typeof LiveTabCoordinator>[1], id: string) {
  const doc = fakeDoc();
  const client = new LiveStreamClient({ fetchImpl, minRetryMs: 10, heartbeatMs: 10_000, doc: doc as unknown as Document });
  const signals: LiveSignal[] = [];
  client.subscribe((s) => signals.push(s));
  const coordinator = new LiveTabCoordinator(client, { doc: doc as unknown as Document, win: null, tabId: id, ...opts });
  return { client, signals, coordinator, doc };
}

const READY = 'event: ready\ndata: {}\n\n';
const CHANGE = 'event: change\ndata: {"changes":[{"kind":"line","topics":["quotations","quotation:i1"]}],"at":"x"}\n\n';

test('tokenSubject reads the user from the token, so two users never share a stream', () => {
  assert.equal(tokenSubject(token('u-7')), 'u-7');
  assert.equal(tokenSubject('not a token'), 'anonymous');
});

test('Web Locks: one stream for all tabs, relayed to the others; the next tab takes over when the leader closes', async () => {
  const net = streamingFetch();
  const bus = fakeBus();
  const locks = fakeLocks();
  const tabs = ['a', 'b', 'c'].map((id) => tab(net.impl, { locks, channelFactory: bus.factory }, id));
  for (const t of tabs) t.coordinator.start(token('u1'));
  await waitFor(() => net.opened.length === 1, 'the leader stream');
  await sleep(30);
  assert.equal(net.opened.length, 1, 'one connection for three tabs (HTTP/1.1 allows six per host)');
  const [leader, ...followers] = tabs;
  assert.equal(leader.coordinator.mode, 'leader');
  assert.deepEqual(followers.map((f) => f.coordinator.mode), ['follower', 'follower']);

  net.opened[0].push(READY);
  await waitFor(() => tabs.every((t) => t.client.status === 'live'), 'every tab live');
  net.opened[0].push(CHANGE);
  const change: LiveSignal = { type: 'change', change: { kind: 'line', topics: ['quotations', 'quotation:i1'] } };
  await waitFor(() => tabs.every((t) => t.signals.length === 1), 'the change in every tab');
  for (const t of tabs) assert.deepEqual(t.signals, [change]);

  // The leader tab closes: the next tab in line opens the stream, and every page resyncs once it is live.
  leader.coordinator.stop();
  await waitFor(() => net.open().length === 1 && net.opened.length === 2, 'the hand-over stream');
  assert.equal(net.opened[0].aborted, true);
  assert.equal(followers[0].coordinator.mode, 'leader');
  net.opened[1].push(READY);
  await waitFor(() => followers.every((f) => f.signals.at(-1)?.type === 'resync'), 'a resync in the remaining tabs');
  assert.equal(followers[1].client.status, 'live');
  assert.equal(leader.signals.length, 1, 'the closed tab hears nothing more');
  for (const t of followers) t.coordinator.stop();
  assert.equal(net.open().length, 0);
});

test('a hidden or new follower learns the current status from the leader', async () => {
  const net = streamingFetch();
  const bus = fakeBus();
  const locks = fakeLocks();
  const a = tab(net.impl, { locks, channelFactory: bus.factory }, 'a');
  a.coordinator.start(token('u1'));
  await waitFor(() => net.opened.length === 1, 'the stream');
  net.opened[0].push(READY);
  await waitFor(() => a.client.status === 'live', 'live');
  const late = tab(net.impl, { locks, channelFactory: bus.factory }, 'z');
  late.coordinator.start(token('u1'));
  await waitFor(() => late.client.status === 'live', 'the late tab told the leader is live');
  assert.equal(net.opened.length, 1);
  a.coordinator.stop();
  late.coordinator.stop();
});

test('BroadcastChannel only: the tabs elect one leader by heartbeat, and replace it when it closes', async () => {
  const net = streamingFetch();
  const bus = fakeBus();
  const tabs = ['t2', 't1', 't3'].map((id) => tab(net.impl, { locks: null, channelFactory: bus.factory, heartbeatMs: 20 }, id));
  for (const t of tabs) t.coordinator.start(token('u1'));
  await waitFor(() => net.opened.length >= 1, 'a leader stream');
  await sleep(150);
  assert.equal(net.open().length, 1, 'one stream');
  const leaders = tabs.filter((t) => t.coordinator.mode === 'leader');
  assert.equal(leaders.length, 1);
  net.open()[0].push(READY);
  await waitFor(() => tabs.every((t) => t.client.status === 'live'), 'every tab live');

  leaders[0].coordinator.stop();
  await waitFor(() => tabs.filter((t) => t.coordinator.mode === 'leader').length === 1 && net.open().length === 1, 'a new leader');
  await sleep(100);
  assert.equal(net.open().length, 1, 'still one stream after the hand-over');
  for (const t of tabs) t.coordinator.stop();
});

/** A hidden leader tab whose timers the browser throttles: its heartbeat stops, its channel still delivers. */
const throttleTimer = (t: ReturnType<typeof tab>) => clearInterval((t.coordinator as unknown as { electionTimer: ReturnType<typeof setInterval> }).electionTimer);

test('BroadcastChannel only (plain HTTP, no Web Locks): a throttled leader sets off no claim storm and keeps the lead', async () => {
  const net = streamingFetch();
  const bus = fakeBus(2);
  const hb = 40;
  const tabs = ['t1', 't2', 't3', 't4', 't5'].map((id) => tab(net.impl, { locks: null, channelFactory: bus.factory, heartbeatMs: hb }, id));
  for (const t of tabs) t.coordinator.start(token('u1'));
  await waitFor(() => tabs.filter((t) => t.coordinator.mode === 'leader').length === 1 && net.open().length === 1, 'one leader');
  await sleep(hb * 4);
  const leader = tabs.find((t) => t.coordinator.mode === 'leader')!;
  net.open()[0].push(READY);
  await waitFor(() => tabs.every((t) => t.client.status === 'live'), 'every tab live');

  throttleTimer(leader);
  bus.reset();
  const ms = 1500;
  await sleep(ms);
  const total = bus.total();
  // Every 2.5 heartbeats the followers lose the heartbeat and claim (4 claims), the leader answers once:
  // about 5 messages per 100 ms. Before the fix claims and answers crossing in flight multiplied without end.
  const cap = Math.ceil(ms / (hb * 2.5)) * 10;
  assert.ok(total <= cap, `${total} messages in ${ms} ms (cap ${cap}): ${JSON.stringify(bus.posted)}`);
  assert.ok((bus.posted.claim ?? 0) > 0, 'the followers did notice the quiet leader');
  assert.equal(leader.coordinator.mode, 'leader', 'the leader is alive: it keeps the lead');
  assert.equal(tabs.filter((t) => t.coordinator.mode === 'leader').length, 1);
  assert.equal(net.open().length, 1, 'still one stream');
  assert.ok(tabs.every((t) => t.client.status === 'live'), 'no tab fell back to polling');
  for (const t of tabs) t.coordinator.stop();
});

test('BroadcastChannel only: when the leader tab really goes away (no goodbye), one follower takes over', async () => {
  const net = streamingFetch();
  const bus = fakeBus(2);
  const hb = 40;
  const tabs = ['t1', 't2', 't3', 't4', 't5'].map((id) => tab(net.impl, { locks: null, channelFactory: bus.factory, heartbeatMs: hb }, id));
  for (const t of tabs) t.coordinator.start(token('u1'));
  await waitFor(() => tabs.filter((t) => t.coordinator.mode === 'leader').length === 1 && net.open().length === 1, 'one leader');
  await sleep(hb * 4);
  const leader = tabs.find((t) => t.coordinator.mode === 'leader')!;
  // A crash: the timer, the channel and the stream go at once, and no goodbye is said.
  throttleTimer(leader);
  const channel = (leader.coordinator as unknown as { channel: ChannelLike }).channel;
  channel.onmessage = null;
  channel.close();
  leader.client.stop();
  bus.reset();
  const rest = tabs.filter((t) => t !== leader);
  await waitFor(() => rest.filter((t) => t.coordinator.mode === 'leader').length === 1 && net.open().length === 1, 'a new leader', 3000);
  await sleep(hb * 6);
  assert.equal(rest.filter((t) => t.coordinator.mode === 'leader').length, 1, 'one leader, still');
  assert.equal(net.open().length, 1, 'one stream');
  assert.ok(bus.total() < 120, `the hand-over took ${bus.total()} messages: ${JSON.stringify(bus.posted)}`);
  net.open()[0].push(READY);
  await waitFor(() => rest.every((t) => t.client.status === 'live'), 'the remaining tabs live again');
  for (const t of tabs) t.coordinator.stop();
});

test("a follower relays the current leader's status only (not a second leader's for a moment)", async () => {
  const net = streamingFetch();
  const bus = fakeBus();
  const follower = tab(net.impl, { locks: null, channelFactory: bus.factory, heartbeatMs: 1000 }, 'f');
  const other = bus.factory(`energya-live:u1`);
  follower.coordinator.start(token('u1'));
  other.postMessage({ type: 'leader', from: 'L' });
  await sleep(10);
  assert.equal(follower.coordinator.mode, 'follower');
  other.postMessage({ type: 'status', from: 'Z', status: 'live' });
  await sleep(10);
  assert.equal(follower.client.status, 'connecting', 'not the leader: ignored');
  other.postMessage({ type: 'status', from: 'L', status: 'live' });
  await waitFor(() => follower.client.status === 'live', "the leader's status");
  follower.coordinator.stop();
  other.close();
});

test('without BroadcastChannel a hidden tab closes its stream after a grace period and resyncs when shown', async () => {
  const net = streamingFetch();
  const t = tab(net.impl, { locks: null, channelFactory: null, hiddenGraceMs: 20 }, 'solo');
  t.coordinator.start(token('u1'));
  assert.equal(t.coordinator.mode, 'solo');
  await waitFor(() => net.opened.length === 1, 'the stream');
  net.opened[0].push(READY);
  await waitFor(() => t.client.status === 'live', 'live');
  t.doc.set('hidden');
  await sleep(5);
  assert.equal(net.open().length, 1, 'kept during the grace period');
  await waitFor(() => net.open().length === 0, 'closed when hidden');
  t.doc.set('visible');
  await waitFor(() => net.opened.length === 2, 'reopened when shown');
  net.opened[1].push(READY);
  await waitFor(() => t.signals.at(-1)?.type === 'resync', 'a resync for what was missed');
  t.coordinator.stop();
});

test('an evicted stream does not reconnect until the tab is shown again', async () => {
  const net = streamingFetch();
  const doc = fakeDoc();
  const client = new LiveStreamClient({ fetchImpl: net.impl, minRetryMs: 5, heartbeatMs: 10_000, doc: doc as unknown as Document });
  client.start('tok');
  await waitFor(() => net.opened.length === 1, 'the stream');
  net.opened[0].push(READY);
  await waitFor(() => client.status === 'live', 'live');
  net.opened[0].push('event: evicted\ndata: {"reason":"too-many-streams"}\n\n');
  net.opened[0].end();
  await waitFor(() => client.status === 'down', 'down');
  await sleep(80);
  assert.equal(net.opened.length, 1, 'no reconnect (it would evict another stream in turn)');
  doc.set('hidden');
  doc.set('visible');
  await waitFor(() => net.opened.length === 2, 'reconnected when shown');
  client.stop();
});

test('a host that cannot hold streams (503 + unavailable header) is polled, and the stream is retried only rarely', async () => {
  let calls = 0;
  const fetchImpl = (async () => {
    calls += 1;
    return new Response('{}', { status: 503, headers: { 'x-live-unavailable': '1' } });
  }) as unknown as typeof fetch;
  const client = new LiveStreamClient({ fetchImpl, minRetryMs: 5, maxRetryMs: 10, unavailableRetryMs: 10_000, doc: null });
  let refetches = 0;
  const live = createLiveRefresh(['quotations'], () => (refetches += 1), { client, debounceMs: 1, fallbackMs: 30, resyncMs: 0, minIntervalMs: 0, guardEditing: false });
  client.start('tok');
  await sleep(200);
  assert.equal(calls, 1, 'not retried every few milliseconds');
  assert.equal(client.status, 'down');
  assert.ok(refetches >= 4, `pages poll meanwhile (${refetches})`);
  live.dispose();
  client.stop();
});

test('the fallback poll still fires while the stream keeps reconnecting (flap)', async () => {
  const fetchImpl = (async () => {
    await sleep(5);
    return new Response('no', { status: 503 });
  }) as unknown as typeof fetch;
  const client = new LiveStreamClient({ fetchImpl, minRetryMs: 30, maxRetryMs: 30, doc: null });
  let refetches = 0;
  const live = createLiveRefresh(['quotations'], () => (refetches += 1), { client, debounceMs: 1, fallbackMs: 50, resyncMs: 0, minIntervalMs: 0, guardEditing: false });
  client.start('tok');
  await sleep(400);
  live.dispose();
  client.stop();
  // Retry every 30 ms flips the status faster than the 50 ms poll: before the fix the poll never fired.
  assert.ok(refetches >= 5, `polled ${refetches} times in 400 ms`);
});

test('list screens refetch at most once per minimum interval: first change at once, one more at its end', async () => {
  const client = new LiveStreamClient({ doc: null });
  let refetches = 0;
  const live = createLiveRefresh(['quotations'], () => (refetches += 1), { client, debounceMs: 1, fallbackMs: 0, resyncMs: 0, minIntervalMs: 80, guardEditing: false });
  const change = () => client.emit({ type: 'change', change: { kind: 'quotation', topics: ['quotations'] } });
  change();
  await sleep(15);
  assert.equal(refetches, 1, 'leading edge');
  for (let i = 0; i < 4; i += 1) {
    change();
    await sleep(10);
  }
  assert.equal(refetches, 1, 'held within the interval');
  await sleep(100);
  assert.equal(refetches, 2, 'one trailing refetch covers the burst');
  live.dispose();
  // A record page has no minimum interval by default.
  let record = 0;
  const page = createLiveRefresh(['quotation:i1'], () => (record += 1), { client, debounceMs: 1, fallbackMs: 0, resyncMs: 0, guardEditing: false });
  client.emit({ type: 'change', change: { kind: 'line', topics: ['quotation:i1'] } });
  await sleep(10);
  client.emit({ type: 'change', change: { kind: 'line', topics: ['quotation:i1'] } });
  await sleep(10);
  assert.equal(record, 2);
  page.dispose();
});
