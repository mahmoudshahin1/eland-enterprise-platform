// Task 9: a real slice. The real "Drums" sheet of C2 file 1 (1,639 rows) is staged through the real
// intake/mapping/staging path, then dry-run and executed against a DEV master that holds only three
// test drums carrying real drum codes. Everything else must be HELD (new drum needs dimensions).

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { enqueueJob } from '../jobs/jobQueue';
import { approveBatch, executeBatch, submitBatch } from './batchService';
import { runDryRunJob, runExecuteBatchJob, runStageSheetsJob } from './jobs';
import { rollbackBatch } from './rollback';
import { createDrumsBatch, deleteBatchCascade, fileExists, FILE_1 } from './testFixtures';

dotenv.config();

const actorA = { id: 'u-real-a', name: 'Maker', email: 'maker-real@import.center' };
const actorB = { id: 'u-real-b', name: 'Checker', email: 'checker-real@import.center' };
const TAG = `P9REAL${Date.now().toString(36)}`;

describe('Import Center Task 9: real Drums slice', () => {
  let batchId = '';
  let jobId = '';
  const seededCodes: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma) {
      if (batchId) {
        await prisma.masterSourceAttribute.deleteMany({ where: { importBatchId: batchId } });
        await prisma.sourceMaterial.deleteMany({ where: { firstSeenBatchId: batchId } });
        await prisma.importDatasetVersion.deleteMany({ where: { activeBatchId: batchId } });
        await prisma.auditEvent.deleteMany({ where: { entity: 'ImportBatch', entityId: (await prisma.importBatch.findUnique({ where: { id: batchId }, select: { batchNumber: true } }))?.batchNumber ?? '-' } });
        await deleteBatchCascade([batchId]);
      }
      if (jobId) await prisma.backgroundJob.deleteMany({ where: { id: jobId } });
      if (batchId) await prisma.backgroundJob.deleteMany({ where: { idempotencyKey: { contains: batchId } } });
      await prisma.drumMaster.deleteMany({ where: { sourceBatch: TAG } });
    }
    await disconnectPrisma();
  });

  it('real drum codes present in the master are matched; the other drums are HELD; master unchanged; rollback restores', async (t) => {
    if (!(await fileExists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const prisma = getPrisma()!;
    batchId = await createDrumsBatch(actorA);

    const job = await enqueueJob({ type: 'IMPORT_STAGE_SHEETS', payload: { batchId }, idempotencyKey: `real-drums-${TAG}` });
    jobId = job.id;
    await prisma.backgroundJob.update({ where: { id: job.id }, data: { status: 'RUNNING', leaseOwner: 'real-test', leaseUntil: new Date(Date.now() + 300_000) } });
    const staged = await runStageSheetsJob({ batchId }, { jobId: job.id, workerId: 'real-test' });
    assert.equal(staged.countsBySheet.Drums.source, 1639);

    // Pick three clean (VALID/WARNING, non-duplicate) real drum codes that are not in the DEV master.
    const candidates = await prisma.importSourceRow.findMany({
      where: { batchId, status: { in: ['VALID', 'WARNING'] } }, orderBy: { rowNumber: 'asc' }, take: 200, select: { normalizedJson: true },
    });
    const existing = new Set((await prisma.drumMaster.findMany({ select: { drumCode: true } })).map((d) => d.drumCode));
    for (const c of candidates) {
      const code = (c.normalizedJson as Record<string, string>).drumCode;
      if (code && !existing.has(code) && !seededCodes.includes(code)) seededCodes.push(code);
      if (seededCodes.length === 3) break;
    }
    assert.equal(seededCodes.length, 3);
    await prisma.drumMaster.createMany({
      data: seededCodes.map((drumCode) => ({ drumCode, flange: '1', barrel: '1', innerWidth: '1', outerWidth: '1', capacity: '1', sourceBatch: TAG })),
    });
    const before = await prisma.drumMaster.findMany({ where: { sourceBatch: TAG }, select: { drumCode: true, updatedAt: true, flange: true }, orderBy: { drumCode: 'asc' } });
    const masterCount = await prisma.drumMaster.count();

    // The DEV master may hold other drums too (e.g. a copy of the application master): compute what must match.
    const masterCodes = new Set((await prisma.drumMaster.findMany({ select: { drumCode: true } })).map((d) => d.drumCode));
    const stagedClean = await prisma.importSourceRow.findMany({ where: { batchId, status: { in: ['VALID', 'WARNING'] } }, select: { normalizedJson: true } });
    const expectedMatched = stagedClean.filter((r) => masterCodes.has((r.normalizedJson as Record<string, string>).drumCode)).length;
    assert.ok(expectedMatched >= 3);

    const dry = await runDryRunJob({ batchId });
    assert.equal(await prisma.masterSourceAttribute.count({ where: { importBatchId: batchId } }), 0, 'dry run wrote nothing');
    const b = (await prisma.importBatch.findUnique({ where: { id: batchId } }))!;
    const drumPlan = (b.metricsJson as any).dryRun.entities.c2_drum;
    assert.equal(drumPlan.rows, 1639);
    assert.equal(drumPlan.toInsert, expectedMatched);
    const heldTotal = Object.values(drumPlan.held as Record<string, number>).reduce((a, n) => a + n, 0);
    assert.equal(drumPlan.toInsert + drumPlan.unchanged + heldTotal, 1639);
    assert.equal(drumPlan.held.HELD_NEW_DRUM_NEEDS_DIMENSIONS, 1639 - expectedMatched - (heldTotal - drumPlan.held.HELD_NEW_DRUM_NEEDS_DIMENSIONS));
    assert.ok(dry.durationMs >= 0);

    await submitBatch(batchId, actorA);
    const { batch } = await approveBatch(batchId, actorB);
    await executeBatch(batchId, actorB, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
    const result = await runExecuteBatchJob({ batchId }, { workerId: 'real-test', chunkSize: 500 });
    assert.equal(result.status, 'COMPLETED');
    assert.equal(await prisma.masterSourceAttribute.count({ where: { importBatchId: batchId, entityType: 'DrumMaster' } }), expectedMatched);
    assert.deepEqual(await prisma.drumMaster.findMany({ where: { sourceBatch: TAG }, select: { drumCode: true, updatedAt: true, flange: true }, orderBy: { drumCode: 'asc' } }), before);
    assert.equal(await prisma.drumMaster.count(), masterCount);
    // The dry run's per-kind difference tally equals what the executed import recorded per row (UI master-difference summary).
    const diffAttrs = await prisma.masterSourceAttribute.findMany({ where: { importBatchId: batchId, entityType: 'DrumMaster' }, select: { attributesJson: true } });
    const tally: Record<string, number> = {};
    for (const a of diffAttrs) for (const d of ((a.attributesJson as any).differences ?? []) as { kind: string }[]) tally[d.kind] = (tally[d.kind] ?? 0) + 1;
    assert.ok(Object.keys(tally).length > 0, 'seeded masters differ from the source, so some differences exist');
    assert.deepEqual(drumPlan.differences, tally);
    const attr = await prisma.masterSourceAttribute.findFirst({ where: { importBatchId: batchId } });
    assert.ok(Object.keys((attr!.attributesJson as any).raw).length >= 5, 'every raw source column is kept');

    await rollbackBatch(batchId, { id: actorA.id } as never);
    assert.equal(await prisma.masterSourceAttribute.count({ where: { importBatchId: batchId } }), 0);
    assert.equal(await prisma.drumMaster.count(), masterCount);
  });
});
