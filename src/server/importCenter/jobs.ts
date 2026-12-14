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

import { isRawSourceType } from './fieldCatalog';
import { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { assertTransition } from './lifecycle';
import { markDuplicates, stageSheet } from './stagingService';
import { buildRelations } from './relations';
import { updateJobProgress } from '../jobs/jobQueue';
import { appendServerAuditTx } from '../serverAudit';
import { computeStagedFingerprint } from './batchService';
import { rollbackBatch, type RollbackSummary } from './rollback';
import { notifyWorkflowTransition } from '../workflowNotificationService';
import {
  assertMastersMatchDryRun,
  currentMasterSnapshot,
  runPromotion,
  summarizeHeld,
  totalsOf,
  type Checkpoint,
  type PlanResult,
  type PromotionCtx,
} from './promotion';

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

  const sheetsToStage = batch.sheets.filter((s) => s.action === 'IMPORT' && !isRawSourceType(s.detectedDataType)); // D7: raw-source sheets are never staged/promoted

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
    // Re-staging invalidates any earlier dry run (P10): it described rows that no longer exist.
    await prisma.$executeRaw`UPDATE "ImportBatch" SET "metricsJson" = "metricsJson" - 'dryRun' - 'promotion' WHERE id = ${batch.id} AND "metricsJson" IS NOT NULL`;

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

// --- Task 9: dry run and execution ---------------------------------------------------------------

export interface DryRunPayload {
  batchId: string;
  actorId?: string | null;
  actorName?: string | null;
}

/** Plans the whole promotion without writing any promotion table, and stores the result under metricsJson.dryRun. */
export async function runDryRunJob(
  payload: DryRunPayload,
  ctx: PromotionCtx = {}
): Promise<{ fingerprint: string; totals: ReturnType<typeof totalsOf>; held: Record<string, number>; durationMs: number }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch = await prisma.importBatch.findUnique({ where: { id: payload.batchId } });
  if (!batch || batch.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  if (!['VALIDATED', 'AWAITING_APPROVAL', 'APPROVED'].includes(batch.lifecycleStatus)) {
    throw issue('CONFLICT', `A dry run needs a validated batch (current status: ${batch.lifecycleStatus}).`, { code: 'BATCH_NOT_EDITABLE' });
  }
  const startedAt = Date.now();
  const fingerprint = await computeStagedFingerprint(batch.id);
  const masterSnapshot = await currentMasterSnapshot();
  const result = await runPromotion(batch.id, 'dry', ctx);
  const totals = totalsOf(result);
  const held = summarizeHeld(result);
  const durationMs = Date.now() - startedAt;
  const dryRun = {
    fingerprint,
    rowCount: batch.rowCount,
    at: new Date().toISOString(),
    durationMs,
    masterSnapshot,
    entities: result.entities,
    targets: result.targets,
    datasets: result.datasets,
    totals,
    held,
  };
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`UPDATE "ImportBatch"
      SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{dryRun}', ${JSON.stringify(dryRun)}::jsonb)
      WHERE id = ${batch.id}`;
    await appendServerAuditTx(tx, {
      actorId: payload.actorId ?? null,
      actorName: payload.actorName ?? null,
      entity: 'ImportBatch',
      entityId: batch.batchNumber,
      action: 'IMPORT_DRY_RUN',
      newValue: { fingerprint, totals, held, durationMs },
    });
  });
  return { fingerprint, totals, held, durationMs };
}

export interface ExecuteBatchPayload {
  batchId: string;
}

async function auditTransition(
  batchId: string,
  data: Record<string, unknown>,
  action: string,
  newValue: Record<string, unknown>,
  actor: { id: string; name: string },
  extra?: (tx: Parameters<Parameters<NonNullable<ReturnType<typeof getPrisma>>['$transaction']>[0]>[0]) => Promise<void>
) {
  const prisma = getPrisma()!;
  await prisma.$transaction(async (tx) => {
    const row = await tx.importBatch.update({ where: { id: batchId }, data: data as never });
    if (extra) await extra(tx);
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name,
      entity: 'ImportBatch',
      entityId: row.batchNumber,
      action,
      newValue: { lifecycleStatus: row.lifecycleStatus, ...newValue },
    });
  });
}

