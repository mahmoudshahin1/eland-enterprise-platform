import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { MAX_TRIES, type DeliveryStore, type OutboxRow } from './emailDelivery';
import { readMailConfig } from './mailConfig';
import { createOutlookBridgeRouter } from './outlookBridgeRoutes';

const TOKEN = 'b'.repeat(40);
const NOW = new Date('2026-11-25T10:00:00Z');

let rows: Array<OutboxRow & { leaseUntil?: Date | null; nextAttemptAt?: Date | null; lastError?: string }>;
const log: string[] = [];

const store: DeliveryStore = {
  findDue: async () => [],
  leaseNext: async (_now, leaseUntil) => {
    const next = rows.find((r) => r.status === 'QUEUED');
    if (!next) return null;
    next.status = 'SENDING';
    next.attempts += 1;
    next.leaseUntil = leaseUntil;
    return { ...next };
  },
  findLeased: async (id) => {
    const row = rows.find((r) => r.id === id && r.status === 'SENDING');
    return row ? { ...row } : null;
  },
  markSent: async (id) => {
    rows.find((r) => r.id === id)!.status = 'SENT';
    log.push(`sent:${id}`);
  },
  markRetry: async (id, data) => {
    const row = rows.find((r) => r.id === id)!;
    row.status = 'QUEUED';
    row.nextAttemptAt = data.nextAttemptAt;
    row.lastError = data.lastError;
    log.push(`retry:${id}`);
  },
  markFailed: async (id) => {
    rows.find((r) => r.id === id)!.status = 'FAILED';
    log.push(`failed:${id}`);
  },
};

let transport = 'outlook';
let server: Server;
let base = '';

before(async () => {
  const app = express();
  app.use(express.json());
  // A JWT-style guard in front of the app must not be needed by the bridge routes.
  app.use(
    '/api/mail/bridge',
    createOutlookBridgeRouter({
      config: () => readMailConfig({ MAIL_TRANSPORT: transport, MAIL_BRIDGE_TOKEN: TOKEN, MAIL_TEST_TO: '' } as NodeJS.ProcessEnv),
      store,
      now: () => NOW,
    })
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mail/bridge`;
});

after(() => {
  server.close();
});

const reset = () => {
  rows = [{ id: 'm1', toAddress: 'a@x.com', subject: 'Hi', bodyText: 'Body', bodyHtml: '<p>Body</p>', attempts: 0, status: 'QUEUED' }];
  log.length = 0;
  transport = 'outlook';
};
const call = (path: string, init: RequestInit & { token?: string } = {}) =>
  fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.token ? { 'x-bridge-token': init.token } : {}), ...(init.headers || {}) },
  });

describe('Outlook bridge routes', () => {
  it('wrongToken_401', async () => {
    reset();
    assert.equal((await call('/next', { token: 'nope' })).status, 401);
    assert.equal((await call('/next', { token: 'b'.repeat(39) })).status, 401);
    assert.equal((await call('/next')).status, 401);
  });

  it('validUserJwtWithoutBridgeToken_401', async () => {
    reset();
    const res = await call('/next', { headers: { authorization: 'Bearer a.valid.looking.jwt' } });
    assert.equal(res.status, 401);
  });

  it('bridgeToken_worksWithoutAnyJwt', async () => {
    reset();
    const res = await call('/next', { token: TOKEN });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { id: string; to: string[]; subject: string; html: string };
    assert.deepEqual(body, { id: 'm1', to: ['a@x.com'], subject: 'Hi', text: 'Body', html: '<p>Body</p>', attachments: [] });
  });

  it('nonOutlookTransport_404', async () => {
    reset();
    transport = 'smtp';
    assert.equal((await call('/next', { token: TOKEN })).status, 404);
    assert.equal((await call('/m1/done', { token: TOKEN, method: 'POST' })).status, 404);
  });

  it('next_leasesMail: a second call gets nothing while the first is leased', async () => {
    reset();
    assert.equal((await call('/next', { token: TOKEN })).status, 200);
    assert.equal((await call('/next', { token: TOKEN })).status, 204);
  });

  it('done_marksSent', async () => {
    reset();
    await call('/next', { token: TOKEN });
    assert.equal((await call('/m1/done', { token: TOKEN, method: 'POST' })).status, 200);
    assert.equal(rows[0].status, 'SENT');
    assert.equal((await call('/m1/done', { token: TOKEN, method: 'POST' })).status, 404, 'only a leased mail can be completed');
  });

  it('fail_requeuesWithBackoff, then FAILED after the last try', async () => {
    reset();
    await call('/next', { token: TOKEN });
    assert.equal((await call('/m1/fail', { token: TOKEN, method: 'POST', body: JSON.stringify({ error: 'Outlook is closed' }) })).status, 200);
    assert.equal(rows[0].status, 'QUEUED');
    assert.equal(rows[0].nextAttemptAt?.toISOString(), '2026-11-25T10:01:00.000Z');
    assert.equal(rows[0].lastError, 'Outlook is closed');

    rows[0].status = 'SENDING';
    rows[0].attempts = MAX_TRIES;
    await call('/m1/fail', { token: TOKEN, method: 'POST', body: JSON.stringify({}) });
    assert.equal(rows[0].status, 'FAILED');
  });
});
