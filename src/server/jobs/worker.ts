import { randomUUID } from 'node:crypto';
import { disconnectPrisma } from '../db';
import { claimNextJob, completeJob, failJob, heartbeatJob } from './jobQueue';
import { persistImportTransaction } from '../masterDataRepository';

type JobHandler = (payload: unknown) => Promise<unknown>;

const handlers = new Map<string, JobHandler>([
  ['HEALTHCHECK', async () => ({ ok: true })],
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
]);

export function registeredJobTypes() {
  return [...handlers.keys()];
}

const workerId = process.env.WORKER_ID || `worker-${randomUUID()}`;
const pollMs = Number(process.env.WORKER_POLL_MS || 2000);
let stopping = false;

async function runOnce() {
  const job = await claimNextJob(workerId);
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
    const result = await handler(job.payload);
    await completeJob(job.id, workerId, result as never);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failJob(job.id, workerId, message);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

async function main() {
  console.log(`[worker] started: ${workerId}`);
  while (!stopping) {
    try {
      const hadWork = await runOnce();
      if (!hadWork) await new Promise((resolve) => setTimeout(resolve, pollMs));
    } catch (error) {
      console.error('[worker] poll failed', error);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
  await disconnectPrisma();
  console.log('[worker] stopped');
}

function stop(signal: string) {
  if (!stopping) {
    stopping = true;
    console.log(`[worker] received ${signal}; stopping after current job`);
  }
}

process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

void main().catch(async (error) => {
  console.error('[worker] fatal', error);
  await disconnectPrisma();
  process.exitCode = 1;
});
