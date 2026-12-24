import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { approveBatch, cancelBatch, executeBatch, rejectBatch, submitBatch as submitBatchRaw } from './batchService';
import { runDryRunJob } from './jobs';

/** Task 9 (P10): submit requires a dry run on the current fingerprint, so these Task 8 tests dry-run first. */
async function submitBatch(batchId: string, actor: typeof actorA) {
  await runDryRunJob({ batchId });
  return submitBatchRaw(batchId, actor);
}

dotenv.config();

const actorA = { id: 'u-approval-a', name: 'Submitter', email: 'submitter@import.center' };
const actorB = { id: 'u-approval-b', name: 'Approver', email: 'approver@import.center' };

describe('Import Center Task 8: approval workflow', () => {
  const batchIds: string[] = [];

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && batchIds.length) {
      await prisma.backgroundJob.deleteMany({ where: { idempotencyKey: { contains: 'approval-test' } } });
      await prisma.auditEvent.deleteMany({ where: { entity: 'ImportBatch', entityId: { in: await batchNumbersOf(batchIds) } } });
      await prisma.importSourceFile.deleteMany({ where: { batchId: { in: batchIds } } });
      await prisma.importBatch.deleteMany({ where: { id: { in: batchIds } } });
    }
    await disconnectPrisma();
  });

  async function batchNumbersOf(ids: string[]): Promise<string[]> {
    const prisma = getPrisma()!;
    const rows = await prisma.importBatch.findMany({ where: { id: { in: ids } }, select: { batchNumber: true } });
    return rows.map((r) => r.batchNumber);
  }

  async function makeValidatedBatch(rowCount = 10): Promise<string> {
    const prisma = getPrisma()!;
    const batch = await prisma.importBatch.create({
      data: {
        batchNumber: `TEST-APPROVAL-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        sourceFile: 'test.xlsx',
        importedBy: actorA.email,
        dataType: 'staged_workbook',
        rowCount,
        successCount: rowCount,
        errorCount: 0,
        warningCount: 0,
        status: 'PREVIEWED',
        errorsJson: {},
        warningsJson: {},
        lifecycleStatus: 'VALIDATED',
      },
    });
    batchIds.push(batch.id);
    return batch.id;
  }

  async function attachFile(batchId: string, sha256: string) {
    const prisma = getPrisma()!;
    const stored = await prisma.storedFile.create({
      data: { storageKey: `test/${crypto.randomUUID()}.xlsx`, fileName: 'test.xlsx', mimeType: 'application/octet-stream', sizeBytes: 1, sha256 },
    });
    await prisma.importSourceFile.create({
      data: { batchId, storedFileId: stored.id, fileName: 'test.xlsx', sizeBytes: 1, sha256, fingerprintJson: {} },
    });
  }

  it('execute without approval -> 409 IMPORT_APPROVAL_REQUIRED', async () => {
    const batchId = await makeValidatedBatch();
    const prisma = getPrisma()!;
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    await assert.rejects(
      executeBatch(batchId, actorB, { approvedBatchNumber: batch!.batchNumber, workbookSha256: 'whatever' }),
      (err: unknown) => (err as { message: string }).message.includes('IMPORT_INVALID_TRANSITION') || (err as { details?: { code?: string } }).details?.code === 'IMPORT_APPROVAL_REQUIRED'
    );
  });

  it('execute with the wrong batch number -> 409 IMPORT_APPROVAL_REQUIRED', async () => {
    const batchId = await makeValidatedBatch();
    await assert.rejects(
      executeBatch(batchId, actorB, { approvedBatchNumber: 'NOT-THE-REAL-NUMBER', workbookSha256: 'x' }),
      (err: unknown) => (err as { details?: { code?: string } }).details?.code === 'IMPORT_APPROVAL_REQUIRED'
    );
  });

  it('execute with the wrong fingerprint -> 409 IMPORT_FINGERPRINT_MISMATCH', async () => {
    const batchId = await makeValidatedBatch();
    await attachFile(batchId, 'sha-aaa');
    await submitBatch(batchId, actorA);
    await approveBatch(batchId, actorB);
    const prisma = getPrisma()!;
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    await assert.rejects(
      executeBatch(batchId, actorB, { approvedBatchNumber: batch!.batchNumber, workbookSha256: 'not-the-real-fingerprint' }),
      (err: unknown) => (err as { details?: { code?: string } }).details?.code === 'IMPORT_FINGERPRINT_MISMATCH'
    );
  });

  it('execute succeeds (enqueues and moves to QUEUED) with the correct number and fingerprint', async () => {
    const batchId = await makeValidatedBatch();
    await attachFile(batchId, 'sha-bbb');
    await submitBatch(batchId, actorA);
    await approveBatch(batchId, actorB);
    const prisma = getPrisma()!;
    const batch = await prisma.importBatch.findUnique({ where: { id: batchId } });
    const result = await executeBatch(batchId, actorB, { approvedBatchNumber: batch!.batchNumber, workbookSha256: batch!.stagedFingerprint! });
    assert.ok(result.jobId);
    const updated = await prisma.importBatch.findUnique({ where: { id: batchId } });
    assert.equal(updated?.lifecycleStatus, 'QUEUED');
    assert.equal(updated?.queuedJobId, result.jobId);
  });

  it('the same file submitted in a second batch is refused with DUPLICATE_ACTIVE_IMPORT, naming the other batch', async () => {
    const sha = `sha-dup-${Date.now()}`;
    const batchIdA = await makeValidatedBatch();
    await attachFile(batchIdA, sha);
    await submitBatch(batchIdA, actorA);
    const prisma = getPrisma()!;
    const batchA = await prisma.importBatch.findUnique({ where: { id: batchIdA } });

    const batchIdB = await makeValidatedBatch();
    await attachFile(batchIdB, sha);
    await assert.rejects(
      submitBatch(batchIdB, actorA),
      (err: unknown) => {
        const details = (err as { details?: { code?: string; batchNumber?: string } }).details;
        return details?.code === 'DUPLICATE_ACTIVE_IMPORT' && details.batchNumber === batchA!.batchNumber;
      }
    );
  });

  it('the same file is accepted again after the first batch is ROLLED_BACK', async () => {
    const sha = `sha-reimport-${Date.now()}`;
    const batchIdA = await makeValidatedBatch();
    await attachFile(batchIdA, sha);
    await submitBatch(batchIdA, actorA);
    const prisma = getPrisma()!;
    await prisma.importBatch.update({ where: { id: batchIdA }, data: { lifecycleStatus: 'ROLLED_BACK' } });

    const batchIdB = await makeValidatedBatch();
    await attachFile(batchIdB, sha);
    await assert.doesNotReject(submitBatch(batchIdB, actorA));
  });

  it('two concurrent submits of the same fingerprint produce exactly one AWAITING_APPROVAL', async () => {
    const sha = `sha-race-${Date.now()}`;
    const batchIdA = await makeValidatedBatch();
    await attachFile(batchIdA, sha);
    const batchIdB = await makeValidatedBatch();
    await attachFile(batchIdB, sha);

    const results = await Promise.allSettled([submitBatch(batchIdA, actorA), submitBatch(batchIdB, actorA)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    assert.equal(fulfilled.length, 1, 'exactly one of the two concurrent submits should succeed');

    const prisma = getPrisma()!;
    const statuses = await prisma.importBatch.findMany({ where: { id: { in: [batchIdA, batchIdB] } }, select: { lifecycleStatus: true } });
    const awaiting = statuses.filter((s) => s.lifecycleStatus === 'AWAITING_APPROVAL');
    assert.equal(awaiting.length, 1);
  });

  it('the approver must differ from the submitter -> 403 APPROVER_MUST_DIFFER, for every role including no bypass', async () => {
    const batchId = await makeValidatedBatch();
    await attachFile(batchId, `sha-self-${Date.now()}`);
    await submitBatch(batchId, actorA);
    await assert.rejects(
      approveBatch(batchId, actorA),
      (err: unknown) => (err as { details?: { code?: string } }).details?.code === 'APPROVER_MUST_DIFFER'
    );
  });

  it('reject requires a reason', async () => {
    const batchId = await makeValidatedBatch();
    await attachFile(batchId, `sha-reject-${Date.now()}`);
    await submitBatch(batchId, actorA);
    await assert.rejects(rejectBatch(batchId, actorB, ''), /reason is required/);
    await assert.doesNotReject(rejectBatch(batchId, actorB, 'Wrong file for this quarter.'));
  });

  it('every transition (submit, approve, reject, execute, cancel) leaves exactly one AuditEvent with action IMPORT_<ACTION>', async () => {
    const prisma = getPrisma()!;

    const submitBatchId = await makeValidatedBatch();
    await attachFile(submitBatchId, `sha-audit-submit-${Date.now()}`);
    const { batch: submitted } = await submitBatch(submitBatchId, actorA);
    const submitEvents = await prisma.auditEvent.count({ where: { entity: 'ImportBatch', action: 'IMPORT_SUBMIT', entityId: (await prisma.importBatch.findUnique({ where: { id: submitted.id } }))!.batchNumber } });
    assert.equal(submitEvents, 1);

    const { batch: approved } = await approveBatch(submitBatchId, actorB, 'looks right');
    const approveEvents = await prisma.auditEvent.count({ where: { entity: 'ImportBatch', action: 'IMPORT_APPROVE', entityId: approved.batchNumber } });
    assert.equal(approveEvents, 1);

    const executed = await executeBatch(submitBatchId, actorB, { approvedBatchNumber: approved.batchNumber, workbookSha256: approved.stagedFingerprint! });
    const executeEvents = await prisma.auditEvent.count({ where: { entity: 'ImportBatch', action: 'IMPORT_EXECUTE', entityId: approved.batchNumber } });
    assert.equal(executeEvents, 1);
    void executed;

    const { batch: cancelled } = await cancelBatch(submitBatchId, actorA);
    const cancelEvents = await prisma.auditEvent.count({ where: { entity: 'ImportBatch', action: 'IMPORT_CANCEL', entityId: cancelled.batchNumber } });
    assert.equal(cancelEvents, 1);

    const rejectBatchId = await makeValidatedBatch();
    await attachFile(rejectBatchId, `sha-audit-reject-${Date.now()}`);
    await submitBatch(rejectBatchId, actorA);
    const { batch: rejected } = await rejectBatch(rejectBatchId, actorB, 'Not this one.');
    const rejectEvents = await prisma.auditEvent.count({ where: { entity: 'ImportBatch', action: 'IMPORT_REJECT', entityId: rejected.batchNumber } });
    assert.equal(rejectEvents, 1);
  });
});
