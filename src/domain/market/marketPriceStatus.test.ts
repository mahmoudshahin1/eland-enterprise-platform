/** The market fetch status: read defensively, and said plainly on the screens. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cairoDateTime, emptyKindStatus, failureLine, keptAfterFailure, lastUpdatedLine, plainFetchError, readMarketPriceStatus, scheduleLine } from './marketPriceStatus';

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
  assert.equal(lastUpdatedLine('FX', fx), 'Last fetched: rates of 2026-12-20 from Central Bank of Egypt, on 20 Dec 2026 09:05 (Cairo time) (drafts until approved).');
  const lme = { ...emptyKindStatus(), lastGood: { date: '2026-12-17', values: { CU: 1 }, fetchedAt: '2026-12-17T13:15:00Z' } };
  assert.equal(
    lastUpdatedLine('LME', lme),
    'Last fetched: prices of 2026-12-17 from Westmetall (LME official cash prices), on 17 Dec 2026 15:15 (Cairo time) (drafts until approved).'
  );
  assert.doesNotMatch(lastUpdatedLine('FX', fx), /in use/);
  assert.equal(cairoDateTime('2026-12-19T22:30:00Z'), '20 Dec 2026 00:30');
});

test('a failed fetch is said plainly: nothing was changed, and the last fetched prices are drafts until approved', () => {
  const failed = {
    ...emptyKindStatus(),
    lastOutcome: 'FAILED' as const,
    lastAttemptAt: '2026-12-20T07:00:00Z',
    error: 'The Central Bank of Egypt page refused the request (HTTP 403).',
    lastGood: { date: '2026-12-17', values: { USD: 49.6 }, fetchedAt: '2026-12-17T07:00:00Z' },
  };
  assert.equal(
    failureLine('FX', failed),
    'The last fetch (20 Dec 2026 09:00) failed: The Central Bank of Egypt page refused the request (HTTP 403). Nothing was changed. The last rates fetched from Central Bank of Egypt are of 2026-12-17 (drafts until approved).'
  );
  assert.doesNotMatch(failureLine('FX', failed)!, /in use/, 'never says fetched prices are in use');
  assert.match(failureLine('FX', { ...failed, lastGood: null })!, /Nothing was changed\. No rates were fetched from Central Bank of Egypt yet\.$/);
  assert.match(failureLine('LME', { ...failed, error: 'x.' })!, /The last prices fetched from Westmetall \(LME official cash prices\) are of 2026-12-17 \(drafts until approved\)\.$/);
  assert.equal(keptAfterFailure('LME', { lastGood: null }), 'Nothing was changed. No prices were fetched from Westmetall (LME official cash prices) yet.');
  assert.equal(failureLine('FX', { ...failed, lastOutcome: 'UNCHANGED' }), null, 'no failure line after a run that worked');
});

test('fetch errors in plain words', () => {
  assert.equal(plainFetchError('FX', 'HTTP 403'), 'The Central Bank of Egypt page refused the request (HTTP 403).');
  assert.equal(plainFetchError('LME', 'HTTP 503'), 'The Westmetall page answered with an error (HTTP 503).');
  assert.match(plainFetchError('LME', 'The section "Official LME-Prices" was not found (page layout changed or request blocked).'), /^The Westmetall page did not show the prices/);
  assert.equal(plainFetchError('FX', 'The operation was aborted due to timeout'), 'The Central Bank of Egypt page did not answer in time.');
  assert.equal(plainFetchError('FX', 'fetch failed (cause: getaddrinfo ENOTFOUND)'), 'The Central Bank of Egypt page could not be read: fetch failed (cause: getaddrinfo ENOTFOUND)');
});

test('the schedule line, or that the daily fetch is off', () => {
  const on = { enabled: true, fxHour: 9, fxUntilHour: 16, lmeHour: 15 };
  assert.equal(
    scheduleLine('FX', on),
    "Fetched on its own Sunday to Thursday from 9:00 (Cairo time), every 30 minutes until the day's rates show, last try before 16:00. New rates are saved as drafts and submitted for approval."
  );
  assert.match(scheduleLine('FX', { enabled: true, fxHour: 9, lmeHour: 15 }), /last try before 16:00/, 'the default cut-off');
  assert.match(scheduleLine('LME', on), /from 15:00 \(Cairo time\), every 15 minutes/);
  assert.equal(scheduleLine('LME', { ...on, enabled: false }), 'The daily fetch is off. Use Refresh from market to fetch now.');
});

test('prices a run found already stored (no draft made) are said to be already stored, not drafts', () => {
  const stored = { ...emptyKindStatus(), lastOutcome: 'UNCHANGED' as const, lastGood: { date: '2026-12-20', values: { USD: 49.6 }, fetchedAt: '2026-12-20T07:05:00Z', alreadyStored: true } };
  assert.equal(lastUpdatedLine('FX', stored), 'Last fetched: rates of 2026-12-20 from Central Bank of Egypt, on 20 Dec 2026 09:05 (Cairo time) (already stored).');
  assert.doesNotMatch(lastUpdatedLine('FX', stored), /draft/);
  assert.equal(
    keptAfterFailure('FX', stored),
    'Nothing was changed. The last rates fetched from Central Bank of Egypt are of 2026-12-20 (already stored).'
  );
  // The flag is kept when the status is read back; a broken one reads as a draft.
  assert.equal(readMarketPriceStatus({ FX: { lastGood: stored.lastGood } }).FX.lastGood?.alreadyStored, true);
  assert.equal(readMarketPriceStatus({ FX: { lastGood: { ...stored.lastGood, alreadyStored: 'yes' } } }).FX.lastGood?.alreadyStored, undefined);
});
