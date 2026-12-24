import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueEmail, type EmailOutboxDeps } from './emailOutboxService';
import type { MailConfig } from './email/mailConfig';

const input = { toAddress: 'a@energya.com', subject: 'Subject', bodyText: 'Body', eventCode: 'CUSTOMER_TO_TO' };

function makeDeps(transport: MailConfig['transport']) {
  const created: string[] = [];
  const scheduled: string[] = [];
  const prisma = { emailOutbox: { create: async ({ data }: { data: Record<string, unknown> }) => { const id = `outbox-${created.length + 1}`; created.push(id); return { id, ...data }; } } };
  return { created, scheduled, deps: {
    getPrisma: (() => prisma) as never,
    readMailConfig: (() => ({ transport }) as MailConfig) as never,
    drain: async () => undefined,
    enqueueDrainJob: async (trigger?: string) => { scheduled.push(trigger || 'scheduler'); return { id: `job-${scheduled.length}` }; },
  } satisfies Partial<EmailOutboxDeps> };
}

afterEach(() => mock.restoreAll());

describe('enqueueEmail — durable worker delivery', () => {
  it('stores the mail and queues a durable job without running the drain', async () => {
    const { deps, created, scheduled } = makeDeps('smtp');
    const row = await enqueueEmail(input, deps);
    assert.equal(row.id, 'outbox-1');
    assert.deepEqual(created, ['outbox-1']);
    assert.deepEqual(scheduled, ['outbox-1']);
  });
  it('queues jobs without invoking delivery in the web process', async () => {
    const { deps, scheduled } = makeDeps('smtp');
    await Promise.all([enqueueEmail(input, deps), enqueueEmail(input, deps), enqueueEmail(input, deps)]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(scheduled, ['outbox-1', 'outbox-2', 'outbox-3']);
  });
  it('off stores the mail and creates no worker job', async () => {
    const { deps, scheduled } = makeDeps('off');
    const row = await enqueueEmail(input, deps);
    assert.equal(row.id, 'outbox-1');
    assert.deepEqual(scheduled, []);
  });
  it('outlook leaves delivery to the bridge and creates no web-process job', async () => {
    const { deps, scheduled } = makeDeps('outlook');
    const row = await enqueueEmail(input, deps);
    assert.equal(row.id, 'outbox-1');
    assert.deepEqual(scheduled, []);
  });
  it('without a database reports DB_UNAVAILABLE to its caller', async () => {
    await assert.rejects(enqueueEmail(input, { getPrisma: (() => null) as never, readMailConfig: (() => ({ transport: 'smtp' }) as MailConfig) as never }), (err: Error & { code?: string }) => err.code === 'DB_UNAVAILABLE');
  });
});
