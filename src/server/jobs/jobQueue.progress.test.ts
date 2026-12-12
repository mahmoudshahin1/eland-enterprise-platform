import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { BackgroundJobStatus } from '@prisma/client';
import { completeJob, enqueueJob, isCancelRequested, requestJobCancellation, updateJobProgress } from './jobQueue';

dotenv.config();

/** Puts a job directly into RUNNING with the given lease owner, bypassing claimNextJob's
 * global next-job pick -- these tests are about updateJobProgress's own leaseOwner guard, not
 * queue ordering, and a stray job elsewhere in the table must not make claimNextJob grab the
 * wrong row. */
async function claimDirectly(jobId: string, workerId: string, leaseMs: number) {
  const prisma = getPrisma()!;
  return prisma.backgroundJob.update({
    where: { id: jobId },
    data: { status: BackgroundJobStatus.RUNNING, leaseOwner: workerId, leaseUntil: new Date(Date.now() + leaseMs), heartbeatAt: new Date() },
  });
}

describe('jobQueue: progress reporting and cancellation (Import Center Task 6)', () => {
  const createdIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && createdIds.length) await prisma.backgroundJob.deleteMany({ where: { id: { in: createdIds } } });
    await disconnectPrisma();
  });

  it('updateJobProgress is ignored for a worker that does not hold the lease', async () => {
    const job = await enqueueJob({ type: 'HEALTHCHECK', payload: {}, idempotencyKey: `progress-test-${Date.now()}-a` });
    createdIds.push(job.id);
    await claimDirectly(job.id, 'worker-real', 60_000);

    await updateJobProgress(job.id, 'worker-impostor', { stage: 'READING', percent: 10, processed: 1, total: 10 });

    const prisma = getPrisma()!;
    const row = await prisma.backgroundJob.findUnique({ where: { id: job.id } });
    assert.equal(row?.progressJson, null, 'an impostor worker must not be able to write progress');

    await completeJob(job.id, 'worker-real');
  });

  it('updateJobProgress records progress and extends the lease for the real lease holder', async () => {
    const job = await enqueueJob({ type: 'HEALTHCHECK', payload: {}, idempotencyKey: `progress-test-${Date.now()}-b` });
    createdIds.push(job.id);
    await claimDirectly(job.id, 'worker-real-2', 1_000);

    await updateJobProgress(job.id, 'worker-real-2', { stage: 'VALIDATING', percent: 50, processed: 5, total: 10 }, 60_000);

    const prisma = getPrisma()!;
    const row = await prisma.backgroundJob.findUnique({ where: { id: job.id } });
    assert.deepEqual(row?.progressJson, { stage: 'VALIDATING', percent: 50, processed: 5, total: 10 });
    assert.ok(row && row.leaseUntil && row.leaseUntil.getTime() > Date.now() + 30_000, 'lease should be extended well past its original 1s');

    await completeJob(job.id, 'worker-real-2');
  });

  it('isCancelRequested reflects requestJobCancellation', async () => {
    const job = await enqueueJob({ type: 'HEALTHCHECK', payload: {}, idempotencyKey: `progress-test-${Date.now()}-c` });
    createdIds.push(job.id);
    assert.equal(await isCancelRequested(job.id), false);
    await requestJobCancellation(job.id);
    assert.equal(await isCancelRequested(job.id), true);
  });

  it('isCancelRequested is false for an unknown job id', async () => {
    assert.equal(await isCancelRequested('does-not-exist'), false);
  });
});
