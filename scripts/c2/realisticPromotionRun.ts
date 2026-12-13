// Task 9 realistic dry run on DEV: stages the real Drums / Put-up to Drums / Drums Used per Cable
// sheets (file 1) and DBOM / DBOM Items / Routings (file 2) in a fresh batch via the worker job,
// dry-runs, approves as a second user, executes via the worker, reports counts and timings, then
// rolls back and verifies the promotion tables return to their prior counts.
//
// Writes only when current_database() = energya_dev. Run: npx tsx scripts/c2/realisticPromotionRun.ts

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { getPrisma, disconnectPrisma } from '../../src/server/db';
import { inspectUpload, persistSourceFile } from '../../src/server/importCenter/fileIntake';
import { discoverWorkbook } from '../../src/server/importCenter/discovery';
import { proposeMapping } from '../../src/server/importCenter/columnMatcher';
import { createBatch, submitBatch, approveBatch, executeBatch, startDryRun } from '../../src/server/importCenter/batchService';
import { rollbackBatch } from '../../src/server/importCenter/rollback';
import { enqueueJob } from '../../src/server/jobs/jobQueue';
import { runOnce } from '../../src/server/jobs/jobRunner';
import type { ImportDataType } from '../../src/server/importCenter/fieldCatalog';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const FILES: { file: string; sheets: { name: string; dataType: ImportDataType }[] }[] = [
  { file: 'Energya_C2_Data_1_Cables_Drums.xlsx', sheets: [
    { name: 'Drums', dataType: 'c2_drum' },
    { name: 'Put-up to Drums', dataType: 'c2_putup_drum' },
    { name: 'Drums Used per Cable', dataType: 'c2_drum_usage' },
  ] },
  { file: 'Energya_C2_Data_2_DBOM_Routing.xlsx', sheets: [
    { name: 'DBOM', dataType: 'c2_dbom' },
    { name: 'DBOM Items', dataType: 'c2_dbom_item' },
    { name: 'Routings', dataType: 'c2_routing' },
  ] },
];
const maker = { id: 'u-realrun-maker', name: 'Real run maker', email: 'realrun-maker@import.center' } as never;
const checker = { id: 'u-realrun-checker', name: 'Real run checker', email: 'realrun-checker@import.center' } as never;

async function counts() {
  const p = getPrisma()!;
  const [cable, drum, raw, sm, attr, cpu, pud, usage, bom, items, routing, lines, dv] = await Promise.all([
    p.cableMaster.count(), p.drumMaster.count(), p.rawMaterial.count(), p.sourceMaterial.count(),
    p.masterSourceAttribute.count(), p.cablePutUp.count(), p.putUpDrum.count(), p.materialDrumUsage.count(),
    p.designBom.count(), p.designBomItem.count(), p.routing.count(), p.manufacturingBomLine.count(), p.importDatasetVersion.count(),
  ]);
  return { CableMaster: cable, DrumMaster: drum, RawMaterial: raw, SourceMaterial: sm, MasterSourceAttribute: attr, CablePutUp: cpu, PutUpDrum: pud, MaterialDrumUsage: usage, DesignBom: bom, DesignBomItem: items, Routing: routing, ManufacturingBomLine: lines, ImportDatasetVersion: dv };
}

async function runJob(jobId: string): Promise<number> {
  const p = getPrisma()!;
  await p.backgroundJob.update({ where: { id: jobId }, data: { priority: 10_000 } });
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) {
    await runOnce('realistic-run-worker');
    const job = await p.backgroundJob.findUnique({ where: { id: jobId } });
    if (job && job.status !== 'QUEUED' && job.status !== 'RUNNING') {
      if (job.status !== 'SUCCEEDED') throw new Error(`job ${jobId} ended ${job.status}: ${job.lastError}`);
      return Date.now() - t0;
    }
  }
  throw new Error(`job ${jobId} was not processed`);
}

