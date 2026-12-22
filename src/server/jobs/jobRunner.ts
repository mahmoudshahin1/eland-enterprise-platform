import { LATE_SCAN_JOB, runLateScanJob } from '../quotationLate/lateScanJob';
import { claimNextJob, completeJob, failJob, heartbeatJob, requeueJob } from './jobQueue';
import { persistImportTransaction } from '../masterDataRepository';
import { drainEmailOutbox, scheduleEmailOutboxDrain } from '../emailOutboxService';
import { getPrisma } from '../db';
import { MARKET_PRICE_JOB, runMarketPriceJob } from '../market/marketPriceJobs';
import {
  runDryRunJob,
  runExecuteBatchJob,
  runRollbackBatchJob,
  runStageSheetsJob,
  type DryRunPayload,
  type RollbackPayload,
  type ExecuteBatchPayload,
  type StageSheetsPayload,
} from '../importCenter/jobs';

/** Context every handler receives; the first argument stays the bare payload so older handlers work unchanged. */
export interface JobContext {
  payload: unknown;
  jobId: string;
  workerId: string;
}
export type JobHandler = (payload: unknown, ctx: JobContext) => Promise<unknown>;

export const handlers = new Map<string, JobHandler>([
  ['HEALTHCHECK', async () => ({ ok: true })],
  [LATE_SCAN_JOB, async () => ({ ...(await runLateScanJob()) })],
  ['C2_IMPORT_EXECUTE', async (payload) => {
    if (!payload || typeof payload !== 'object') throw new Error('C2_IMPORT_EXECUTE payload is required.');
    const input = payload as Record<string, unknown>;
    const kind = input.kind;
    if (kind !== 'cables' && kind !== 'boms' && kind !== 'drums' && kind !== 'raw_materials') {
      throw new Error('Unsupported C2 import kind.');
    }
    if (!input.batch || typeof input.batch !== 'object') throw new Error('C2 import batch metadata is required.');
    await persistImportTransaction({
      ...(input as Parameters<typeof persistImportTransaction>[0]),
      kind,
      batch: input.batch as Parameters<typeof persistImportTransaction>[0]['batch'],
      actor: (input.actor as { id?: string; name?: string }) || {},
    });
    return { imported: true, kind };
  }],
  ['IMPORT_STAGE_SHEETS', async (payload, ctx) => {
    const input = payload && typeof payload === 'object' ? (payload as Partial<StageSheetsPayload>) : {};
    if (!input.batchId || typeof input.batchId !== 'string') throw new Error('IMPORT_STAGE_SHEETS payload requires batchId.');
    const result = await runStageSheetsJob({ batchId: input.batchId }, { jobId: ctx.jobId, workerId: ctx.workerId });
    // completeJob stores the handler result as progressJson, so keep the JobProgress shape (stage
    // DONE) and attach the summary, instead of overwriting the progress the job reported.
    const sheets = Object.keys(result.countsBySheet).length;
    return { stage: 'DONE', percent: 100, processed: sheets, total: sheets, countsBySheet: result.countsBySheet, relationCounts: result.relationCounts };
  }],
  ['IMPORT_EXECUTE_BATCH', async (payload, ctx) => {
    const input = payload && typeof payload === 'object' ? (payload as Partial<ExecuteBatchPayload>) : {};
    if (!input.batchId || typeof input.batchId !== 'string') throw new Error('IMPORT_EXECUTE_BATCH payload requires batchId.');
    const result = await runExecuteBatchJob({ batchId: input.batchId }, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: 'DONE', percent: 100, processed: result.totals?.toInsert ?? 0, total: result.totals?.toInsert ?? 0, ...result };
  }],
  ['IMPORT_ROLLBACK_BATCH', async (payload, ctx) => {
    const input = payload && typeof payload === 'object' ? (payload as Partial<RollbackPayload>) : {};
    if (!input.batchId || typeof input.batchId !== 'string') throw new Error('IMPORT_ROLLBACK_BATCH payload requires batchId.');
    const summary = await runRollbackBatchJob(input as RollbackPayload, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: 'DONE', percent: 100, processed: 1, total: 1, summary };
  }],
  ['IMPORT_DRY_RUN', async (payload, ctx) => {
    const input = payload && typeof payload === 'object' ? (payload as Partial<DryRunPayload>) : {};
    if (!input.batchId || typeof input.batchId !== 'string') throw new Error('IMPORT_DRY_RUN payload requires batchId.');
    const result = await runDryRunJob(input as DryRunPayload, { jobId: ctx.jobId, workerId: ctx.workerId });
    return { stage: 'DONE', percent: 100, processed: result.totals.toInsert, total: result.totals.toInsert, ...result };
  }],
  ['EMAIL_OUTBOX_DRAIN', async (payload) => {
    const input = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {};
    const result = await drainEmailOutbox(typeof input.limit === 'number' ? input.limit : 20);
    const prisma = getPrisma();
    let nextJobId: string | null = null;
    if (prisma) {
      const next = await prisma.emailOutbox.findFirst({
        where: { status: 'QUEUED', providerConfigured: true },
        orderBy: [{ nextAttemptAt: 'asc' }, { createdAt: 'asc' }],
        select: { nextAttemptAt: true },
      });
      if (next) {
        const job = await scheduleEmailOutboxDrain(next.nextAttemptAt ?? new Date(), 'worker-follow-up');
        nextJobId = job.id;
      }
    }
    return { ...result, nextJobId };
  }],
  // The daily market price fetch (queued by the worker's market tick): saves drafts only, never approves.
  [MARKET_PRICE_JOB, async (payload) => runMarketPriceJob(payload)],
]);

export function registeredJobTypes() {
  return [...handlers.keys()];
}

/** Claims and runs at most one job. Returns false when the queue had nothing to claim. */
export async function runOnce(
  workerId: string,
  isStopping: () => boolean = () => false,
  types: string[] = registeredJobTypes(),
): Promise<boolean> {
  // Only claim job types this worker has a handler for (the rc8 and branch workers share the table).
  const job = await claimNextJob(workerId, 60_000, types);
  if (!job) return false;

  const handler = handlers.get(job.type);
  if (!handler) {
    await failJob(job.id, workerId, `No handler registered for job type ${job.type}`);
    return true;
  }

  const heartbeat = setInterval(() => {
    void heartbeatJob(job.id, workerId).catch((error) =>
      console.error('[worker] heartbeat failed', { jobId: job.id, error }),
    );
  }, 20_000);

  try {
    const result = await handler(job.payload, { payload: job.payload, jobId: job.id, workerId });
    if (isStopping()) await requeueJob(job.id, workerId);
    else await completeJob(job.id, workerId, result as never);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failJob(job.id, workerId, message);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

