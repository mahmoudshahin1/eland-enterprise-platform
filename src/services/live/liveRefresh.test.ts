import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveStreamClient, parseEventBlocks, type LiveSignal } from './liveStreamClient';
import { createLiveRefresh } from './liveRefresh';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A fetch whose stream the test writes to, one response per connect. */
function streamingFetch() {
  const opened: Array<{ push: (text: string) => void; end: () => void; headers: Record<string, string> }> = [];
  const impl = (async (_url: string, init: RequestInit) => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c) });
    const enc = new TextEncoder();
    opened.push({
      push: (text) => controller.enqueue(enc.encode(text)),
      end: () => controller.close(),
      headers: init.headers as Record<string, string>,
    });
    init.signal?.addEventListener('abort', () => {
      try {
        controller.error(new Error('aborted'));
      } catch {
        /* closed */
      }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
  return { impl, opened };
}

test('parseEventBlocks reads complete events and keeps the rest', () => {
  const { events, rest } = parseEventBlocks('retry: 5000\nevent: ready\ndata: {}\n\nevent: change\ndata: {"a":1}\n\nevent: pi');
  assert.deepEqual(events, [
    { event: 'ready', data: '{}' },
    { event: 'change', data: '{"a":1}' },
  ]);
  assert.equal(rest, 'event: pi');
});

test('the client signs the stream with the bearer token, goes live, delivers changes and resyncs after a drop', async () => {
  const { impl, opened } = streamingFetch();
  const client = new LiveStreamClient({ fetchImpl: impl, minRetryMs: 10, heartbeatMs: 10_000 });
  const signals: LiveSignal[] = [];
  client.subscribe((s) => signals.push(s));
  client.start('tok-1');
  await sleep(10);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].headers.Authorization, 'Bearer tok-1');
  opened[0].push('event: ready\ndata: {}\n\n');
  await sleep(10);
  assert.equal(client.status, 'live');
  opened[0].push('event: change\ndata: {"changes":[{"kind":"line","topics":["quotation:i1"]}],"at":"x"}\n\n');
  await sleep(10);
  assert.deepEqual(signals, [{ type: 'change', change: { kind: 'line', topics: ['quotation:i1'] } }]);

  opened[0].end();
  await sleep(5);
  assert.equal(client.status, 'down');
  await sleep(30);
  assert.equal(opened.length, 2, 'reconnects after a short wait');
  opened[1].push('event: ready\ndata: {}\n\n');
  await sleep(10);
  assert.equal(client.status, 'live');
  assert.deepEqual(signals.at(-1), { type: 'resync' }, 'pages catch up on what they missed');
  client.stop();
  assert.equal(client.status, 'idle');
});

test('a silent stream (no heartbeat) is treated as dead and reopened', async () => {
  const { impl, opened } = streamingFetch();
  const client = new LiveStreamClient({ fetchImpl: impl, minRetryMs: 5, heartbeatMs: 20 });
  client.start('tok');
  await sleep(5);
  opened[0].push('event: ready\ndata: {}\n\n');
  await sleep(120);
  assert.ok(opened.length >= 2, `reopened (${opened.length})`);
  client.stop();
});

test('a refetch follows a matching change once per burst, and ignores other topics', async () => {
  const client = new LiveStreamClient();
  let calls = 0;
  const live = createLiveRefresh(['quotation:i1'], () => (calls += 1), { client, debounceMs: 20, fallbackMs: 0, resyncMs: 0 });
  for (let i = 0; i < 5; i += 1) client.emit({ type: 'change', change: { kind: 'line', topics: ['quotations', 'quotation:i1'] } });
  client.emit({ type: 'change', change: { kind: 'line', topics: ['quotation:other'] } });
  await sleep(50);
  assert.equal(calls, 1);
  client.emit({ type: 'resync' });
  await sleep(50);
  assert.equal(calls, 2);
  live.dispose();
  client.emit({ type: 'change', change: { kind: 'line', topics: ['quotation:i1'] } });
  await sleep(50);
  assert.equal(calls, 2, 'nothing after dispose');
});

test('a paused screen holds the refetch and runs it when no longer paused', async () => {
  const client = new LiveStreamClient();
  let calls = 0;
  let paused = true;
  const live = createLiveRefresh(['quotations'], () => (calls += 1), { client, debounceMs: 5, fallbackMs: 0, resyncMs: 0, isPaused: () => paused });
  client.emit({ type: 'change', change: { kind: 'quotation', topics: ['quotations'] } });
  await sleep(40);
  assert.equal(calls, 0);
  paused = false;
  live.poke();
  assert.equal(calls, 1);
  live.dispose();
});

test('the screen polls at the fallback interval while the stream is not live', async () => {
  const client = new LiveStreamClient();
  let calls = 0;
  const live = createLiveRefresh(['quotations'], () => (calls += 1), { client, debounceMs: 1, fallbackMs: 25, resyncMs: 0, minIntervalMs: 0 });
  await sleep(90);
  assert.ok(calls >= 2, `polled ${calls} times`);
  live.dispose();
});