/**
 * IMPORT_EXECUTE_BATCH: QUEUED (or a FAILED retry / a PROCESSING re-claim) -> PROCESSING -> COMPLETED | FAILED.
 * Promotion is chunked with a checkpoint, so a retried or re-claimed job resumes without duplicating rows.
 */
export async function runExecuteBatchJob(
  payload: ExecuteBatchPayload,
  ctx: PromotionCtx = {}
): Promise<{ status: string; totals?: ReturnType<typeof totalsOf>; held?: Record<string, number>; durationMs?: number }> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const batch0 = await prisma.importBatch.findUnique({ where: { id: payload.batchId } });
  if (!batch0 || batch0.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');
  const actor = { id: `worker:${ctx.workerId ?? 'inline'}`, name: 'Import worker' };

  let status = batch0.lifecycleStatus as Parameters<typeof assertTransition>[0];
  if (status === 'COMPLETED') return { status: 'COMPLETED' }; // a duplicate delivery of an already finished job
  if (status === 'FAILED') {
    assertTransition(status, 'QUEUED');
    await auditTransition(batch0.id, { lifecycleStatus: 'QUEUED' }, 'IMPORT_REQUEUE', { reason: 'retry after failure' }, actor);
    status = 'QUEUED';
  }
  const resuming = status === 'PROCESSING';
  if (status === 'QUEUED') {
    assertTransition(status, 'PROCESSING');
    await auditTransition(
      batch0.id,
      { lifecycleStatus: 'PROCESSING', startedAt: new Date(), stageLabel: 'PROMOTING', progressPercent: 0, failureJson: Prisma.DbNull },
      'IMPORT_PROCESSING',
      { jobId: ctx.jobId ?? null },
      actor
    );
  } else if (!resuming) {
    throw issue('CONFLICT', `IMPORT_INVALID_TRANSITION: cannot execute a batch in status ${status}.`, { from: status, to: 'PROCESSING' });
  }

  const startedAt = Date.now();
  try {
    const batch = (await prisma.importBatch.findUnique({ where: { id: batch0.id } }))!;
    const fingerprint = await computeStagedFingerprint(batch.id);
    if (batch.stagedFingerprint !== fingerprint) {
      throw issue('CONFLICT', 'The staged file set no longer matches the approved fingerprint.', { code: 'IMPORT_FINGERPRINT_MISMATCH' });
    }
    const metrics = (batch.metricsJson && typeof batch.metricsJson === 'object' ? batch.metricsJson : {}) as Record<string, any>;
    const dryRun = metrics.dryRun as { fingerprint?: string; rowCount?: number; masterSnapshot?: { cableMasterCount: number; drumMasterCount: number; rawMaterialCount: number; contentHash?: string } } | undefined;
    if (!dryRun?.fingerprint) throw issue('CONFLICT', 'No dry run exists for this batch.', { code: 'DRY_RUN_REQUIRED' });
    if (dryRun.fingerprint !== fingerprint || dryRun.rowCount !== batch.rowCount) {
      throw issue('CONFLICT', 'The dry run no longer matches the staged batch.', { code: 'DRY_RUN_FINGERPRINT_MISMATCH' });
    }

    // R-3 pre-flight: promotion must run in the database the batch was staged and dry-run against.
    const snapshot = await currentMasterSnapshot();
    const stagedDb = metrics.masterSnapshot?.databaseName as string | undefined;
    if (stagedDb && stagedDb !== snapshot.databaseName) {
      throw issue('CONFLICT', `This batch was staged against database "${stagedDb}" but the worker is connected to "${snapshot.databaseName}".`, {
        code: 'MASTER_DATABASE_MISMATCH',
      });
    }
    // Content-hash gate (F1): the API refuses a stale dry run before queueing; this re-check covers
    // the window between queueing and the worker picking the job up. The batch is already PROCESSING
    // here (lifecycle has no QUEUED -> FAILED edge), so a mismatch FAILs it with DRY_RUN_STALE_MASTERS
    // via the catch below, before any promotion write. Nothing has been written, so the user starts a
    // fresh batch: re-stage, dry-run, submit, approve.
    await assertMastersMatchDryRun(dryRun);
    const mastersChangedSinceDryRun = false;

    const checkpoint = (metrics.promotion as Checkpoint | undefined) ?? null;
    const result: PlanResult = await runPromotion(batch.id, 'execute', ctx, checkpoint && checkpoint.version === 1 ? checkpoint : null);
    const totals = totalsOf(result);
    const held = summarizeHeld(result);
    const durationMs = Date.now() - startedAt;

    assertTransition('PROCESSING', 'COMPLETED');
    const completion = { ...result, totals, held, durationMs, masterSnapshot: snapshot, mastersChangedSinceDryRun, completedAt: new Date().toISOString() };
    await auditTransition(
      batch.id,
      { lifecycleStatus: 'COMPLETED', completedAt: new Date(), executedAt: new Date(), stageLabel: 'DONE', progressPercent: 100, skippedCount: totals.held },
      'IMPORT_COMPLETE',
      { totals, held, datasets: result.datasets, durationMs },
      actor,
      async (tx) => {
        for (const dataType of result.datasets) {
          const current = await tx.importDatasetVersion.findUnique({ where: { dataType } });
          const previousBatchId = current && current.activeBatchId !== batch.id ? current.activeBatchId : current?.previousBatchId ?? null;
          await tx.importDatasetVersion.upsert({
            where: { dataType },
            create: { dataType, activeBatchId: batch.id, previousBatchId, activatedById: actor.id },
            update: { activeBatchId: batch.id, previousBatchId, activatedAt: new Date(), activatedById: actor.id },
          });
        }
        await tx.$executeRaw`UPDATE "ImportBatch"
          SET "metricsJson" = jsonb_set(COALESCE("metricsJson", '{}'::jsonb), '{promotionResult}', ${JSON.stringify(completion)}::jsonb)
          WHERE id = ${batch.id}`;
      }
    );
    await notifyWorkflowTransition('C2_BATCH_PROMOTED', {
      batchNumber: batch.batchNumber,
      promotedRowCount: totals.toInsert,
    }).catch((err) => {
      console.warn('[import-center] C2_BATCH_PROMOTED notification failed (batch kept COMPLETED)', batch.batchNumber, err);
    });
    return { status: 'COMPLETED', totals, held, durationMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code = (err as { details?: { code?: string } })?.details?.code;
    const current = await prisma.importBatch.findUnique({ where: { id: batch0.id }, select: { lifecycleStatus: true } });
    if (current?.lifecycleStatus === 'PROCESSING') {
      await auditTransition(
        batch0.id,
        { lifecycleStatus: 'FAILED', failureJson: { stage: 'EXECUTE', code: code ?? null, message, at: new Date().toISOString() } },
        'IMPORT_FAIL',
        { code: code ?? null, message },
        actor
      ).catch(() => undefined);
    }
    throw err;
  }
}

// --- Task 9 / F2: rollback as a job ----------------------------------------------------------------

export interface RollbackPayload {
  batchId: string;
  actorId?: string | null;
  actorName?: string | null;
  actorEmail?: string | null;
}

/** IMPORT_ROLLBACK_BATCH: the requesting actor (recorded by the route) is the audit actor, not the worker. */
export async function runRollbackBatchJob(payload: RollbackPayload, ctx: { jobId?: string; workerId?: string } = {}): Promise<RollbackSummary> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  try {
    return await rollbackBatch(payload.batchId, {
      id: payload.actorId ?? `worker:${ctx.workerId ?? 'inline'}`,
      name: payload.actorName ?? 'Import worker',
      email: payload.actorEmail ?? '',
    } as never);
  } catch (err) {
    // Not rolled back: release the ROLLING_BACK marker so the user can retry.
    await prisma.$executeRaw`UPDATE "ImportBatch" SET "stageLabel" = NULL WHERE id = ${payload.batchId} AND "stageLabel" = 'ROLLING_BACK'`.catch(() => undefined);
    throw err;
  }
}
