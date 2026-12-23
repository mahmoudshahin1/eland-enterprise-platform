import { randomUUID } from 'node:crypto';
import { disconnectPrisma } from '../db';
import { reapExpiredJobs } from './jobQueue';
import { runOnce } from './jobRunner';
import { marketScheduleSettings, tickMarketPriceSchedule } from '../market/marketPriceJobs';
import { lateScanEnabled, tickLateScan } from '../quotationLate/lateScanJob';

const workerId = process.env.WORKER_ID || `worker-${randomUUID()}`;
const pollMs = Number(process.env.WORKER_POLL_MS || 2000);
let stopping = false;

async function main() {
  console.log(`[worker] started: ${workerId}`);
  const reaper = setInterval(() => {
    void reapExpiredJobs().catch((error) => console.error('[worker] reaper failed', error));
  }, 60_000);
  // The daily market price fetch (exchange rates and LME prices); MARKET_PRICE_AUTO_FETCH=off turns it off.
  const market = marketScheduleSettings();
  console.log(`[worker] market price schedule: ${market.enabled ? `on (FX from ${market.fxHour}:00, LME from ${market.lmeHour}:00 Cairo, Sunday to Thursday)` : 'off'}`);
  const marketTick = market.enabled
    ? setInterval(() => {
        void tickMarketPriceSchedule().catch((error) => console.error('[worker] market price schedule failed', error));
      }, 60_000)
    : null;
  // R13 step 6L: tells people when a quotation is late in a department, once per stay; LATE_NOTICE_TICK=off turns it off.
  const lateOn = lateScanEnabled();
  console.log(`[worker] late quotation scan: ${lateOn ? 'on (every 5 minutes)' : 'off'}`);
  const lateTick = lateOn
    ? setInterval(() => {
        void tickLateScan().catch((error) => console.error('[worker] late scan schedule failed', error));
      }, 60_000)
    : null;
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
  if (marketTick) clearInterval(marketTick);
  if (lateTick) clearInterval(lateTick);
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
