import { afterEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { enqueueEmail, flushEmailDrainForTests, type EmailOutboxDeps } from './emailOutboxService';
import type { MailConfig } from './email/mailConfig';

const input = { toAddress: 'a@energya.com', subject: 'Subject', bodyText: 'Body', eventCode: 'CUSTOMER_TO_TO' };

function makeDeps(transport: MailConfig['transport'], drain: EmailOutboxDeps['drain']): { deps: Partial<EmailOutboxDeps>; created: string[] } {
  const created: string[] = [];
  const prisma = {
    emailOutbox: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const id = `outbox-${created.length + 1}`;
        created.push(id);
        return { id, ...data };
      },
      findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, status: 'SENT' }),
    },
  };
  return {
    created,
    deps: {
      getPrisma: (() => prisma) as never,
      readMailConfig: (() => ({ transport }) as MailConfig) as never,
      drain,
    },
  };
}

afterEach(() => {
  mock.restoreAll();
});

describe('enqueueEmail — SMTP delivery runs after the request, never inside it', () => {
  it('resolves before the drain starts and never rejects when the transport throws', async () => {
    const errors = mock.method(console, 'error', () => undefined);
    let drains = 0;
    const { deps, created } = makeDeps('smtp', async () => {
      drains += 1;
      throw new Error('SMTP connect ETIMEDOUT');
    });

    const row = await enqueueEmail(input, deps);
    assert.equal(row.id, 'outbox-1');
    assert.equal(drains, 0, 'the drain must not run inside enqueueEmail');

    await flushEmailDrainForTests();
    assert.equal(drains, 1);
    assert.equal(created.length, 1);
    assert.equal(errors.mock.callCount(), 1);
    const [message, context, err] = errors.mock.calls[0].arguments as [string, { outboxIds: string[] }, Error];
    assert.match(message, /background delivery failed/);
    assert.deepEqual(context.outboxIds, ['outbox-1']);
    assert.match(err.message, /ETIMEDOUT/);
  });

  it('a slow SMTP server does not slow the caller down', async () => {
    let release: () => void = () => undefined;
    let finished = false;
    const { deps } = makeDeps('smtp', () =>
      new Promise<void>((resolve) => {
        release = () => {
          finished = true;
          resolve();
        };
      })
    );

    const row = await enqueueEmail(input, deps);
    assert.ok(row.id);
    assert.equal(finished, false);
    await new Promise<void>((resolve) => setImmediate(resolve));
    release();
    await flushEmailDrainForTests();
    assert.equal(finished, true);
  });

  it('mails enqueued in the same tick share one drain run and all ids are reported on failure', async () => {
    const errors = mock.method(console, 'error', () => undefined);
    let drains = 0;
    const { deps } = makeDeps('smtp', async () => {
      drains += 1;
      throw new Error('boom');
    });

    await Promise.all([enqueueEmail(input, deps), enqueueEmail(input, deps), enqueueEmail(input, deps)]);
    await flushEmailDrainForTests();
    assert.equal(drains, 1);
    assert.equal(errors.mock.callCount(), 1);
    assert.deepEqual((errors.mock.calls[0].arguments[1] as { outboxIds: string[] }).outboxIds, ['outbox-1', 'outbox-2', 'outbox-3']);
  });

  it('a mail enqueued while a drain is running gets its own follow-up drain', async () => {
    let release: () => void = () => undefined;
    let drains = 0;
    const { deps } = makeDeps('smtp', () => {
      drains += 1;
      return drains === 1 ? new Promise<void>((resolve) => (release = resolve)) : Promise.resolve();
    });

    await enqueueEmail(input, deps);
    await new Promise<void>((resolve) => setImmediate(resolve)); // first drain is now running and blocked
    await enqueueEmail(input, deps);
    release();
    await flushEmailDrainForTests();
    assert.equal(drains, 2);
  });
});

describe('enqueueEmail — other transports behave as before', () => {
  it('off: the mail is stored and nothing is drained', async () => {
    mock.method(console, 'info', () => undefined);
    let drains = 0;
    const { deps } = makeDeps('off', async () => {
      drains += 1;
    });
    const row = await enqueueEmail(input, deps);
    await flushEmailDrainForTests();
    assert.equal(row.id, 'outbox-1');
    assert.equal(drains, 0);
  });

  it('outlook: the (no-op) drain still runs inline and its failure is swallowed', async () => {
    mock.method(console, 'warn', () => undefined);
    let drains = 0;
    const { deps } = makeDeps('outlook', async () => {
      drains += 1;
      throw new Error('bridge down');
    });
    const row = await enqueueEmail(input, deps);
    assert.equal(drains, 1);
    assert.equal(row.id, 'outbox-1');
  });

  it('without a database enqueueEmail still reports DB_UNAVAILABLE to its caller', async () => {
    await assert.rejects(
      enqueueEmail(input, { getPrisma: (() => null) as never, readMailConfig: (() => ({ transport: 'smtp' }) as MailConfig) as never, drain: async () => undefined }),
      (err: Error & { code?: string }) => err.code === 'DB_UNAVAILABLE'
    );
  });
});
