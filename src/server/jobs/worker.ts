import { randomUUID } from 'node:crypto';
import { disconnectPrisma } from '../db';
import { claimNextJob, completeJob, failJob, heartbeatJob } from './jobQueue';

type JobHandler = (payload: unknown) => Promise<unknown>;

const handlers = new Map<string, JobHandler>([
  ['HEALTHCHECK', async () => ({ ok: true })],
]);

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
