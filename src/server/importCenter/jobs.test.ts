import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { checkDatabase, disconnectPrisma, getPrisma } from '../db';
import { inspectUpload, persistSourceFile } from './fileIntake';
import { discoverWorkbook } from './discovery';
import { proposeMapping } from './columnMatcher';
import { runStageSheetsJob } from './jobs';
import { enqueueJob } from '../jobs/jobQueue';
import type { ImportDataType } from './fieldCatalog';

dotenv.config();

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const FILE_1 = path.join(FIXTURE_DIR, 'Energya_C2_Data_1_Cables_Drums.xlsx');
const actor = { id: 'u-jobs-test', name: 'Jobs Test', email: 'jobs-test@import.center' };

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

describe('Import Center Task 6: runStageSheetsJob (small real sheet, end to end)', () => {
  let batchId: string | undefined;
  let jobId: string | undefined;
  let storedFileId: string | undefined;

  before(async () => {
    const health = await checkDatabase();
    assert.equal(health.ok, true, health.error);
  });

  after(async () => {
    const prisma = getPrisma();
    if (prisma && batchId) {
      await prisma.importRelation.deleteMany({ where: { batchId } });
      await prisma.validationIssue.deleteMany({ where: { batchId } });
      await prisma.importSourceRow.deleteMany({ where: { batchId } });
      await prisma.sourceColumnMapping.deleteMany({ where: { batchId } });
      await prisma.importSourceSheet.deleteMany({ where: { batchId } });
      await prisma.importSourceFile.deleteMany({ where: { batchId } });
      if (storedFileId) await prisma.storedFile.deleteMany({ where: { id: storedFileId } });
      await prisma.importBatch.deleteMany({ where: { id: batchId } });
      if (jobId) await prisma.backgroundJob.deleteMany({ where: { id: jobId } });
    }
    await disconnectPrisma();
  });

  it('stages Drums end to end, moves the batch to VALIDATED, and reports DONE progress', async (t) => {
    if (!(await exists(FILE_1))) return t.skip(`fixture not found: ${FILE_1}`);
    const prisma = getPrisma()!;

    const batch = await prisma.importBatch.create({
      data: {
        batchNumber: `TEST-JOB-${Date.now()}`,
        sourceFile: 'Energya_C2_Data_1_Cables_Drums.xlsx',
        importedBy: actor.email,
        dataType: 'staged_workbook',
        rowCount: 0,
        successCount: 0,
        errorCount: 0,
        warningCount: 0,
        status: 'PREVIEWED',
        errorsJson: {},
        warningsJson: {},
        lifecycleStatus: 'DRAFT',
      },
    });
    batchId = batch.id;

    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'import-center-jobs-test-'));
    const tempPath = path.join(tempDir, 'Energya_C2_Data_1_Cables_Drums.xlsx');
    await fs.copyFile(FILE_1, tempPath);
    const inspected = await inspectUpload(tempPath, path.basename(FILE_1));
    const persisted = await persistSourceFile(tempPath, inspected, path.basename(FILE_1), actor);
    storedFileId = persisted.storedFileId;
    await fs.rm(tempDir, { recursive: true, force: true });

    const storedFile = await prisma.storedFile.findUnique({ where: { id: persisted.storedFileId } });
    const discovery = await discoverWorkbook({ path: path.join(process.cwd(), '.storage', storedFile!.storageKey), kind: 'xlsx' });

    const fileRow = await prisma.importSourceFile.create({
      data: {
        batchId: batch.id,
        storedFileId: persisted.storedFileId,
        fileName: path.basename(FILE_1),
        sizeBytes: inspected.sizeBytes,
        sha256: inspected.sha256,
        fingerprintJson: discovery.fingerprint,
      },
    });

    const drumsDiscovery = discovery.sheets.find((s) => s.sheetName === 'Drums')!;
    const dataType: ImportDataType = 'c2_drum';
    const sheetRow = await prisma.importSourceSheet.create({
      data: {
        fileId: fileRow.id,
        batchId: batch.id,
        sheetName: drumsDiscovery.sheetName,
        sheetIndex: drumsDiscovery.sheetIndex,
        rowCount: drumsDiscovery.rowCount,
        maxColumns: drumsDiscovery.maxColumns,
        headerRowNumber: drumsDiscovery.header!.rowNumber,
        headerConfidence: drumsDiscovery.header!.confidence,
        selectedDataType: dataType,
        action: 'IMPORT',
        columnsJson: drumsDiscovery.columns as unknown as object,
        sampleJson: drumsDiscovery.sample as unknown as object,
      },
    });

    const confirmable = proposeMapping(dataType, drumsDiscovery.columns).filter((p) => p.targetField && !p.ambiguous);
    await prisma.sourceColumnMapping.createMany({
      data: confirmable.map((p) => ({
        batchId: batch.id,
        sheetId: sheetRow.id,
        sourceColumnKey: p.sourceColumnKey,
        sourceHeader: p.sourceHeader,
        sourceIndex: drumsDiscovery.columns.find((c) => c.key === p.sourceColumnKey)!.index,
        targetField: p.targetField,
        confidence: p.confidence,
        matchReason: p.matchReason,
        ambiguous: false,
        status: 'CONFIRMED',
      })),
    });

    const job = await enqueueJob({ type: 'IMPORT_STAGE_SHEETS', payload: { batchId: batch.id }, idempotencyKey: `job-test-${Date.now()}` });
    jobId = job.id;
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { status: 'RUNNING', leaseOwner: 'jobs-test-worker', leaseUntil: new Date(Date.now() + 120_000) },
    });

    const result = await runStageSheetsJob({ batchId: batch.id }, { jobId: job.id, workerId: 'jobs-test-worker' });
    assert.equal(result.countsBySheet.Drums.source, 1639);

    const updatedBatch = await prisma.importBatch.findUnique({ where: { id: batch.id } });
    assert.equal(updatedBatch?.lifecycleStatus, 'VALIDATED');
    assert.equal(updatedBatch?.rowCount, 1639);

    const updatedJob = await prisma.backgroundJob.findUnique({ where: { id: job.id } });
    assert.deepEqual(updatedJob?.progressJson, { stage: 'DONE', percent: 100, processed: 1, total: 1 });
  });

  it('a second run of the same job is idempotent at the batch level (VALIDATED -> VALIDATED is refused by assertTransition, surfacing as an error rather than silently re-applying)', async (t) => {
    if (!batchId) return t.skip('previous test did not run');
    await assert.rejects(runStageSheetsJob({ batchId: batchId! }, { jobId: jobId!, workerId: 'jobs-test-worker' }), /IMPORT_INVALID_TRANSITION/);
  });
});
