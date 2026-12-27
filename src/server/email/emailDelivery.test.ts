import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_TRIES,
  applyTestMode,
  deliverOutboxRow,
  drainDueEmails,
  nextAttemptAfter,
  type DeliveryStore,
  type Mailer,
  type OutboundMessage,
  type OutboxRow,
} from './emailDelivery';
import { readMailConfig } from './mailConfig';

const NOW = new Date('2026-11-25T10:00:00Z');
const smtpEnv = { SMTP_HOST: 'smtp.example.com', SMTP_FROM: 'connect@energyacables.com' } as NodeJS.ProcessEnv;

function row(over: Partial<OutboxRow> = {}): OutboxRow {
  return { id: 'm1', toAddress: 'a@x.com', subject: 'Hello', bodyText: 'Body', bodyHtml: '<p>Body</p>', attempts: 0, status: 'QUEUED', ...over };
}

function fakeStore(due: OutboxRow[] = []) {
  const calls: Array<{ op: string; id: string; data: Record<string, unknown> }> = [];
  const store: DeliveryStore = {
    findDue: async () => due,
    markSent: async (id, data) => void calls.push({ op: 'sent', id, data }),
    markRetry: async (id, data) => void calls.push({ op: 'retry', id, data }),
    markFailed: async (id, data) => void calls.push({ op: 'failed', id, data }),
    leaseNext: async () => null,
    findLeased: async () => null,
  };
  return { store, calls };
}

const okMailer = (sink: OutboundMessage[] = []): Mailer => ({ send: async (m) => void sink.push(m) });
const failingMailer: Mailer = { send: async () => { throw new Error('connect ECONNREFUSED'); } };

describe('e-mail delivery', () => {
  it('success_marksSent with the Energya sender name', async () => {
    const { store, calls } = fakeStore();
    const sent: OutboundMessage[] = [];
    const outcome = await deliverOutboxRow(row(), { config: readMailConfig(smtpEnv), mailer: okMailer(sent), store, now: () => NOW });
    assert.equal(outcome, 'SENT');
    assert.equal(calls[0].op, 'sent');
    assert.equal(calls[0].data.attempts, 1);
    assert.equal(sent[0].from, 'Energya Connect <connect@energyacables.com>');
    assert.deepEqual(sent[0].to, ['a@x.com']);
    assert.equal(sent[0].html, '<p>Body</p>');
  });

  it('failure_schedulesRetryOneMinute', async () => {
    const { store, calls } = fakeStore();
    const outcome = await deliverOutboxRow(row(), { config: readMailConfig(smtpEnv), mailer: failingMailer, store, now: () => NOW });
    assert.equal(outcome, 'RETRY');
    assert.equal(calls[0].op, 'retry');
    assert.equal((calls[0].data.nextAttemptAt as Date).toISOString(), '2026-11-25T10:01:00.000Z');
    assert.match(String(calls[0].data.lastError), /ECONNREFUSED/);
  });

  it('back-off grows 1, 5, 15, 60 minutes', () => {
    const minutes = [1, 2, 3, 4].map((n) => (nextAttemptAfter(n, NOW).getTime() - NOW.getTime()) / 60000);
    assert.deepEqual(minutes, [1, 5, 15, 60]);
  });

  it('fifthFailure_marksFailed', async () => {
    const { store, calls } = fakeStore();
    const outcome = await deliverOutboxRow(row({ attempts: MAX_TRIES - 1 }), { config: readMailConfig(smtpEnv), mailer: failingMailer, store, now: () => NOW });
    assert.equal(outcome, 'FAILED');
    assert.equal(calls[0].op, 'failed');
    assert.equal(calls[0].data.attempts, MAX_TRIES);
  });

  it('testMode_prefixesSubject and redirects to MAIL_TEST_TO', async () => {
    const config = readMailConfig({ ...smtpEnv, MAIL_TEST_TO: 'qa@energyacables.com' });
    assert.deepEqual(applyTestMode(row(), config), { to: ['qa@energyacables.com'], subject: '[TEST for a@x.com] Hello', intended: 'a@x.com' });
    const sent: OutboundMessage[] = [];
    await deliverOutboxRow(row(), { config, mailer: okMailer(sent), store: fakeStore().store, now: () => NOW });
    assert.deepEqual(sent[0].to, ['qa@energyacables.com']);
  });

  it('drain_outlookTransport_isNoop_keepsQueued', async () => {
    const { store, calls } = fakeStore([row()]);
    const config = readMailConfig({ ...smtpEnv, MAIL_TRANSPORT: 'outlook' });
    const result = await drainDueEmails({ config, mailer: failingMailer, store, now: () => NOW });
    assert.deepEqual(result, { processed: 0, sent: 0 });
    assert.equal(calls.length, 0, 'nothing marked sent, retried or failed');
  });

  it('drain_offTransport_keepsQueued', async () => {
    const { store, calls } = fakeStore([row()]);
    const result = await drainDueEmails({ config: readMailConfig({}), mailer: null, store, now: () => NOW });
    assert.deepEqual(result, { processed: 0, sent: 0 });
    assert.equal(calls.length, 0);
  });

  it('drain sends every due mail over smtp', async () => {
    const { store, calls } = fakeStore([row({ id: 'a' }), row({ id: 'b' })]);
    const result = await drainDueEmails({ config: readMailConfig(smtpEnv), mailer: okMailer(), store, now: () => NOW });
    assert.deepEqual(result, { processed: 2, sent: 2 });
    assert.deepEqual(calls.map((c) => c.id), ['a', 'b']);
  });
});

