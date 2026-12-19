/**
 * The daily market price fetch on the job runner. The worker looks every minute (tickMarketPriceSchedule) and queues a
 * MARKET_PRICE_FETCH job when one is due (marketPriceSchedule.ts): exchange rates on working days from 09:00 every
 * 30 minutes until the CBE page shows the day's rates (last try before 16:00), LME prices from 15:00 every 15 minutes
 * until the page shows the previous London business day. The job key is per 30-minute slot (FX) or 15-minute slot
 * (LME), so several workers queue it once, and a run that failed or found another run going (BUSY) is tried again in
 * the next slot. Env:
 *   MARKET_PRICE_AUTO_FETCH=off   turns the schedule off ("Refresh from market" still works)
 *   MARKET_FX_HOUR (default 9), MARKET_FX_UNTIL_HOUR (default 16), MARKET_LME_HOUR (default 15)   Cairo hours
 */
import { enqueueJob } from '../jobs/jobQueue';
import {
  FX_HOUR_DEFAULT,
  FX_UNTIL_HOUR_DEFAULT,
  LME_HOUR_DEFAULT,
  fxFetchDue,
  fxRetrySlot,
  hourSetting,
  lmeFetchDue,
  lmeRetrySlot,
  marketAutoFetchEnabled,
} from '../../domain/market/marketPriceSchedule';
import type { MarketPriceKind, MarketPriceStatus } from '../../domain/market/marketPriceStatus';
import { refreshMarketPrices, type MarketPriceDeps, type MarketRefreshResult } from './marketPriceService';
import { prismaMarketPriceStore } from './marketPriceStore';

export const MARKET_PRICE_JOB = 'MARKET_PRICE_FETCH';

export interface MarketScheduleSettings {
  enabled: boolean;
  fxHour: number;
  /** No scheduled exchange-rate try from this hour on (always after fxHour). */
  fxUntilHour: number;
  lmeHour: number;
}

export function marketScheduleSettings(env: NodeJS.ProcessEnv = process.env): MarketScheduleSettings {
  const fxHour = hourSetting(env.MARKET_FX_HOUR, FX_HOUR_DEFAULT);
  return {
    enabled: marketAutoFetchEnabled(env.MARKET_PRICE_AUTO_FETCH),
    fxHour,
    fxUntilHour: Math.max(hourSetting(env.MARKET_FX_UNTIL_HOUR, FX_UNTIL_HOUR_DEFAULT), fxHour + 1),
    lmeHour: hourSetting(env.MARKET_LME_HOUR, LME_HOUR_DEFAULT),
  };
}

/** The jobs due now, with their keys (pure: the caller queues them). */
export function dueMarketJobs(now: Date, status: MarketPriceStatus, settings: MarketScheduleSettings): Array<{ kind: MarketPriceKind; key: string }> {
  if (!settings.enabled) return [];
  const out: Array<{ kind: MarketPriceKind; key: string }> = [];
  if (fxFetchDue(now, status.FX, settings.fxHour, settings.fxUntilHour)) out.push({ kind: 'FX', key: `${MARKET_PRICE_JOB}:FX:${fxRetrySlot(now)}` });
  if (lmeFetchDue(now, status.LME, settings.lmeHour)) out.push({ kind: 'LME', key: `${MARKET_PRICE_JOB}:LME:${lmeRetrySlot(now)}` });
  return out;
}

export interface MarketTickDeps {
  now: () => Date;
  readStatus: () => Promise<MarketPriceStatus>;
  enqueue: (job: { kind: MarketPriceKind; key: string }) => Promise<unknown>;
  settings: MarketScheduleSettings;
}

const defaultTickDeps = (): MarketTickDeps => ({
  now: () => new Date(),
  readStatus: () => prismaMarketPriceStore.readStatus(),
  enqueue: ({ kind, key }) =>
    enqueueJob({ type: MARKET_PRICE_JOB, payload: { kind, trigger: 'schedule' }, idempotencyKey: key, maxAttempts: 1 }),
  settings: marketScheduleSettings(),
});

/** Queues the due market price jobs. Returns the kinds queued. */
export async function tickMarketPriceSchedule(deps: MarketTickDeps = defaultTickDeps()): Promise<MarketPriceKind[]> {
  if (!deps.settings.enabled) return [];
  const due = dueMarketJobs(deps.now(), await deps.readStatus(), deps.settings);
  for (const job of due) await deps.enqueue(job);
  return due.map((j) => j.kind);
}

/** The job handler: one scheduled fetch of one kind. */
export async function runMarketPriceJob(payload: unknown, deps?: MarketPriceDeps): Promise<MarketRefreshResult> {
  const kind = payload && typeof payload === 'object' ? (payload as { kind?: unknown }).kind : undefined;
  if (kind !== 'FX' && kind !== 'LME') throw new Error('MARKET_PRICE_FETCH payload requires kind FX or LME.');
  return refreshMarketPrices(kind, { by: 'schedule' }, deps ?? { now: () => new Date(), store: prismaMarketPriceStore });
}
