/**
 * Live refresh end to end on a real database and a real HTTP stream: sign-in required, writes through the
 * Prisma client publish change notes to the right users, a rolled-back transaction publishes nothing, and
 * a closed stream is cleaned up.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import { PrismaClient } from '@prisma/client';
import { signTestToken } from '../auth';
import { LiveHub } from './liveHub';
import { withLivePublishing } from './livePublisher';
import { createLiveRouter } from './liveRoutes';
import type { LiveMessage } from '../../domain/liveTopics';

const hasDb = Boolean(process.env.DATABASE_URL);
const hub = new LiveHub({ windowMs: 20, heartbeatMs: 200 });
const base = hasDb ? new PrismaClient() : (null as unknown as PrismaClient);
const db = hasDb ? withLivePublishing(base, hub) : (null as unknown as PrismaClient);
let server: Server;
let url = '';

before(async () => {
  const app = express();
  app.use('/api/live', createLiveRouter(hub));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/live/stream`;
});

after(async () => {
  hub.closeAll();
  server?.close();
  if (hasDb) await base.$disconnect();
});

/** Opens a stream and collects its events. */
async function openStream(token: string) {
  const controller = new AbortController();
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal });
  const events: Array<{ event: string; data: unknown }> = [];
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buffer += decoder.decode(value, { stream: true });
        let cut;
        while ((cut = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
          const data = /^data: (.*)$/m.exec(block)?.[1];
          events.push({ event, data: data ? JSON.parse(data) : null });
        }
      }
    } catch {
      /* aborted */
    }
  })();
  return {
    res,
    events,
    changes: () => events.filter((e) => e.event === 'change').map((e) => e.data as LiveMessage),
    close: async () => {
      controller.abort();
      await pump;
    },
  };
}

const waitFor = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 15));
};
const settle = () => new Promise((r) => setTimeout(r, 120));

test('the stream refuses a request without a valid sign-in', { skip: !hasDb }, async () => {
  const res = await fetch(url);
  assert.equal(res.status, 401);
  const bad = await fetch(url, { headers: { Authorization: 'Bearer not-a-token' } });
  assert.equal(bad.status, 401);
});

test('the stream opens with event-stream headers, a ready event and heartbeats', { skip: !hasDb }, async () => {
  const s = await openStream(signTestToken({ id: 'live-u-hb', userType: 'internal', roles: [] }));
  assert.equal(s.res.status, 200);
  assert.match(s.res.headers.get('content-type') ?? '', /text\/event-stream/);
  assert.match(s.res.headers.get('cache-control') ?? '', /no-transform/);
  assert.equal(s.res.headers.get('x-accel-buffering'), 'no');
  await waitFor(() => s.events.some((e) => e.event === 'ping'));
  assert.equal(s.events[0].event, 'ready');
  assert.ok(s.events.some((e) => e.event === 'ping'));
  await s.close();
});

test('a line write reaches internal streams as its quotation, not customers; a rollback publishes nothing', { skip: !hasDb }, async () => {
  const line = await base.commercialInquiryLine.findFirst({ select: { id: true, inquiryId: true, lineNumber: true } });
  if (!line) return;
  const staff = await openStream(signTestToken({ id: 'live-u-staff', userType: 'internal', roles: ['SALES_ENGINEER'] }));
  const customer = await openStream(signTestToken({ id: 'live-u-cust', userType: 'customer', roles: ['CUSTOMER'] }));
  await waitFor(() => staff.events.length > 0 && customer.events.length > 0);

  // Rolled back: nothing goes out.
  await assert.rejects(
    db.$transaction(async (tx) => {
      await tx.commercialInquiryLine.update({ where: { id: line.id }, data: { lineNumber: line.lineNumber } });
      throw new Error('roll back');
    })
  );
  await settle();
  assert.equal(staff.changes().length, 0, 'a rolled-back write publishes nothing');

  // Committed: the line is announced as its quotation.
  await db.$transaction(async (tx) => {
    await tx.commercialInquiryLine.update({ where: { id: line.id }, data: { lineNumber: line.lineNumber } });
  });
  await waitFor(() => staff.changes().length > 0);
  const topics = staff.changes().flatMap((m) => m.changes.flatMap((c) => c.topics));
  assert.ok(topics.includes(`quotation:${line.inquiryId}`), `topics: ${topics.join(', ')}`);
  await settle();
  assert.equal(customer.changes().length, 0, 'customers never hear about records');
  await staff.close();
  await customer.close();
});

test('a new notification rings only its own user', { skip: !hasDb }, async () => {
  const user = await base.userAccount.findFirst({ where: { userType: 'internal' }, select: { id: true } });
  if (!user) return;
  const session = await base.userSession.create({
    data: { userId: user.id, refreshTokenHash: `live-test-${Date.now()}-${Math.random()}`, expiresAt: new Date(Date.now() + 3600_000) },
  });
  const mine = await openStream(signTestToken({ id: user.id, sessionId: session.id, userType: 'internal', roles: [] }));
  const other = await openStream(signTestToken({ id: 'live-u-other', userType: 'internal', roles: [] }));
  await waitFor(() => mine.events.length > 0 && other.events.length > 0);
  assert.equal(mine.res.status, 200);
  const row = await db.userNotification.create({
    data: { userAccountId: user.id, title: 'Live test', message: 'Live test', eventCode: 'LIVE_TEST' },
  });
  try {
    await waitFor(() => mine.changes().length > 0);
    assert.deepEqual(mine.changes()[0].changes, [{ kind: 'notification', topics: ['notifications'] }]);
    await settle();
    assert.equal(other.changes().length, 0);
  } finally {
    await base.userNotification.delete({ where: { id: row.id } });
    await base.userSession.delete({ where: { id: session.id } });
    await mine.close();
    await other.close();
  }
});