describe('mail config', () => {
  it('chooses the transport from the environment', () => {
    assert.equal(readMailConfig({}).transport, 'off');
    assert.equal(readMailConfig(smtpEnv).transport, 'smtp');
    assert.equal(readMailConfig({ MAIL_TRANSPORT: 'outlook' }).transport, 'outlook');
  });

  it('maps the legacy SMTP_SECURE values', () => {
    assert.equal(readMailConfig({ ...smtpEnv, SMTP_SECURE: 'true' }).security, 'tls');
    assert.equal(readMailConfig({ ...smtpEnv, SMTP_SECURE: 'false' }).security, 'starttls');
    assert.equal(readMailConfig({ ...smtpEnv, SMTP_SECURE: 'none' }).security, 'none');
    assert.equal(readMailConfig({ ...smtpEnv, SMTP_SECURE: 'tls' }).port, 465);
  });

  it('ignores a bridge token shorter than 32 characters', () => {
    assert.equal(readMailConfig({ MAIL_BRIDGE_TOKEN: 'short' }).bridgeToken, null);
    assert.equal(readMailConfig({ MAIL_BRIDGE_TOKEN: 'x'.repeat(32) }).bridgeToken, 'x'.repeat(32));
  });
});

describe('e-mail delivery: trial protections', () => {
  const old = new Date(NOW.getTime() - 30 * 3_600_000);
  const config = (env: Record<string, string>) => readMailConfig({ ...smtpEnv, ...env } as NodeJS.ProcessEnv);
  const run = async (env: Record<string, string>, over: Partial<OutboxRow>) => {
    const { store, calls } = fakeStore();
    const sent: OutboundMessage[] = [];
    const outcome = await deliverOutboxRow(row(over), { config: config(env), mailer: okMailer(sent), store, now: () => NOW });
    return { outcome, calls, sent };
  };

  it('both are off unless set: an old mail to anybody is sent', async () => {
    assert.equal(config({}).maxAgeHours, null);
    assert.deepEqual(config({}).allowedRecipients, []);
    assert.equal((await run({}, { createdAt: old })).outcome, 'SENT');
  });

  it('MAIL_MAX_AGE_HOURS leaves an older mail unsent with the reason', async () => {
    const out = await run({ MAIL_MAX_AGE_HOURS: '24' }, { createdAt: old });
    assert.equal(out.outcome, 'SKIPPED');
    assert.equal(out.sent.length, 0);
    assert.equal(out.calls[0].op, 'failed');
    assert.match(String(out.calls[0].data.lastError), /older than 24 hours \(MAIL_MAX_AGE_HOURS\)/);
    assert.equal((await run({ MAIL_MAX_AGE_HOURS: '48' }, { createdAt: old })).outcome, 'SENT');
  });

  it('MAIL_ALLOWED_RECIPIENTS takes addresses and domains; anybody else is not sent', async () => {
    const env = { MAIL_ALLOWED_RECIPIENTS: 'one@x.test, @trial.test' };
    assert.equal((await run(env, { toAddress: 'One@X.test' })).outcome, 'SENT');
    assert.equal((await run(env, { toAddress: 'a@trial.test' })).outcome, 'SENT');
    const out = await run(env, { toAddress: 'a@other.trial.test' });
    assert.equal(out.outcome, 'SKIPPED');
    assert.equal(out.sent.length, 0);
    assert.match(String(out.calls[0].data.lastError), /MAIL_ALLOWED_RECIPIENTS/);
  });

  it('the allow list looks at where the mail really goes (test mode)', async () => {
    const out = await run({ MAIL_ALLOWED_RECIPIENTS: 'me@trial.test', MAIL_TEST_TO: 'me@trial.test' }, { toAddress: 'a@x.test' });
    assert.equal(out.outcome, 'SENT');
  });
});
