// Task 9 realistic run (dress rehearsal) on DEV: stages the real Cables / Drums / Put-up to Drums /
// Drums Used per Cable sheets (file 1), DBOM / DBOM Items / Routings (file 2) and the MBOM (file 3,
// streamed by the server-side reader) in a fresh batch via the worker job, dry-runs, submits,
// approves as a second user, executes via the worker, reports counts and timings, then rolls back
// through the IMPORT_ROLLBACK_BATCH worker job and verifies the promotion tables return to their
// prior counts and the masters' content hash is unchanged. Source files are only ever copied.
//
// Writes only when current_database() = energya_dev. Run: npx tsx scripts/c2/realisticPromotionRun.ts

import path from 'node:path';
import os from 'node:os';
import { promises as fs } from 'node:fs';
import { getPrisma, disconnectPrisma } from '../../src/server/db';
import { inspectUpload, persistSourceFile } from '../../src/server/importCenter/fileIntake';
import { discoverWorkbook } from '../../src/server/importCenter/discovery';
import { proposeMapping } from '../../src/server/importCenter/columnMatcher';
import { createBatch, submitBatch, approveBatch, executeBatch, startDryRun, startRollback } from '../../src/server/importCenter/batchService';
import { computeMasterContentHash } from '../../src/server/importCenter/promotion';
import { enqueueJob } from '../../src/server/jobs/jobQueue';
import { runOnce } from '../../src/server/jobs/jobRunner';
import type { ImportDataType } from '../../src/server/importCenter/fieldCatalog';

