/**
 * Parser tests for the CBE exchange-rate page and the Westmetall LME page, on small synthetic pages written here
 * (the same shape as the live pages: a dated heading, then a table with one row per currency or metal).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { cairoStamp, fetchErrorText, parseCbe, parseLme } from './oneflowMarketFetch';

const CBE_PAGE = [
  '<html><body><main>',
  '<h3>Exchange rates on 07/12/2026</h3>',
  '<table><thead><tr><th>Currency</th><th>Buy</th><th>Sell</th></tr></thead><tbody>',
  '<tr><td>US&nbsp;Dollar</td><td>49.1234</td><td>49.2234</td></tr>',
  '<tr><td>Euro</td><td>57.5000</td><td>57.6500</td></tr>',
  '<tr><td>Pound Sterling</td><td>65.0100</td><td>65.2100</td></tr>',
  '<tr><td>Swiss Franc</td><td>55.1000</td><td>55.3000</td></tr>',
  '</tbody></table></main></body></html>',
].join('');

const LME_PAGE = [
  '<html><body><div class="lme">',
  '<h2>Official LME-Prices in US Dollar per tonne</h2>',
  '<p>4. December 2026</p>',
  '<table><tr><th>Metal</th><th>Cash</th><th>3 months</th></tr>',
  '<tr><td>Copper</td><td>11,240.50</td><td>11,200.00</td></tr>',
  '<tr><td>Zinc</td><td>2,950.00</td><td>2,960.00</td></tr>',
  '<tr><td>Aluminium</td><td>2,688.00</td><td>2,701.00</td></tr>',
  '</table></div></body></html>',
].join('');

test('parseCbe reads buy and sell for USD, EUR and GBP and the page date', () => {
  const now = new Date('2026-12-07T10:15:00Z');
  const doc = parseCbe(CBE_PAGE, now);
  assert.equal(doc.fx.date, '2026-12-07');
  assert.deepEqual(doc.fx.USD, { buy: 49.1234, sell: 49.2234 });
  assert.deepEqual(doc.fx.EUR, { buy: 57.5, sell: 57.65 });
  assert.deepEqual(doc.fx.GBP, { buy: 65.01, sell: 65.21 });
  // Cairo is UTC+2 in December.
  assert.equal(doc.fetched, '2026-12-07 12:15');
});

test('parseCbe names a page whose layout changed', () => {
  assert.throws(() => parseCbe('<html><body>Maintenance</body></html>'), /Rates not found in the page \(found: none\)/);
  const noPound = CBE_PAGE.replace('Pound Sterling', 'Something else');
  assert.throws(() => parseCbe(noPound), /found: USD,EUR/);
});

test('parseCbe without a date on the page falls back to the day it ran', () => {
  const doc = parseCbe(CBE_PAGE.replace('07/12/2026', 'today'), new Date('2026-12-08T09:00:00Z'));
  assert.equal(doc.fx.date, '2026-12-08');
  // 23:00 UTC on the 8th is already the 9th in Cairo: the fallback is the Cairo day, not the UTC day.
  assert.equal(parseCbe(CBE_PAGE.replace('07/12/2026', 'today'), new Date('2026-12-08T23:00:00Z')).fx.date, '2026-12-09');
});

test('parseLme reads the cash price of aluminium and copper and the date', () => {
  const lme = parseLme(LME_PAGE);
  assert.deepEqual(lme, { date: '2026-12-04', AL: 2688, CU: 11240.5 });
});

test('parseLme reads a German month name', () => {
  const lme = parseLme(LME_PAGE.replace('4. December 2026', '4. Dezember 2026'));
  assert.equal(lme.date, '2026-12-04');
});

test('parseLme refuses a page without the section, a date or a price', () => {
  assert.throws(() => parseLme('<html><body>blocked</body></html>'), /Official LME-Prices" was not found/);
  assert.throws(() => parseLme(LME_PAGE.replace('4. December 2026', 'no date')), /price date was not found/);
  assert.throws(() => parseLme(LME_PAGE.replace('<td>Aluminium</td><td>2,688.00</td>', '<td>Aluminium</td><td>n/a</td>')), /Aluminium cash price was not found/);
});

test('cairoStamp gives Cairo local time (summer and winter)', () => {
  assert.equal(cairoStamp(new Date('2026-12-19T22:30:00Z')), '2026-12-20 00:30');
  assert.equal(cairoStamp(new Date('2026-07-01T10:05:00Z')), '2026-07-01 13:05');
});

test('fetchErrorText keeps the cause of a failed fetch', () => {
  const err = new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND www.cbe.org.eg') });
  assert.equal(fetchErrorText(err), 'fetch failed (cause: getaddrinfo ENOTFOUND www.cbe.org.eg)');
  assert.equal(fetchErrorText(new Error('HTTP 403')), 'HTTP 403');
  assert.equal(fetchErrorText('plain'), 'plain');
});