async function main() {
  const p = getPrisma()!;
  const [db] = await p.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  console.log('current_database =', db.db);
  if (db.db !== 'energya_dev') throw new Error(`ABORT: refusing to write to ${db.db}`);

  const before = await counts();
  console.log('counts before', JSON.stringify(before));
  const out: Record<string, unknown> = { database: db.db, before };

  const resumeId = process.env.RESUME_BATCH_ID;
  let batchId: string;
  let batchNumber: string;
  if (resumeId) {
    // Resume after the execute phase (e.g. when rollback had to be re-run): reuse the stored dry-run / execution results.
    const b = (await p.importBatch.findUnique({ where: { id: resumeId } }))!;
    batchId = b.id; batchNumber = b.batchNumber;
    const m = b.metricsJson as any;
    out.resumed = true;
    out.stagedRows = b.rowCount;
    out.dryRun = { entities: m.dryRun.entities, targets: m.dryRun.targets, totals: m.dryRun.totals, held: m.dryRun.held, datasets: m.dryRun.datasets, durationMs: m.dryRun.durationMs };
    out.execute = { totals: m.promotionResult.totals, held: m.promotionResult.held, entities: m.promotionResult.entities, targets: m.promotionResult.targets, datasets: m.promotionResult.datasets, durationMs: m.promotionResult.durationMs };
    out.status = b.lifecycleStatus;
    out.afterExecute = await counts();
  } else {
    ({ id: batchId, batchNumber } = await createBatch(maker, 'Task 9 realistic run'));
    for (const f of FILES) {
      const src = path.join(FIXTURE_DIR, f.file);
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ic-real-run-'));
      const tempPath = path.join(tempDir, f.file);
      await fs.copyFile(src, tempPath);
      const inspected = await inspectUpload(tempPath, f.file);
      const { storedFileId, storageKey } = await persistSourceFile(tempPath, inspected, f.file, maker);
      await fs.rm(tempDir, { recursive: true, force: true });
      const discovery = await discoverWorkbook({ path: path.join(process.cwd(), '.storage', storageKey), kind: 'xlsx' });
      const fileRow = await p.importSourceFile.create({
        data: { batchId, storedFileId, fileName: f.file, sizeBytes: inspected.sizeBytes, sha256: inspected.sha256, fingerprintJson: discovery.fingerprint },
      });
      for (const target of f.sheets) {
        const sd = discovery.sheets.find((s) => s.sheetName === target.name)!;
        const sheetRow = await p.importSourceSheet.create({
          data: {
            fileId: fileRow.id, batchId, sheetName: sd.sheetName, sheetIndex: sd.sheetIndex, rowCount: sd.rowCount, maxColumns: sd.maxColumns,
            detectedDataType: target.dataType, detectionConfidence: 1, headerRowNumber: sd.header?.rowNumber ?? 1, headerConfidence: sd.header?.confidence ?? 1,
            selectedDataType: target.dataType, action: 'IMPORT', columnsJson: sd.columns as unknown as object, sampleJson: sd.sample as unknown as object,
          },
        });
        const confirmable = proposeMapping(target.dataType, sd.columns).filter((x) => x.targetField && !x.ambiguous);
        await p.sourceColumnMapping.createMany({
          data: confirmable.map((x) => ({
            batchId, sheetId: sheetRow.id, sourceColumnKey: x.sourceColumnKey, sourceHeader: x.sourceHeader,
            sourceIndex: sd.columns.find((c) => c.key === x.sourceColumnKey)!.index, targetField: x.targetField, confidence: x.confidence,
            matchReason: x.matchReason, ambiguous: false, status: 'CONFIRMED' as const,
          })),
        });
      }
    }
    console.log('batch', batchNumber);

    const stageJob = await enqueueJob({ type: 'IMPORT_STAGE_SHEETS', payload: { batchId }, idempotencyKey: `realrun-stage:${batchId}` });
    out.stagingMs = await runJob(stageJob.id);
    console.log('staged in', out.stagingMs, 'ms');

    const dryJob = await startDryRun(batchId, maker);
    out.dryRunMs = await runJob(dryJob.jobId);
    const staged = (await p.importBatch.findUnique({ where: { id: batchId } }))!;
    const dry = (staged.metricsJson as any).dryRun;
    out.stagedRows = staged.rowCount;
    out.dryRun = { entities: dry.entities, targets: dry.targets, totals: dry.totals, held: dry.held, datasets: dry.datasets };
    console.log('dry run in', out.dryRunMs, 'ms; totals', JSON.stringify(dry.totals));
    out.afterDryRun = await counts();

    await submitBatch(batchId, maker);
    const { batch } = await approveBatch(batchId, checker);
    const exec = await executeBatch(batchId, checker, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
    out.executeMs = await runJob(exec.jobId);
    const done = (await p.importBatch.findUnique({ where: { id: batchId } }))!;
    const result = (done.metricsJson as any).promotionResult;
    out.status = done.lifecycleStatus;
    out.execute = { totals: result.totals, held: result.held, entities: result.entities, targets: result.targets, datasets: result.datasets, durationMs: result.durationMs };
    out.afterExecute = await counts();
    console.log('executed in', out.executeMs, 'ms; status', done.lifecycleStatus, JSON.stringify(result.totals));


  }

  const t0 = Date.now();
  const rb = await rollbackBatch(batchId, checker);
  out.rollbackMs = Date.now() - t0;
  out.rollback = rb;
  out.afterRollback = await counts();
  out.finalStatus = (await p.importBatch.findUnique({ where: { id: batchId }, select: { lifecycleStatus: true } }))?.lifecycleStatus;
  const heldByOutcome = await p.$queryRaw<{ o: string | null; r: string | null; n: bigint }[]>`
    SELECT "promotionOutcome" o, "promotionReason" r, count(*) n FROM "ImportSourceRow" WHERE "batchId" = ${batchId} GROUP BY 1,2 ORDER BY 3 DESC`;
  out.rowOutcomesAfterRollback = heldByOutcome.map((x) => ({ outcome: x.o, reason: x.r, rows: Number(x.n) }));
  out.batchNumber = batchNumber;
  out.batchId = batchId;
  console.log('rollback in', out.rollbackMs, 'ms; after', JSON.stringify(out.afterRollback));
  const file = path.join(process.env.REAL_RUN_OUT || os.tmpdir(), 'task9-realistic-run.json');
  await fs.writeFile(file, JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));
  console.log('written', file);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => disconnectPrisma());
