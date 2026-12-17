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
