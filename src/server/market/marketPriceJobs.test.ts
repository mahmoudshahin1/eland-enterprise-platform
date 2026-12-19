/**
 * The daily market price job: what the worker's minute tick queues (and under which key, so several workers queue it
 * once), the switch that turns it off, and the job handler's payload check. No database: the status and the queue
 * are passed in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MARKET_PRICE_JOB, dueMarketJobs, marketScheduleSettings, runMarketPriceJob, tickMarketPriceSchedule } from './marketPriceJobs';
import { emptyKindStatus, type MarketPriceStatus } from '../../domain/market/marketPriceStatus';

const cairo = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+02:00`);
const fresh = (): MarketPriceStatus => ({ FX: emptyKindStatus(), LME: emptyKindStatus() });
const ON = { enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 };

test('exchange rates are queued per 30-minute slot from 09:00 until the day is ok, last slot before 16:00', () => {
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '09:01'), fresh(), ON), [{ kind: 'FX', key: `${MARKET_PRICE_JOB}:FX:2026-12-20T09:00` }]);
  // The 09:00 run failed, found the page on older rates, or found another run going (BUSY): okDay unchanged.
  const ran = fresh();
  ran.FX.scheduledDay = '2026-12-20';
  ran.FX.lastOutcome = 'FAILED';
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '09:20'), ran, ON), [{ kind: 'FX', key: `${MARKET_PRICE_JOB}:FX:2026-12-20T09:00` }], 'the same slot: the queue keeps one job');
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '09:31'), ran, ON), [{ kind: 'FX', key: `${MARKET_PRICE_JOB}:FX:2026-12-20T09:30` }], 'the next slot tries again');
  const ok = fresh();
  ok.FX.okDay = '2026-12-20';
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '10:00'), ok, ON), [], 'the day\'s rates were seen');
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '16:00'), ran, { ...ON, lmeHour: 23 }), [], 'no FX try from 16:00');
  assert.deepEqual(dueMarketJobs(cairo('2026-12-18', '10:00'), fresh(), ON), [], 'Friday');
});

test('from 15:00 the LME prices are queued per 15-minute slot until the page is current', () => {
  const now = cairo('2026-12-17', '15:20');
  assert.deepEqual(
    dueMarketJobs(now, { ...fresh(), FX: { ...emptyKindStatus(), okDay: '2026-12-17' } }, ON),
    [{ kind: 'LME', key: `${MARKET_PRICE_JOB}:LME:2026-12-17T15:15` }]
  );
  const ok = fresh();
  ok.FX.okDay = '2026-12-17';
  ok.LME.okDay = '2026-12-17';
  assert.deepEqual(dueMarketJobs(now, ok, ON), []);
});

test('turned off, nothing is queued', async () => {
  assert.deepEqual(dueMarketJobs(cairo('2026-12-20', '16:00'), fresh(), { ...ON, enabled: false }), []);
  const queued: unknown[] = [];
  const kinds = await tickMarketPriceSchedule({
    now: () => cairo('2026-12-20', '16:00'),
    readStatus: async () => {
      throw new Error('not read when off');
    },
    enqueue: async (j) => queued.push(j),
    settings: { ...ON, enabled: false },
  });
  assert.deepEqual(kinds, []);
  assert.equal(queued.length, 0);
  assert.equal(marketScheduleSettings({ MARKET_PRICE_AUTO_FETCH: 'off' } as NodeJS.ProcessEnv).enabled, false);
  assert.deepEqual(marketScheduleSettings({} as NodeJS.ProcessEnv), { enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 });
  assert.deepEqual(
    marketScheduleSettings({ MARKET_FX_HOUR: '8', MARKET_FX_UNTIL_HOUR: '12', MARKET_LME_HOUR: '16' } as NodeJS.ProcessEnv),
    { enabled: true, fxHour: 8, fxUntilHour: 12, lmeHour: 16 }
  );
  assert.equal(marketScheduleSettings({ MARKET_FX_HOUR: '10', MARKET_FX_UNTIL_HOUR: '9' } as NodeJS.ProcessEnv).fxUntilHour, 11, 'the cut-off is always after the start');
});

test('the tick queues what is due with its key', async () => {
  const queued: Array<{ kind: string; key: string }> = [];
  const kinds = await tickMarketPriceSchedule({
    now: () => cairo('2026-12-20', '15:00'),
    readStatus: async () => fresh(),
    enqueue: async (j) => queued.push(j),
    settings: ON,
  });
  assert.deepEqual(kinds, ['FX', 'LME']);
  assert.deepEqual(queued, [
    { kind: 'FX', key: `${MARKET_PRICE_JOB}:FX:2026-12-20T15:00` },
    { kind: 'LME', key: `${MARKET_PRICE_JOB}:LME:2026-12-20T15:00` },
  ]);
});

test('the job handler refuses a payload without a kind', async () => {
  await assert.rejects(runMarketPriceJob({}), /requires kind FX or LME/);
  await assert.rejects(runMarketPriceJob(null), /requires kind FX or LME/);
});
