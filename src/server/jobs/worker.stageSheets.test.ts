// Worker wiring: IMPORT_STAGE_SHEETS and IMPORT_EXECUTE_BATCH are registered, and one real worker
// iteration stages a small real batch (the Drums sheet) to VALIDATED with job progress DONE.

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { enqueueJob } from './jobQueue';
import { handlers, registeredJobTypes, runOnce } from './jobRunner';
import { createDrumsBatch, deleteBatchCascade, fileExists, FILE_1 } from '../importCenter/testFixtures';

dotenv.config();

const WORKER = `test-worker-${Date.now()}`;
const HIGH_PRIORITY = 1_000_000; // claimNextJob orders by priority desc, so this job is claimed first.

describe('worker wiring for Import Center jobs', () => {
  const batchIds: string[] = [];
  const jobIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });
  after(async () => {
    const prisma = getPrisma();
    if (prisma && jobIds.length) await prisma.backgroundJob.deleteMany({ where: { id: { in: jobIds } } });
    await deleteBatchCascade(batchIds);
    await disconnectPrisma();
  });

  it('registers the existing and the new job types', () => {
    const types = registeredJobTypes();
    for (const t of ['HEALTHCHECK', 'C2_IMPORT_EXECUTE', 'EMAIL_OUTBOX_DRAIN', 'IMPORT_STAGE_SHEETS', 'IMPORT_EXECUTE_BATCH']) {
      assert.ok(types.includes(t), `missing handler ${t}`);
    }
  });

  it('IMPORT_EXECUTE_BATCH throws a clear NOT_IMPLEMENTED error (promotion is Task 9)', async () => {
    await assert.rejects(
      handlers.get('IMPORT_EXECUTE_BATCH')!({ batchId: 'x' }, { payload: {}, jobId: 'j', workerId: 'w' }),
      /NOT_IMPLEMENTED: promotion is Task 9/
    );
  });

  it('one worker iteration stages the Drums sheet: batch VALIDATED, job progress DONE', async (t) => {
    if (!(await fileExists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const prisma = getPrisma()!;
    const batchId = await createDrumsBatch({ id: 'u-worker-test', email: 'worker-test@import.center' });
    batchIds.push(batchId);
    const job = await enqueueJob({
      type: 'IMPORT_STAGE_SHEETS', payload: { batchId }, priority: HIGH_PRIORITY, idempotencyKey: `worker-stage-${Date.now()}`,
    });
    jobIds.push(job.id);

    assert.equal(await runOnce(WORKER), true);

    const done = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(done.status, 'SUCCEEDED', done.lastError ?? '');
    assert.equal((done.progressJson as { stage?: string }).stage, 'DONE');
    assert.equal((done.progressJson as { percent?: number }).percent, 100);

    const batch = await prisma.importBatch.findUniqueOrThrow({ where: { id: batchId } });
    assert.equal(batch.lifecycleStatus, 'VALIDATED');
    assert.equal(batch.rowCount, 1639);
    assert.ok((batch.metricsJson as { masterSnapshot?: unknown } | null)?.masterSnapshot, 'master snapshot recorded');
  });

  it('an IMPORT_EXECUTE_BATCH job fails visibly through the worker instead of being silently dropped', async () => {
    const prisma = getPrisma()!;
    const job = await enqueueJob({
      type: 'IMPORT_EXECUTE_BATCH', payload: { batchId: 'none' }, priority: HIGH_PRIORITY, maxAttempts: 1,
      idempotencyKey: `worker-exec-${Date.now()}`,
    });
    jobIds.push(job.id);
    assert.equal(await runOnce(WORKER), true);
    const row = await prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } });
    assert.equal(row.status, 'FAILED');
    assert.match(row.lastError ?? '', /NOT_IMPLEMENTED: promotion is Task 9/);
  });
});
