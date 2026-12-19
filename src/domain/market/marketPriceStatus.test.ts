/** The market fetch status: read defensively, and said plainly on the screens. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cairoDateTime, emptyKindStatus, failureLine, lastUpdatedLine, plainFetchError, readMarketPriceStatus, scheduleLine } from './marketPriceStatus';

test('a missing or broken stored status reads as never fetched', () => {
  assert.deepEqual(readMarketPriceStatus(null), { FX: emptyKindStatus(), LME: emptyKindStatus() });
  assert.deepEqual(readMarketPriceStatus({ FX: 'x', LME: [] }), { FX: emptyKindStatus(), LME: emptyKindStatus() });
  const s = readMarketPriceStatus({ LME: { lastOutcome: 'WHAT', lastGood: { date: '2026-12-17', fetchedAt: '2026-12-17T13:00:00Z', values: { CU: '11240.5', AL: -1 } } } });
  assert.equal(s.LME.lastOutcome, null);
  assert.deepEqual(s.LME.lastGood, { date: '2026-12-17', fetchedAt: '2026-12-17T13:00:00Z', values: { CU: 11240.5 } });
});

test('the last-updated line names the date of the prices, the source and when they were fetched (Cairo time)', () => {
  assert.equal(lastUpdatedLine('FX', emptyKindStatus()), 'Not fetched from Central Bank of Egypt yet.');
  const fx = { ...emptyKindStatus(), lastGood: { date: '2026-12-20', values: { USD: 49.6 }, fetchedAt: '2026-12-20T07:05:00Z' } };
  assert.equal(lastUpdatedLine('FX', fx), 'Rates of 2026-12-20 from Central Bank of Egypt, last fetched 20 Dec 2026 09:05 (Cairo time).');
  const lme = { ...emptyKindStatus(), lastGood: { date: '2026-12-17', values: { CU: 1 }, fetchedAt: '2026-12-17T13:15:00Z' } };
  assert.equal(lastUpdatedLine('LME', lme), 'Prices of 2026-12-17 from Westmetall (LME official cash prices), last fetched 17 Dec 2026 15:15 (Cairo time).');
  assert.equal(cairoDateTime('2026-12-19T22:30:00Z'), '20 Dec 2026 00:30');
});

test('a failed fetch is said plainly, with the last good prices kept', () => {
  const failed = {
    ...emptyKindStatus(),
    lastOutcome: 'FAILED' as const,
    lastAttemptAt: '2026-12-20T07:00:00Z',
    error: 'The Central Bank of Egypt page refused the request (HTTP 403).',
    lastGood: { date: '2026-12-17', values: { USD: 49.6 }, fetchedAt: '2026-12-17T07:00:00Z' },
  };
  assert.equal(
    failureLine(failed),
    'The last fetch (20 Dec 2026 09:00) failed: The Central Bank of Egypt page refused the request (HTTP 403). The prices of 2026-12-17 stay in use.'
  );
  assert.match(failureLine({ ...failed, lastGood: null })!, /No price was stored from the market yet\.$/);
  assert.equal(failureLine({ ...failed, lastOutcome: 'UNCHANGED' }), null, 'no failure line after a run that worked');
});

test('fetch errors in plain words', () => {
  assert.equal(plainFetchError('FX', 'HTTP 403'), 'The Central Bank of Egypt page refused the request (HTTP 403).');
  assert.equal(plainFetchError('LME', 'HTTP 503'), 'The Westmetall page answered with an error (HTTP 503).');
  assert.match(plainFetchError('LME', 'The section "Official LME-Prices" was not found (page layout changed or request blocked).'), /^The Westmetall page did not show the prices/);
  assert.equal(plainFetchError('FX', 'The operation was aborted due to timeout'), 'The Central Bank of Egypt page did not answer in time.');
  assert.equal(plainFetchError('FX', 'fetch failed (cause: getaddrinfo ENOTFOUND)'), 'The Central Bank of Egypt page could not be read: fetch failed (cause: getaddrinfo ENOTFOUND)');
});

test('the schedule line, or that the daily fetch is off', () => {
  const on = { enabled: true, fxHour: 9, lmeHour: 15 };
  assert.match(scheduleLine('FX', on), /Sunday to Thursday at 9:00 \(Cairo time\)\. New rates are saved as drafts and submitted for approval\./);
  assert.match(scheduleLine('LME', on), /from 15:00 \(Cairo time\), every 15 minutes/);
  assert.equal(scheduleLine('LME', { ...on, enabled: false }), 'The daily fetch is off. Use Refresh from market to fetch now.');
});
