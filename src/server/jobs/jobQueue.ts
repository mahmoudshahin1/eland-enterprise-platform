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
      maxAttempts: input.maxAttempts ?? 3,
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
    maxAttempts: 3,
  });
}

export async function claimNextJob(workerId: string, leaseMs = 60_000) {
  const prisma = requirePrisma();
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
  return prisma.backgroundJob.updateMany({
    where: { id, leaseOwner: workerId },
    data: { status: terminal ? BackgroundJobStatus.FAILED : BackgroundJobStatus.QUEUED, lastError: error, leaseUntil: null, leaseOwner: null },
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