test('a closed stream is removed from the hub', { skip: !hasDb }, async () => {
  const s = await openStream(signTestToken({ id: 'live-u-close', userType: 'internal', roles: [] }));
  await waitFor(() => hub.connectionsOf('live-u-close') === 1);
  assert.equal(hub.connectionsOf('live-u-close'), 1);
  await s.close();
  await waitFor(() => hub.connectionsOf('live-u-close') === 0);
  assert.equal(hub.connectionsOf('live-u-close'), 0);
});

/** A client whose hub records what is published (no stream needed). */
function recordingClient() {
  const published: string[][] = [];
  const recHub = new LiveHub({ windowMs: 5 });
  recHub.publish = (changes) => {
    const list = Array.isArray(changes) ? changes : [changes];
    if (list.length) published.push(list.map((c) => c.kind));
  };
  return { client: withLivePublishing(base, recHub), published };
}

test('a write left running after its transaction settled still publishes', { skip: !hasDb }, async () => {
  const inq = await base.commercialInquiry.findFirst({ select: { id: true } });
  if (!inq) return;
  const { client, published } = recordingClient();
  let later: Promise<unknown> | null = null;
  await client.$transaction(async () => {
    later = new Promise((r) => setTimeout(r, 30)).then(() => client.commercialInquiry.update({ where: { id: inq.id }, data: { updatedAt: new Date() } }));
  });
  assert.equal(published.length, 0, 'nothing written inside the transaction');
  await later;
  assert.deepEqual(published, [['quotation']], 'the late write is published directly, not lost in a closed buffer');
});

test('a nested $transaction publishes on its own commit even when the outer one rolls back', { skip: !hasDb }, async () => {
  // Two different rows: the inner transaction runs on its own connection and
  // would otherwise wait on the outer one's row lock.
  const [inq, other] = await base.commercialInquiry.findMany({ select: { id: true }, take: 2 });
  if (!inq || !other) return;
  const { client, published } = recordingClient();
  await assert.rejects(
    client.$transaction(async (tx) => {
      await tx.commercialInquiry.update({ where: { id: inq.id }, data: { updatedAt: new Date() } });
      await client.$transaction(async (inner) => {
        await inner.commercialInquiry.update({ where: { id: other.id }, data: { updatedAt: new Date() } });
      });
      assert.equal(published.length, 1, 'the inner transaction committed and published');
      throw new Error('outer rolls back');
    })
  );
  assert.deepEqual(published, [['quotation']], 'the rolled-back outer write is not published');
  // Reads are not hooked and publish nothing.
  await client.commercialInquiry.findUnique({ where: { id: inq.id }, select: { id: true } });
  assert.equal(published.length, 1);
});

test('a host that cannot hold streams answers 503 with the unavailable header', async () => {
  const app = express();
  app.use('/api/live', createLiveRouter(new LiveHub()));
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const previous = process.env.VERCEL;
  process.env.VERCEL = '1';
  try {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/live/stream`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('x-live-unavailable'), '1');
    assert.equal(((await res.json()) as { code: string }).code, 'LIVE_UNAVAILABLE');
  } finally {
    if (previous === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous;
    srv.close();
  }
});

test('an open stream ends when its session is revoked (re-checked every few heartbeats)', { skip: !hasDb }, async () => {
  const user = await base.userAccount.findFirst({ where: { userType: 'internal', isActive: true }, select: { id: true } });
  if (!user) return;
  const recheckHub = new LiveHub({ heartbeatMs: 1000 });
  const app = express();
  app.use('/api/live', createLiveRouter(recheckHub, { recheckMs: 40 }));
  const srv = app.listen(0);
  await new Promise((r) => srv.once('listening', r));
  const session = await base.userSession.create({
    data: { userId: user.id, refreshTokenHash: `live-recheck-${Date.now()}-${Math.random()}`, expiresAt: new Date(Date.now() + 3600_000) },
  });
  const controller = new AbortController();
  try {
    const res = await fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/live/stream`, {
      headers: { Authorization: `Bearer ${signTestToken({ id: user.id, sessionId: session.id, userType: 'internal', roles: [] })}` },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    const reader = res.body!.getReader();
    await reader.read(); // ready
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(recheckHub.connectionsOf(user.id), 1, 'a valid session keeps its stream');
    await base.userSession.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    let ended = false;
    const deadline = Date.now() + 2000;
    while (!ended && Date.now() < deadline) {
      const chunk = await Promise.race([reader.read(), new Promise<{ done: boolean }>((r) => setTimeout(() => r({ done: false }), 100))]);
      ended = chunk.done;
    }
    assert.ok(ended, 'the stream ended after the session was revoked');
    assert.equal(recheckHub.connectionsOf(user.id), 0);
  } finally {
    controller.abort();
    recheckHub.closeAll();
    srv.close();
    await base.userSession.delete({ where: { id: session.id } });
  }
});
