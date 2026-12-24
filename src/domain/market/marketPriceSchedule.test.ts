/**
 * When the market prices are fetched on their own (OneFlow fetchRates / lmeTick): working days Sunday to Thursday in
 * Cairo; exchange rates from 09:00 every 30 minutes until the day's rates show (until 16:00); LME from 15:00 every 15 minutes until the page shows the
 * previous London business day.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cairoClock,
  fxFetchDue,
  fxPageIsCurrent,
  fxRetrySlot,
  hourSetting,
  latestCbeRateDay,
  isCairoWorkingDay,
  lmeFetchDue,
  lmePageIsCurrent,
  lmeRetrySlot,
  marketAutoFetchEnabled,
  previousLondonBusinessDay,
} from './marketPriceSchedule';

// Cairo is UTC+2 in December.
const cairo = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+02:00`);

test('the Cairo clock: day, weekday and time in Cairo, not UTC', () => {
  assert.deepEqual(cairoClock(new Date('2026-12-19T22:30:00Z')), { day: '2026-12-20', weekday: 0, hour: 0, minute: 30 });
  assert.deepEqual(cairoClock(cairo('2026-12-17', '15:07')), { day: '2026-12-17', weekday: 4, hour: 15, minute: 7 });
});

test('working days are Sunday to Thursday in Cairo', () => {
  assert.equal(isCairoWorkingDay(cairo('2026-12-20', '10:00')), true, 'Sunday');
  assert.equal(isCairoWorkingDay(cairo('2026-12-17', '10:00')), true, 'Thursday');
  assert.equal(isCairoWorkingDay(cairo('2026-12-18', '10:00')), false, 'Friday');
  assert.equal(isCairoWorkingDay(cairo('2026-12-19', '10:00')), false, 'Saturday');
  // Friday 23:30 UTC is already Saturday in Cairo.
  assert.equal(isCairoWorkingDay(new Date('2026-12-18T23:30:00Z')), false);
  // Saturday 22:30 UTC is Sunday 00:30 in Cairo.
  assert.equal(isCairoWorkingDay(new Date('2026-12-19T22:30:00Z')), true);
});

test('the previous London business day skips Saturday and Sunday', () => {
  assert.equal(previousLondonBusinessDay('2026-12-17'), '2026-12-16', 'Thursday -> Wednesday');
  assert.equal(previousLondonBusinessDay('2026-12-20'), '2026-12-18', 'Sunday -> Friday');
  assert.equal(previousLondonBusinessDay('2026-12-21'), '2026-12-18', 'Monday -> Friday');
  assert.equal(previousLondonBusinessDay('2027-01-01'), '2026-12-31', 'across the year');
  assert.equal(lmePageIsCurrent('2026-12-18', '2026-12-20'), true, 'Sunday: Friday prices are the newest');
  assert.equal(lmePageIsCurrent('2026-12-17', '2026-12-20'), false);
  assert.equal(lmePageIsCurrent('2026-12-16', '2026-12-17'), true);
});

test('exchange rates: from 09:00 on working days, every 30 minutes until the day\'s rates show, last try before 16:00', () => {
  assert.equal(fxFetchDue(cairo('2026-12-20', '08:59'), {}), false, 'before 9:00');
  assert.equal(fxFetchDue(cairo('2026-12-20', '09:00'), {}), true);
  assert.equal(fxFetchDue(cairo('2026-12-20', '09:30'), { scheduledDay: '2026-12-20' }), true, 'the schedule ran but the day is not ok: tried again');
  assert.equal(fxFetchDue(cairo('2026-12-20', '09:30'), { okDay: '2026-12-20' }), false, 'the day\'s rates were seen: done for the day');
  assert.equal(fxFetchDue(cairo('2026-12-20', '15:59'), { okDay: '2026-12-17' }), true, 'until the cut-off');
  assert.equal(fxFetchDue(cairo('2026-12-20', '16:00'), { okDay: '2026-12-17' }), false, 'no try from 16:00');
  assert.equal(fxFetchDue(cairo('2026-12-20', '17:00'), {}, 9, 18), true, 'another cut-off from the setting');
  assert.equal(fxFetchDue(cairo('2026-12-18', '10:00'), {}), false, 'Friday');
  assert.equal(fxFetchDue(cairo('2026-12-19', '10:00'), {}), false, 'Saturday');
  assert.equal(fxFetchDue(cairo('2026-12-20', '07:00'), {}, 7), true, 'another hour from the setting');
  assert.equal(fxRetrySlot(cairo('2026-12-20', '09:29')), '2026-12-20T09:00');
  assert.equal(fxRetrySlot(cairo('2026-12-20', '09:30')), '2026-12-20T09:30');
  assert.equal(fxRetrySlot(cairo('2026-12-20', '15:59')), '2026-12-20T15:30');
});

test('the CBE publishes on working days: on a weekend the last working day\'s rates are the newest', () => {
  assert.equal(latestCbeRateDay('2026-12-20'), '2026-12-20', 'Sunday is a working day');
  assert.equal(latestCbeRateDay('2026-12-17'), '2026-12-17', 'Thursday');
  assert.equal(latestCbeRateDay('2026-12-18'), '2026-12-17', 'Friday -> Thursday');
  assert.equal(latestCbeRateDay('2026-12-19'), '2026-12-17', 'Saturday -> Thursday');
  assert.equal(fxPageIsCurrent('2026-12-20', '2026-12-20'), true);
  assert.equal(fxPageIsCurrent('2026-12-17', '2026-12-20'), false, 'Sunday morning, still Thursday\'s rates');
  assert.equal(fxPageIsCurrent('2026-12-17', '2026-12-19'), true, 'Saturday: Thursday\'s rates are the newest');
});

test('LME: from 15:00 Cairo, every 15 minutes until the page shows the previous London business day', () => {
  assert.equal(lmeFetchDue(cairo('2026-12-17', '14:59'), {}), false, 'before 15:00');
  assert.equal(lmeFetchDue(cairo('2026-12-17', '15:00'), {}), true);
  assert.equal(lmeFetchDue(cairo('2026-12-17', '15:10'), { lastAttemptAt: cairo('2026-12-17', '15:00').toISOString() }), false, 'tried 10 minutes ago');
  assert.equal(lmeFetchDue(cairo('2026-12-17', '15:15'), { lastAttemptAt: cairo('2026-12-17', '15:00').toISOString() }), true, 'retry after 15 minutes');
  assert.equal(lmeFetchDue(cairo('2026-12-17', '18:00'), { okDay: '2026-12-17' }), false, 'today already shows the newest prices');
  assert.equal(lmeFetchDue(cairo('2026-12-20', '15:00'), { okDay: '2026-12-17' }), true, 'a new day');
  assert.equal(lmeFetchDue(cairo('2026-12-18', '15:30'), {}), false, 'Friday');
  assert.equal(lmeRetrySlot(cairo('2026-12-17', '15:29')), '2026-12-17T15:15');
  assert.equal(lmeRetrySlot(cairo('2026-12-17', '15:30')), '2026-12-17T15:30');
});

test('the schedule switch and hours from the environment', () => {
  assert.equal(marketAutoFetchEnabled(undefined), true, 'on by default');
  for (const off of ['off', 'OFF', '0', 'false', 'no', ' off ']) assert.equal(marketAutoFetchEnabled(off), false, off);
  assert.equal(marketAutoFetchEnabled('on'), true);
  assert.equal(hourSetting(undefined, 15), 15);
  assert.equal(hourSetting('16', 15), 16);
  assert.equal(hourSetting('25', 15), 15);
  assert.equal(hourSetting('x', 9), 9);
});
