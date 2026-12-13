// R-3: the staging job records which database it resolved against, and GET /batches/:id shows it.

import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { signTestToken } from '../auth';
import { enqueueJob } from '../jobs/jobQueue';
import { importCenterRouter } from './routes';
import { runStageSheetsJob } from './jobs';
import { createDrumsBatch, deleteBatchCascade, fileExists, FILE_1 } from './testFixtures';

dotenv.config();

const actor = { id: 'u-snap-test', name: 'Snapshot Test', email: 'snap@import.center' };

describe('Import Center R-3: master snapshot on the batch', () => {
  let server: http.Server;
  let base = '';
  const batchIds: string[] = [];
  const jobIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
    const app = express();
    app.use('/api/import-center', importCenterRouter);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
        resolve();
      });
    });
  });

  after(async () => {
    server?.close();
    const prisma = getPrisma();
    if (prisma && jobIds.length) await prisma.backgroundJob.deleteMany({ where: { id: { in: jobIds } } });
    await deleteBatchCascade(batchIds);
    await disconnectPrisma();
  });

  it('batch detail carries current_database() and master counts captured at staging time', async (t) => {
    if (!(await fileExists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const prisma = getPrisma()!;
    const batchId = await createDrumsBatch(actor);
    batchIds.push(batchId);

    const job = await enqueueJob({ type: 'IMPORT_STAGE_SHEETS', payload: { batchId }, idempotencyKey: `snap-${Date.now()}` });
    jobIds.push(job.id);
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { status: 'RUNNING', leaseOwner: 'snap-worker', leaseUntil: new Date(Date.now() + 120_000) },
    });
    await runStageSheetsJob({ batchId }, { jobId: job.id, workerId: 'snap-worker' });

    const token = signTestToken({
      id: 'u-snap-viewer', name: 'Viewer', userType: 'internal', permissions: { masterData: true },
      permissionCodes: ['MASTER_DATA:IMPORT_BATCH:VIEW'],
    } as never);
    const res = await fetch(`${base}/api/import-center/batches/${batchId}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { masterSnapshot: Record<string, unknown> | null };

    const [{ db }] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
    assert.equal(body.masterSnapshot?.databaseName, db);
    assert.equal(db, 'energya_dev');
    assert.equal(body.masterSnapshot?.cableMasterCount, await prisma.cableMaster.count());
    assert.equal(body.masterSnapshot?.drumMasterCount, await prisma.drumMaster.count());
    assert.equal(body.masterSnapshot?.rawMaterialCount, await prisma.rawMaterial.count());
  });
});