const FIXTURE_DIR = process.env.C2_FIXTURE_DIR || path.join(process.cwd(), 'data', 'c2-source');
const FILES: { file: string; sheets: { name: string; dataType: ImportDataType }[] }[] = [
  { file: 'Energya_C2_Data_1_Cables_Drums.xlsx', sheets: [
    { name: 'Cables', dataType: 'c2_cable' },
    { name: 'Drums', dataType: 'c2_drum' },
    { name: 'Put-up to Drums', dataType: 'c2_putup_drum' },
    { name: 'Drums Used per Cable', dataType: 'c2_drum_usage' },
  ] },
  { file: 'Energya_C2_Data_2_DBOM_Routing.xlsx', sheets: [
    { name: 'DBOM', dataType: 'c2_dbom' },
    { name: 'DBOM Items', dataType: 'c2_dbom_item' },
    { name: 'Routings', dataType: 'c2_routing' },
  ] },
  { file: 'Energya_C2_Data_3_MBOM.xlsx', sheets: [
    { name: 'MBOM (Preferred Routing)', dataType: 'c2_mbom' },
  ] },
];
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (...a: unknown[]) => console.log(`[${stamp()}]`, ...a);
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
  const hashBefore = await computeMasterContentHash();
  log('counts before', JSON.stringify(before), 'master hash', hashBefore);
  const out: Record<string, unknown> = { database: db.db, before, masterHashBefore: hashBefore };
  const timings: Record<string, number> = {};
  out.timings = timings;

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
    ({ id: batchId, batchNumber } = await createBatch(maker, 'Task 9 realistic run (dress rehearsal)'));
    let tUpload = Date.now();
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
    timings.uploadAndDiscoveryMs = Date.now() - tUpload;
    log('batch', batchNumber, 'upload+discovery', timings.uploadAndDiscoveryMs, 'ms');

    const stageJob = await enqueueJob({ type: 'IMPORT_STAGE_SHEETS', payload: { batchId }, idempotencyKey: `realrun-stage:${batchId}` });
    timings.stagingMs = await runJob(stageJob.id);
    const stagedBatch = await p.importBatch.findUnique({ where: { id: batchId } });
    out.stageCountsBySheet = (stagedBatch?.countsJson as any)?.bySheet;
    log('staged in', timings.stagingMs, 'ms', 'status', stagedBatch?.lifecycleStatus);
    log('stage job progress/result', JSON.stringify((await p.backgroundJob.findUnique({ where: { id: stageJob.id } }))?.progressJson ?? null).slice(0, 600));

    const dryJob = await startDryRun(batchId, maker);
    timings.dryRunMs = await runJob(dryJob.jobId);
    const staged = (await p.importBatch.findUnique({ where: { id: batchId } }))!;
    const dry = (staged.metricsJson as any).dryRun;
    out.stagedRows = staged.rowCount;
    out.dryRun = { entities: dry.entities, targets: dry.targets, totals: dry.totals, held: dry.held, datasets: dry.datasets };
    log('dry run in', timings.dryRunMs, 'ms; totals', JSON.stringify(dry.totals));
    out.afterDryRun = await counts();

    let t1 = Date.now();
    await submitBatch(batchId, maker);
    timings.submitMs = Date.now() - t1;
    const { batch } = await approveBatch(batchId, checker);
    const exec = await executeBatch(batchId, checker, { approvedBatchNumber: batch.batchNumber, workbookSha256: batch.stagedFingerprint! });
    timings.executeMs = await runJob(exec.jobId);
    const done = (await p.importBatch.findUnique({ where: { id: batchId } }))!;
    const result = (done.metricsJson as any).promotionResult;
    out.status = done.lifecycleStatus;
    out.execute = { totals: result.totals, held: result.held, entities: result.entities, targets: result.targets, datasets: result.datasets, durationMs: result.durationMs };
    out.afterExecute = await counts();
    log('executed in', timings.executeMs, 'ms; status', done.lifecycleStatus, JSON.stringify(result.totals));


  }

  // Evidence queries while the batch is still promoted.
  if (!resumeId) {
    const attrs = await p.$queryRaw<{ t: string; d: boolean | null; n: bigint }[]>`
      SELECT "entityType" t, ("attributesJson"->>'hasDifferences')::boolean d, count(*) n
      FROM "MasterSourceAttribute" WHERE "importBatchId" = ${batchId} GROUP BY 1, 2 ORDER BY 1, 2`;
    out.masterSourceAttributes = attrs.map((x) => ({ entityType: x.t, hasDifferences: x.d, rows: Number(x.n) }));
    const heldRows = await p.$queryRaw<{ o: string | null; r: string | null; n: bigint }[]>`
      SELECT "promotionOutcome" o, "promotionReason" r, count(*) n FROM "ImportSourceRow" WHERE "batchId" = ${batchId} GROUP BY 1,2 ORDER BY 3 DESC`;
    out.rowOutcomesAfterExecute = heldRows.map((x) => ({ outcome: x.o, reason: x.r, rows: Number(x.n) }));
    out.masterHashAfterExecute = await computeMasterContentHash();
    // dry run vs execute, per entity
    const d = out.dryRun as any; const e = out.execute as any;
    const mismatches: string[] = [];
    for (const k of new Set([...Object.keys(d.entities), ...Object.keys(e.entities)])) {
      if (JSON.stringify(d.entities[k]) !== JSON.stringify(e.entities[k])) mismatches.push(k);
    }
    for (const k of new Set([...Object.keys(d.targets), ...Object.keys(e.targets)])) {
      if (JSON.stringify(d.targets[k]) !== JSON.stringify(e.targets[k])) mismatches.push(`target:${k}`);
    }
    out.dryRunVsExecuteMismatches = mismatches;
    log('dry-run vs execute mismatches:', mismatches.length ? mismatches.join(',') : 'NONE');
  }

  const t0 = Date.now();
  const rbJob = await startRollback(batchId, checker);
  await runJob(rbJob.jobId);
  timings.rollbackMs = Date.now() - t0;
  out.rollback = (await p.importBatch.findUnique({ where: { id: batchId }, select: { rollbackSummary: true } }))?.rollbackSummary;
  out.masterHashAfter = await computeMasterContentHash();
  out.masterHashUnchanged = out.masterHashAfter === hashBefore;
  out.afterRollback = await counts();
  out.finalStatus = (await p.importBatch.findUnique({ where: { id: batchId }, select: { lifecycleStatus: true } }))?.lifecycleStatus;
  const heldByOutcome = await p.$queryRaw<{ o: string | null; r: string | null; n: bigint }[]>`
    SELECT "promotionOutcome" o, "promotionReason" r, count(*) n FROM "ImportSourceRow" WHERE "batchId" = ${batchId} GROUP BY 1,2 ORDER BY 3 DESC`;
  out.rowOutcomesAfterRollback = heldByOutcome.map((x) => ({ outcome: x.o, reason: x.r, rows: Number(x.n) }));
  out.batchNumber = batchNumber;
  out.batchId = batchId;
  log('rollback in', timings.rollbackMs, 'ms; after', JSON.stringify(out.afterRollback));
  const cmp = (a: Record<string, number>, b: Record<string, number>) => Object.keys(a).filter((k) => a[k] !== b[k]);
  out.countsDiffAfterRollbackVsBefore = cmp(before as never, out.afterRollback as never);
  const file = path.join(process.env.REAL_RUN_OUT || os.tmpdir(), 'task9-realistic-run.json');
  await fs.writeFile(file, JSON.stringify(out, (_k, v) => (typeof v === 'bigint' ? Number(v) : v), 2));
  console.log('written', file);
}

main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => disconnectPrisma());
