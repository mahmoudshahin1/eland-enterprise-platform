// Import Center (generic import framework): background job handlers.
// docs/superpowers/plans/2026-12-12-c2-import-center.md Task 6 (IMPORT_STAGE_SHEETS) and Task 9
// (IMPORT_EXECUTE_BATCH, IMPORT_ROLLBACK_BATCH, added there).
//
// Registered into the worker's handler map in Task 9, once worker.ts's handler signature is
// widened to pass {jobId, workerId} through (today it only passes `payload`, which is enough for
// the existing HEALTHCHECK / C2_IMPORT_EXECUTE / EMAIL_OUTBOX_DRAIN handlers but not for a
// handler that needs to report progress or notice a cancellation mid-run). Until then, this
// handler is called directly -- by Task 7's /validate route once it exists, and by this task's
// own tests -- with an explicit {jobId, workerId} context.

import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { assertTransition } from './lifecycle';
import { markDuplicates, stageSheet } from './stagingService';
import { buildRelations } from './relations';
import { updateJobProgress } from '../jobs/jobQueue';

export interface MasterSnapshot {
  databaseName: string;
  cableMasterCount: number;
  drumMasterCount: number;
  rawMaterialCount: number;
  capturedAt: string;
}

/**
 * R-3 preflight: records, on the batch, which database the engine resolved against and how many
 * master rows it could see at staging time (stored under ImportBatch.metricsJson.masterSnapshot,
 * which already exists, so no schema change). Relation resolution always runs in the database the
 * engine is deployed in; this makes that target explicit and auditable.
 */
export async function captureMasterSnapshot(batchId: string): Promise<MasterSnapshot> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const [db] = await prisma.$queryRaw<{ db: string }[]>`SELECT current_database() AS db`;
  const [cableMasterCount, drumMasterCount, rawMaterialCount] = await Promise.all([
    prisma.cableMaster.count(),
    prisma.drumMaster.count(),
    prisma.rawMaterial.count(),
  ]);
  const snapshot: MasterSnapshot = {
    databaseName: db.db,
    cableMasterCount,
    drumMasterCount,
    rawMaterialCount,
    capturedAt: new Date().toISOString(),
  };
  const batch = await prisma.importBatch.findUnique({ where: { id: batchId }, select: { metricsJson: true } });
  const existing = (batch?.metricsJson && typeof batch.metricsJson === 'object' ? batch.metricsJson : {}) as Record<string, unknown>;
  await prisma.importBatch.update({
    where: { id: batchId },
    data: { metricsJson: { ...existing, masterSnapshot: snapshot } as unknown as object },
  });
  return snapshot;
}

export interface StageSheetsPayload {
  batchId: string;
}

export interface StageSheetsResult {
  countsBySheet: Record<string, { source: number; valid: number; warning: number; error: number; duplicate: number }>;
  relationCounts: Record<string, { total: number; resolved: number }>;
}

/**
 * Stages every sheet of a batch whose action is not IGNORE, marks duplicates per sheet, builds
 * cross-sheet relations once for the whole batch, and moves the batch to VALIDATED -- or, on any
 * failure, leaves it at DRAFT with failureJson set rather than silently losing the error. Reports
 * progress through four stages (READING, VALIDATING, RELATIONS, DONE) so a UI polling the batch
 * can show something better than "working...".
 */
export async function runStageSheetsJob(
  payload: StageSheetsPayload,
  ctx: { jobId: string; workerId: string }
): Promise<StageSheetsResult> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');

  const batch = await prisma.importBatch.findUnique({ where: { id: payload.batchId }, include: { sheets: true } });
  if (!batch) throw issue('NOT_FOUND', 'Import batch not found.');

  const sheetsToStage = batch.sheets.filter((s) => s.action === 'IMPORT');

  try {
    await captureMasterSnapshot(batch.id);
    const countsBySheet: StageSheetsResult['countsBySheet'] = {};

    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: 'READING', percent: 0, processed: 0, total: sheetsToStage.length || 1 });
    for (let i = 0; i < sheetsToStage.length; i++) {
      const sheet = sheetsToStage[i];
      const counts = await stageSheet(batch.id, sheet.id, { jobId: ctx.jobId, workerId: ctx.workerId });
      const duplicates = await markDuplicates(batch.id, sheet.id);
      countsBySheet[sheet.sheetName] = { ...counts, duplicate: duplicates, valid: counts.valid, error: counts.error };
      await updateJobProgress(ctx.jobId, ctx.workerId, {
        stage: 'VALIDATING',
        percent: Math.round(((i + 1) / Math.max(1, sheetsToStage.length)) * 70),
        processed: i + 1,
        total: sheetsToStage.length,
      });
    }

    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: 'RELATIONS', percent: 85, processed: sheetsToStage.length, total: sheetsToStage.length });
    const relationCounts = await buildRelations(batch.id);

    const totalCounts = Object.values(countsBySheet).reduce(
      (acc, c) => ({
        source: acc.source + c.source,
        valid: acc.valid + c.valid,
        warning: acc.warning + c.warning,
        error: acc.error + c.error,
        duplicate: acc.duplicate + c.duplicate,
      }),
      { source: 0, valid: 0, warning: 0, error: 0, duplicate: 0 }
    );

    if (batch.lifecycleStatus) assertTransition(batch.lifecycleStatus, 'VALIDATED');
    await prisma.importBatch.update({
      where: { id: batch.id },
      data: {
        lifecycleStatus: 'VALIDATED',
        rowCount: totalCounts.source,
        successCount: totalCounts.valid,
        errorCount: totalCounts.error,
        warningCount: totalCounts.warning,
        countsJson: { bySheet: countsBySheet, total: totalCounts } as unknown as object,
      },
    });

    await updateJobProgress(ctx.jobId, ctx.workerId, { stage: 'DONE', percent: 100, processed: sheetsToStage.length, total: sheetsToStage.length });
    return { countsBySheet, relationCounts: relationCounts as unknown as StageSheetsResult['relationCounts'] };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (batch.lifecycleStatus) {
      await prisma.importBatch.update({
        where: { id: batch.id },
        data: { failureJson: { stage: 'STAGING', message } as unknown as object },
      });
    }
    throw err;
  }
}
