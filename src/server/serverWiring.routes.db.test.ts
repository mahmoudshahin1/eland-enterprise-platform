import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { Express } from 'express';
import { createCostFixture, type CostFixture } from '../testSupport/customerCostFixture';
import { signTestToken } from './auth';
import { testPerson } from './costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from './db';
import { PLAIN_FAILURE } from './errorDetailGuard';
import { resetLoginRateLimitForTests } from './httpSecurity';
import { ensureIdentitySeed } from './identityService';

dotenv.config();

/** The protections as the running application puts them together (server.ts). Each one has its own test of how it works; here it is seen to be in place. */
describe('The protections are in place on the running application', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const env = { ...process.env };
  let app: Express;
  let server: Server;
  let base = '';
  let engineer = '';
  let fixture: CostFixture;

  before(async () => {
    process.env.VERCEL = '1';
    delete process.env.TRUST_PROXY;
    await ensureIdentitySeed();
    fixture = await createCostFixture(getPrisma()!);
    const person = await testPerson(`SW${Date.now().toString(36)}`, 'engineer', 'TECHNICAL_OFFICE_ENGINEER');
    const session = await getPrisma()!.userSession.create({ data: { userId: person.id!, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3600_000) } });
    engineer = signTestToken({ ...person, sessionId: session.id });
    ({ app } = (await import('../../server')) as { app: Express });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  });
  beforeEach(() => {
    for (const key of ['LOGIN_RATE_LIMIT', 'LOGIN_RATE_MAX', 'REQUEST_RATE_LIMIT', 'REQUEST_RATE_MAX', 'REQUEST_RATE_MAX_SIGNED_OUT']) delete process.env[key];
    resetLoginRateLimitForTests();
  });
  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    if (env.VERCEL === undefined) delete process.env.VERCEL;
    resetLoginRateLimitForTests();
    await disconnectPrisma();
  });
  const post = (path: string, body: unknown, token?: string, headers: Record<string, string> = {}) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

  it('the health page says yes or no, never where the database is', async () => {
    const answer = (await (await fetch(`${base}/health`)).json()) as { database: object };
    assert.deepEqual(answer.database, { ok: true, postgresql: true, prisma: true });
  });

  it('sign-in, forgotten passwords, new passwords and reset codes are limited, by the caller\'s real address', async () => {
    assert.equal(app.get('trust proxy'), false);
    Object.assign(process.env, { LOGIN_RATE_LIMIT: 'true', LOGIN_RATE_MAX: '1' });
    for (const [path, body, tries] of [['/auth/login', { email: 'x@y', password: 'z' }, 1], ['/auth/forgot-password', { email: 'x@y' }, 1], ['/auth/reset-password', { token: 'x', newPassword: 'y' }, 10]] as const) {
      const answers = [];
      // Another address written in the header does not make another caller.
      for (let i = 0; i <= tries; i += 1) answers.push((await post(path, body, undefined, { 'x-forwarded-for': `10.0.0.${i}` })).status);
      assert.equal(answers.slice(0, tries).includes(429), false, path);
      assert.equal(answers.at(-1), 429, path);
    }
    const change = () => post('/auth/change-password', { currentPassword: 'x', newPassword: 'long enough 1' }, engineer);
    assert.notEqual((await change()).status, 429);
    assert.equal((await change()).status, 429);
  });

  it('requests are counted, for the signed in and for strangers', async () => {
    Object.assign(process.env, { REQUEST_RATE_LIMIT: 'true', REQUEST_RATE_MAX: '2', REQUEST_RATE_MAX_SIGNED_OUT: '1' });
    const me = () => fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${engineer}` } }).then((r) => r.status);
    assert.deepEqual([await me(), await me(), await me()], [200, 200, 429]);
    assert.deepEqual([(await fetch(`${base}/health`)).status, (await fetch(`${base}/health`)).status], [200, 429]);
  });

  it('a large request is read only from somebody signed in, and a broken one answers in plain words', async () => {
    const large = { note: 'x'.repeat(400_000) };
    assert.equal((await post('/auth/login', large)).status, 413);
    assert.equal((await post('/inquiries', large, 'an ended session')).status, 401);
    assert.notEqual((await post('/custom-cable-requests/library/read', { files: [], pad: 'x'.repeat(20_000_000) }, engineer)).status, 413);
    assert.equal((await post('/inquiries', { pad: 'x'.repeat(20_000_000) }, fixture.a.token)).status, 413);
    const broken = await post('/auth/login', '{"email":');
    assert.equal(broken.status, 400);
    assert.deepEqual(await broken.json(), { error: 'The request could not be read.', code: 'BAD_REQUEST' });
  });

  it('a failure of the database is not told to the caller', async () => {
    const answer = await fetch(`${base}/inquiries?status=NO_SUCH_STATUS`, { headers: { authorization: `Bearer ${fixture.a.token}` } });
    const text = await answer.text();
    assert.doesNotMatch(text, /prisma|invocation|enum/i);
    if (answer.status >= 500) assert.match(text, new RegExp(PLAIN_FAILURE.slice(0, 20)));
  });

  it('the answer to a forgotten password does not wait for the search', async () => {
    const times: number[] = [];
    for (const email of [`nobody-${randomUUID()}@test.local`, (await getPrisma()!.userAccount.findUniqueOrThrow({ where: { id: fixture.a.userId } })).email]) {
      const started = performance.now();
      const answer = (await (await post('/auth/forgot-password', { email })).json()) as { success: boolean };
      times.push(performance.now() - started);
      assert.equal(answer.success, true);
    }
    assert.ok(Math.abs(times[0] - times[1]) < 200, times.join(' '));
  });
});
