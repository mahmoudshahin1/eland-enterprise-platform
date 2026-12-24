import { BackgroundJobStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../db';

export type EnqueueJobInput = {
  type: string;
  payload: Prisma.InputJsonValue;
  priority?: number;
  runAfter?: Date;
  maxAttempts?: number;
  idempotencyKey?: string;
};

export const JOB_RETRY_MINUTES = [1, 5, 15, 60] as const;

export function retryDelayMs(attempts: number) {
  const minutes = JOB_RETRY_MINUTES[Math.min(Math.max(attempts, 1), JOB_RETRY_MINUTES.length) - 1];
  return minutes * 60_000;
}

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw new Error('PostgreSQL is not configured or not reachable.');
  return prisma;
}

export async function enqueueJob(input: EnqueueJobInput) {
  const prisma = requirePrisma();
  if (input.idempotencyKey) {
    const existing = await prisma.backgroundJob.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (existing) return existing;
  }
  return prisma.backgroundJob.create({
    data: {
      type: input.type,
      payload: input.payload,
      priority: input.priority ?? 0,
      runAfter: input.runAfter ?? new Date(),
      maxAttempts: input.maxAttempts ?? 5,
      idempotencyKey: input.idempotencyKey,
    },
  });
}

export async function enqueueC2ImportJob(input: {
  kind: 'cables' | 'boms' | 'drums' | 'raw_materials';
  batch: Prisma.InputJsonValue;
  rows: Prisma.InputJsonValue;
  actor?: { id?: string; name?: string };
  idempotencyKey?: string;
}) {
  return enqueueJob({
    type: 'C2_IMPORT_EXECUTE',
    payload: { kind: input.kind, batch: input.batch, rows: input.rows, actor: input.actor || {} },
    idempotencyKey: input.idempotencyKey,
    maxAttempts: 5,
  });
}

/**
 * Claims the next runnable job. `types` is an optional allowlist: when given, only jobs of those
 * types are claimed (both fresh QUEUED jobs and expired-lease RUNNING ones), so a worker never
 * claims a job type it has no handler for. Omitted = any type (unchanged behaviour). An empty
 * array claims nothing.
 */
export async function claimNextJob(workerId: string, leaseMs = 60_000, types?: string[]) {
  const prisma = requirePrisma();
  if (types && types.length === 0) return null;
  const typeFilter: Prisma.BackgroundJobWhereInput = types ? { type: { in: types } } : {};
  const now = new Date();
  const leaseUntil = new Date(now.getTime() + leaseMs);
  return prisma.$transaction(async (tx) => {
    const candidate = await tx.backgroundJob.findFirst({
      where: {
        OR: [
          { status: BackgroundJobStatus.QUEUED, runAfter: { lte: now } },
          { status: BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } },
        ],
        cancelRequestedAt: null,
        ...typeFilter,
      },
      orderBy: [{ priority: 'desc' }, { runAfter: 'asc' }, { createdAt: 'asc' }],
    });
    if (!candidate) return null;

    const claimed = await tx.backgroundJob.updateMany({
      where: {
        id: candidate.id,
        OR: [
          { status: BackgroundJobStatus.QUEUED },
          { status: BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } },
        ],
      },
      data: {
        status: BackgroundJobStatus.RUNNING,
        leaseOwner: workerId,
        leaseUntil,
        heartbeatAt: now,
        attempts: { increment: 1 },
      },
    });
    return claimed.count === 1 ? tx.backgroundJob.findUnique({ where: { id: candidate.id } }) : null;
  });
}

export async function heartbeatJob(id: string, workerId: string, leaseMs = 60_000) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: BackgroundJobStatus.RUNNING, leaseOwner: workerId },
    data: { heartbeatAt: new Date(), leaseUntil: new Date(Date.now() + leaseMs) },
  });
}

export interface JobProgress {
  stage: string;
  percent: number;
  processed: number;
  total: number;
}

