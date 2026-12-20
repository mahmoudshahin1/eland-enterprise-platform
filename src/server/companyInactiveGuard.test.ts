/**
 * A6 review round 1, finding 1: notifications, the live stream and /api/auth/me must answer a customer of an INACTIVE
 * company with 403 COMPANY_INACTIVE, and an open live stream must end once the company is deactivated.
 * No database: the company check is injected.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type { RequestActor } from './auth';
import { actorCompanyIsInactive, COMPANY_INACTIVE_FORBIDDEN_BODY, refuseIfCompanyInactive } from './companyInactiveGuard';
import { COMPANY_INACTIVE_SIGN_IN_MESSAGE } from './customerCompanyStatus';
import { LiveHub } from './live/liveHub';
import { createLiveRouter } from './live/liveRoutes';

const customer = { id: 'u-cust', userType: 'customer' } as RequestActor;
const staffActor = { id: 'u-staff', userType: 'internal' } as RequestActor;

function fakeRes() {
  const out: { status?: number; body?: unknown } = {};
  return {
    out,
    status(code: number) {
      out.status = code;
      return { json: (body: unknown) => (out.body = body) };
    },
  };
}

test('the guard refuses a customer of an INACTIVE company with 403 and the clear message', async () => {
  const res = fakeRes();
  assert.equal(await refuseIfCompanyInactive(customer, res, async () => true), true);
  assert.equal(res.out.status, 403);
  assert.deepEqual(res.out.body, { error: COMPANY_INACTIVE_SIGN_IN_MESSAGE, code: 'COMPANY_INACTIVE' });
});

test('the guard lets a customer of an ACTIVE company through and writes nothing', async () => {
  const res = fakeRes();
  assert.equal(await refuseIfCompanyInactive(customer, res, async () => false), false);
  assert.equal(res.out.status, undefined);
});

test('the guard never refuses staff and never asks the company check for them', async () => {
  let asked = false;
  const res = fakeRes();
  assert.equal(await refuseIfCompanyInactive(staffActor, res, async () => ((asked = true), true)), false);
  assert.equal(asked, false);
  assert.equal(res.out.status, undefined);
});

test('the guard fails closed when the company check throws', async () => {
  assert.equal(await actorCompanyIsInactive(customer, async () => { throw new Error('db down'); }), true);
});

test('notifications (list, read, read-all, catalog) and /api/auth/me call the guard before any work', () => {
  const notifications = readFileSync(new URL('./notificationRoutes.ts', import.meta.url), 'utf8');
  for (const route of ["get('/catalog'", "get('/',", "post('/:id/read'", "post('/read-all'"]) {
    const start = notifications.indexOf(`notificationRouter.${route}`);
    assert.ok(start >= 0, `route ${route} exists`);
    const next = notifications.indexOf('notificationRouter.', start + 1);
    const body = notifications.slice(start, next < 0 ? undefined : next);
    assert.match(body, /refuseIfCompanyInactive\(actor, res\)/, `${route} calls the guard`);
  }
  const auth = readFileSync(new URL('./identityAuthRoutes.ts', import.meta.url), 'utf8');
  const me = auth.slice(auth.indexOf("identityAuthRouter.get('/me'"));
  const guardAt = me.indexOf('refuseIfCompanyInactive(actor, res)');
  assert.ok(guardAt > 0 && guardAt < me.indexOf('getMe('), '/me refuses before reading the profile');
});

let server: Server;
let base = '';
let closed = false;
const hub = new LiveHub({ windowMs: 20, heartbeatMs: 1000 });

before(async () => {
  const app = express();
  const actors: Record<string, RequestActor> = { 'Bearer cust': customer, 'Bearer staff': staffActor };
  app.use(
    '/api/live',
    createLiveRouter(hub, {
      recheckMs: 30,
      resolveActor: async (h) => actors[h ?? ''] ?? ({} as RequestActor),
      companyClosesAccess: async () => closed,
    }),
  );
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/live/stream`;
});

after(() => {
  hub.closeAll();
  server?.close();
});

test('live stream: a customer of an INACTIVE company gets 403 and no stream', async () => {
  closed = true;
  const res = await fetch(base, { headers: { Authorization: 'Bearer cust' } });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { ...COMPANY_INACTIVE_FORBIDDEN_BODY });
});

test('live stream: staff still open a stream while a customer company is INACTIVE', async () => {
  closed = true;
  const controller = new AbortController();
  const res = await fetch(base, { headers: { Authorization: 'Bearer staff' }, signal: controller.signal });
  assert.equal(res.status, 200);
  controller.abort();
});

test('live stream: an open customer stream ends at the next re-check after the company is deactivated', async () => {
  closed = false;
  const res = await fetch(base, { headers: { Authorization: 'Bearer cust' } });
  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  await reader.read(); // the ready event
  closed = true;
  const ended = await Promise.race([
    (async () => {
      for (;;) if ((await reader.read()).done) return true;
    })(),
    new Promise<boolean>((r) => setTimeout(() => r(false), 3000)),
  ]);
  assert.equal(ended, true, 'the stream ended');
});
