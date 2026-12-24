import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { scheduleEmailOutboxDrain, scheduleNextEmailOutboxDrain } from './emailOutboxService';

dotenv.config();

/** One send job per minute, but a mail queued after that job ran is never left without one. */
describe('E-mail send jobs', { skip: !process.env.DATABASE_URL && 'DATABASE_URL not set' }, () => {
  const ids: string[] = [];
  after(async () => {
    await getPrisma()!.backgroundJob.deleteMany({ where: { id: { in: ids } } });
    await disconnectPrisma();
  });

  it('a mail queued in the minute whose job already ran gets the next minute', async () => {
    const prisma = getPrisma()!;
    // A minute of its own, a year ahead, so no other mail shares it.
    const minute = Math.floor(Date.now() / 60_000) + 525_600;
    const at = new Date(minute * 60_000 + 5_000);
    const first = await scheduleEmailOutboxDrain(at, 'customer-reply');
    ids.push(first.id);
    assert.equal((await scheduleEmailOutboxDrain(at, 'same minute, not run yet')).id, first.id, 'still one job per minute');
    for (const status of ['RUNNING', 'SUCCEEDED'] as const) {
      await prisma.backgroundJob.update({ where: { id: first.id }, data: { status } });
      const next = await scheduleEmailOutboxDrain(at, 'sales-order');
      ids.push(next.id);
      assert.notEqual(next.id, first.id, status);
      assert.equal(next.status, 'QUEUED');
      assert.equal(next.runAfter.getTime(), (minute + 1) * 60_000);
    }
    assert.equal(new Set(ids).size, 2, 'both ask for the same next job');
  });

  it('a retry whose time has passed runs now, not in a minute that is over', async () => {
    const job = await scheduleEmailOutboxDrain(new Date(Date.now() - 3_600_000), 'retry');
    ids.push(job.id);
    assert.equal(job.status, 'QUEUED');
    assert.ok(job.runAfter.getTime() > Date.now() - 60_000);
  });

  it('after a full batch the mail that is due goes before one waiting for its retry; no job when mail is not sent by SMTP', async () => {
    const prisma = getPrisma()!;
    const mail = { toAddress: 'nobody@example.test', subject: 'Drain test', bodyText: '-', eventCode: 'DRAIN_TEST', status: 'QUEUED' as const, providerConfigured: true, transport: 'smtp' };
    const mails = [
      await prisma.emailOutbox.create({ data: { ...mail, nextAttemptAt: new Date(Date.now() + 3_600_000) } }),
      await prisma.emailOutbox.create({ data: mail }),
    ];
    try {
      const job = await scheduleNextEmailOutboxDrain('smtp');
      ids.push(job!.id);
      assert.ok(job!.runAfter.getTime() < Date.now() + 120_000);
      assert.equal(await scheduleNextEmailOutboxDrain('outlook'), null);
      assert.equal(await scheduleNextEmailOutboxDrain('off'), null);
    } finally {
      await prisma.emailOutbox.deleteMany({ where: { id: { in: mails.map((m) => m.id) } } });
    }
  });
});
