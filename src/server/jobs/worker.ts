import { randomUUID } from 'node:crypto';
import { disconnectPrisma } from '../db';
import { reapExpiredJobs } from './jobQueue';
import { runOnce } from './jobRunner';

const workerId = process.env.WORKER_ID || `worker-${randomUUID()}`;
const pollMs = Number(process.env.WORKER_POLL_MS || 2000);
let stopping = false;

async function main() {
  console.log(`[worker] started: ${workerId}`);
  const reaper = setInterval(() => {
    void reapExpiredJobs().catch((error) => console.error('[worker] reaper failed', error));
  }, 60_000);
  while (!stopping) {
    try {
      const hadWork = await runOnce(workerId, () => stopping);
      if (!hadWork) await new Promise((resolve) => setTimeout(resolve, pollMs));
    } catch (error) {
      console.error('[worker] poll failed', error);
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  }
  clearInterval(reaper);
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
