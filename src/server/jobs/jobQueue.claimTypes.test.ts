import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { BackgroundJobStatus } from '@prisma/client';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { claimNextJob, enqueueJob } from './jobQueue';
import { runOnce } from './jobRunner';

dotenv.config();

const HIGH = 2_000_000; // sorts ahead of anything else in the shared table
const stamp = Date.now();
const TYPE_A = `TEST_CLAIM_A_${stamp}`;
const TYPE_B = `TEST_CLAIM_B_${stamp}`;

describe('jobQueue: claimNextJob type allowlist', () => {
  const ids: string[] = [];
  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });
  afterEach(async () => {
    // Leftover high-priority jobs from one test must not be picked up by the next.
    await getPrisma()!.backgroundJob.deleteMany({ where: { id: { in: ids.splice(0) } } });
  });
  after(async () => {
    const prisma = getPrisma();
    if (prisma && ids.length) await prisma.backgroundJob.deleteMany({ where: { id: { in: ids } } });
    await disconnectPrisma();
  });

  async function make(type: string, extra: Record<string, unknown> = {}) {
    const job = await enqueueJob({ type, payload: {}, priority: HIGH, idempotencyKey: `${type}-${ids.length}-${Date.now()}` });
    ids.push(job.id);
    if (Object.keys(extra).length) await getPrisma()!.backgroundJob.update({ where: { id: job.id }, data: extra });
    return job;
  }
  const row = (id: string) => getPrisma()!.backgroundJob.findUnique({ where: { id } });

  it('a worker allowing only type A does not claim a queued type B job, but claims type A', async () => {
    const b = await make(TYPE_B);
    assert.equal(await claimNextJob('w-claim-1', 60_000, [TYPE_A]), null);
    assert.equal((await row(b.id))?.status, BackgroundJobStatus.QUEUED);
    assert.equal((await row(b.id))?.attempts, 0);
    const a = await make(TYPE_A);
    const claimed = await claimNextJob('w-claim-1', 60_000, [TYPE_A]);
    assert.equal(claimed?.id, a.id);
    assert.equal((await row(b.id))?.status, BackgroundJobStatus.QUEUED);
  });

  it('expired-lease reclaim respects the filter', async () => {
    const expired = { status: BackgroundJobStatus.RUNNING, leaseOwner: 'dead', leaseUntil: new Date(Date.now() - 60_000) };
    const b = await make(TYPE_B, expired);
    assert.equal(await claimNextJob('w-claim-2', 60_000, [TYPE_A]), null);
    assert.equal((await row(b.id))?.leaseOwner, 'dead');
    const reclaimed = await claimNextJob('w-claim-2', 60_000, [TYPE_B]);
    assert.equal(reclaimed?.id, b.id);
    assert.equal(reclaimed?.leaseOwner, 'w-claim-2');
  });

  it('an empty allowlist claims nothing; no filter keeps the old any-type behaviour', async () => {
    const c = await make(`TEST_CLAIM_C_${stamp}`);
    assert.equal(await claimNextJob('w-claim-3', 60_000, []), null);
    const any = await claimNextJob('w-claim-3');
    assert.equal(any?.id, c.id, 'unfiltered claim picks the highest-priority job of any type');
  });

  it('runOnce only claims registered handler types and leaves unknown-type jobs queued', async () => {
    const x = await make(`TEST_CLAIM_UNREGISTERED_${stamp}`);
    await runOnce('w-claim-4'); // may run some other real job; must not touch ours
    const after = await row(x.id);
    assert.equal(after?.status, BackgroundJobStatus.QUEUED);
    assert.equal(after?.attempts, 0);
  });
});