/**
 * Records progress on a running job and extends its lease in the same write, so a long-running
 * handler (Import Center's staging/execution jobs, Task 6/9) that keeps reporting progress never
 * has its lease expire out from under it. Only ever applies when `workerId` still holds the
 * lease (`updateMany`'s `leaseOwner` guard) -- a worker whose lease already expired and was
 * reclaimed by another worker silently has no effect here, rather than clobbering the new
 * owner's state.
 */
export async function updateJobProgress(
  id: string,
  workerId: string,
  progress: JobProgress,
  leaseMs = 60_000
): Promise<void> {
  await requirePrisma().backgroundJob.updateMany({
    where: { id, status: BackgroundJobStatus.RUNNING, leaseOwner: workerId },
    data: {
      progressJson: progress as unknown as Prisma.InputJsonValue,
      heartbeatAt: new Date(),
      leaseUntil: new Date(Date.now() + leaseMs),
    },
  });
}

/** Whether cancellation has been requested for this job. A handler should check this between
 * chunks of long-running work and stop cleanly rather than after the fact. */
export async function isCancelRequested(id: string): Promise<boolean> {
  const job = await requirePrisma().backgroundJob.findUnique({ where: { id }, select: { cancelRequestedAt: true } });
  return Boolean(job?.cancelRequestedAt);
}

export async function completeJob(id: string, workerId: string, progressJson?: Prisma.InputJsonValue) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: BackgroundJobStatus.RUNNING, leaseOwner: workerId },
    data: { status: BackgroundJobStatus.SUCCEEDED, progressJson, leaseUntil: null, leaseOwner: null },
  });
}

export async function failJob(id: string, workerId: string, error: string) {
  const prisma = requirePrisma();
  const job = await prisma.backgroundJob.findFirst({ where: { id, leaseOwner: workerId } });
  if (!job) return { count: 0 };
  const terminal = job.attempts >= job.maxAttempts;
  const nextRunAfter = new Date(Date.now() + retryDelayMs(job.attempts));
  return prisma.backgroundJob.updateMany({
    where: { id, leaseOwner: workerId },
    data: {
      status: terminal ? BackgroundJobStatus.FAILED : BackgroundJobStatus.QUEUED,
      lastError: error,
      runAfter: terminal ? job.runAfter : nextRunAfter,
      leaseUntil: null,
      leaseOwner: null,
      heartbeatAt: null,
    },
  });
}

/** Return a running job to the queue after a graceful shutdown. */
export async function requeueJob(id: string, workerId: string, runAfter = new Date()) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: BackgroundJobStatus.RUNNING, leaseOwner: workerId },
    data: { status: BackgroundJobStatus.QUEUED, runAfter, leaseUntil: null, leaseOwner: null, heartbeatAt: null },
  });
}

/** Recover jobs whose worker died without waiting for a new claim attempt. */
export async function reapExpiredJobs(now = new Date()) {
  return requirePrisma().backgroundJob.updateMany({
    where: { status: BackgroundJobStatus.RUNNING, leaseUntil: { lt: now } },
    data: {
      status: BackgroundJobStatus.QUEUED,
      runAfter: now,
      leaseUntil: null,
      leaseOwner: null,
      heartbeatAt: null,
      lastError: 'Worker lease expired; job re-queued for recovery.',
    },
  });
}

export async function requestJobCancellation(id: string) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: { in: [BackgroundJobStatus.QUEUED, BackgroundJobStatus.RUNNING] } },
    data: { cancelRequestedAt: new Date(), status: BackgroundJobStatus.CANCELLED, leaseUntil: null, leaseOwner: null },
  });
}

/** Re-queue a terminal failure after an administrator has reviewed it. */
export async function retryFailedJob(id: string) {
  return requirePrisma().backgroundJob.updateMany({
    where: { id, status: BackgroundJobStatus.FAILED },
    data: {
      status: BackgroundJobStatus.QUEUED,
      runAfter: new Date(),
      attempts: 0,
      lastError: null,
      cancelRequestedAt: null,
      leaseUntil: null,
      leaseOwner: null,
      heartbeatAt: null,
    },
  });
}

export async function listBackgroundJobs(limit = 100) {
  return requirePrisma().backgroundJob.findMany({
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    take: Math.min(Math.max(limit, 1), 250),
  });
}
