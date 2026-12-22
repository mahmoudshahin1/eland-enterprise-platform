/**
 * R13 step 6L (LR9): the late scan on the job runner. The worker looks every minute and queues one QUOTATION_LATE_SCAN
 * job per five-minute slot (the job key names the slot, so several workers queue it once). The job is read-only on
 * quotations (lateNoticeScan.ts). Env: LATE_NOTICE_TICK=off turns the schedule off (the scan can still be queued by hand).
 */

import { enqueueJob } from '../jobs/jobQueue';
import { runLateScan, type LateScanResult } from './lateNoticeScan';

export const LATE_SCAN_JOB = 'QUOTATION_LATE_SCAN';
export const LATE_SCAN_SLOT_MS = 5 * 60_000;

export function lateScanEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.LATE_NOTICE_TICK ?? '').trim().toLowerCase() !== 'off';
}

/** The job key of the five-minute slot that contains `now`. */
export function lateScanSlotKey(now: Date): string {
  return `${LATE_SCAN_JOB}:${Math.floor(now.getTime() / LATE_SCAN_SLOT_MS)}`;
}

export interface LateTickDeps {
  now: () => Date;
  enabled: boolean;
  enqueue: (key: string) => Promise<unknown>;
}

const defaultTickDeps = (): LateTickDeps => ({
  now: () => new Date(),
  enabled: lateScanEnabled(),
  // One try: the next slot scans again, so a failed scan never piles up retries.
  enqueue: (key) => enqueueJob({ type: LATE_SCAN_JOB, payload: { trigger: 'schedule' }, idempotencyKey: key, maxAttempts: 1 }),
});

/** Queues this slot's scan. Returns its key, or null when the schedule is off. */
export async function tickLateScan(deps: LateTickDeps = defaultTickDeps()): Promise<string | null> {
  if (!deps.enabled) return null;
  const key = lateScanSlotKey(deps.now());
  try {
    await deps.enqueue(key);
  } catch (error) {
    // Two workers queuing the same slot at once: the second one's insert meets the first one's row. The slot is queued; not an error.
    if (!(typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002')) throw error;
  }
  return key;
}

/** The job handler. */
export async function runLateScanJob(): Promise<LateScanResult> {
  return runLateScan();
}
