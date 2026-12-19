/**
 * The CBE buy side stored next to the sell rate makes the CostSheet BUY basis real; a rate with no buy side keeps
 * using its one rate for both sides (and says so). No database: the rate table is passed in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buyRateCurrencyError, governedRateDate, parseBuyRateInput, resolveFxRate, storedBuyRate, type FxConversionContext } from '../../domain/currencyConversion';
import { csRate } from '../../domain/costing/costSheetMaterial';
import { fxEffectiveFrom, mapFxRates } from '../../domain/costing/costSheetImportMapping';
import { resolveFxTable } from './costSheetReferenceLoaders';

const ctx = (rates: FxConversionContext['governedRates']): FxConversionContext => ({
  targetCurrency: 'USD',
  costingDate: new Date('2026-12-19T00:00:00Z'),
  governedRates: rates,
});

const USD = { code: 'FX-USD-LE', fromCurrency: 'USD', toCurrency: 'LE', rate: 49.6, buyRate: 49.5, effectiveFrom: new Date('2026-12-18T00:00:00Z'), effectiveTo: null, workflowStatus: 'APPROVED' };
const EUR = { code: 'FX-EUR-LE', fromCurrency: 'EUR', toCurrency: 'LE', rate: 58.2, buyRate: null, effectiveFrom: new Date('2026-12-18T00:00:00Z'), effectiveTo: null, workflowStatus: 'APPROVED' };

test('the rate table gives the buy side when it is stored, and the sell rate stays the rate', () => {
  const r = resolveFxRate('USD', 'LE', ctx([USD]));
  assert.ok(r.ok);
  assert.equal(r.resolution.rate, 49.6);
  assert.equal(r.resolution.buyRate, 49.5);
  const inverse = resolveFxRate('LE', 'USD', ctx([USD]));
  assert.ok(inverse.ok);
  assert.equal(inverse.resolution.buyRate, 1 / 49.5);
  const none = resolveFxRate('EUR', 'LE', ctx([EUR]));
  assert.ok(none.ok);
  assert.equal(none.resolution.buyRate, undefined);
});

test('the CostSheet FX table: BUY basis uses the buy side; a pair without one falls back to its sell rate and is named', () => {
  const missing: string[] = [];
  const fx = resolveFxTable(['USD', 'EUR', 'LE'], ctx([USD, EUR]), missing);
  assert.deepEqual(fx, { USD: { sell: 49.6, buy: 49.5 }, EUR: { sell: 58.2, buy: 58.2 } });
  assert.deepEqual(missing, ['EUR']);
  assert.equal(csRate({ basis: 'BUY', fx }, 'USD'), 49.5);
  assert.equal(csRate({ basis: 'SELL', fx }, 'USD'), 49.6);
  // A rate typed on the quotation has one side only.
  const typed: string[] = [];
  const table = resolveFxTable(['GBP'], { targetCurrency: 'LE', costingDate: new Date('2026-12-19'), inquiryExchangeRate: 66, inquiryExchangeFromCurrency: 'GBP' }, typed);
  assert.deepEqual(table, { GBP: { sell: 66, buy: 66 } });
  assert.deepEqual(typed, ['GBP']);
});

test('the stored buy side is read from a row whatever its type, and checked when typed', () => {
  assert.equal(storedBuyRate({ buyRate: '49.5000' }), 49.5);
  assert.equal(storedBuyRate({ buyRate: null }), null);
  assert.equal(storedBuyRate({}), null);
  assert.equal(storedBuyRate({ buyRate: 0 }), null);
  assert.deepEqual(parseBuyRateInput(undefined), { ok: true, value: undefined });
  assert.deepEqual(parseBuyRateInput(''), { ok: true, value: null });
  assert.deepEqual(parseBuyRateInput('49.5'), { ok: true, value: 49.5 });
  assert.equal(parseBuyRateInput(-1).ok, false);
  assert.equal(parseBuyRateInput('abc').ok, false);
});

test('OneFlow CBE rates carry both sides into the import rows', () => {
  const rows = mapFxRates({ date: '2026-11-23', USD: { buy: 49.4, sell: 49.5 }, EUR: { sell: 58 }, GBP: { buy: 66, sell: 66.2 } });
  assert.deepEqual(
    rows.map((r) => [r.fromCurrency, r.rate, r.buyRate]),
    [
      ['USD', 49.5, 49.4],
      ['EUR', 58, null],
      ['GBP', 66.2, 66],
    ]
  );
});

test('a buy rate is stored only on a rate to LE (EGP is LE); no buy rate is always fine', () => {
  assert.equal(buyRateCurrencyError('LE', 49.5), null);
  assert.equal(buyRateCurrencyError('egp', 49.5), null);
  assert.equal(buyRateCurrencyError('USD', null), null);
  assert.equal(buyRateCurrencyError('USD', undefined), null);
  assert.equal(buyRateCurrencyError('USD', 1.08), 'A buy rate can only be stored on a rate to LE (Egyptian pound).');
  assert.equal(buyRateCurrencyError('', 1.08), 'A buy rate can only be stored on a rate to LE (Egyptian pound).');
});

test('the import stamps the CBE date as effectiveFrom (not the import day); an undated or bad date falls back', () => {
  const importDay = new Date('2026-12-19T00:00:00Z');
  assert.equal(fxEffectiveFrom('2026-12-17', importDay).toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(fxEffectiveFrom(null, importDay), importDay);
  assert.equal(fxEffectiveFrom('17/12/2026', importDay), importDay);
  assert.equal(fxEffectiveFrom('2026-02-30', importDay), importDay);
  assert.equal(mapFxRates({ date: '2026-12-17', USD: { buy: 49.4, sell: 49.5 }, EUR: { sell: 58 }, GBP: { sell: 66 } })[0].rateDate, '2026-12-17');
});

test('mapFxRates never writes the buy side into rate: BUY is refused, SELL keeps rate = sell and buyRate = buy', () => {
  assert.throws(() => mapFxRates({ USD: { buy: 49.4, sell: 49.5 } }, 'BUY'), /sell rate in rate; the buy rate goes to buyRate/);
  const [usd] = mapFxRates({ USD: { buy: 49.4, sell: 49.5 } }, 'SELL');
  assert.deepEqual([usd.rate, usd.buyRate, usd.basis], [49.5, 49.4, 'SELL']);
});

test("a governed rate's date: effectiveFrom, else approvedAt, else createdAt", () => {
  const d = (s: string) => new Date(s);
  assert.equal(governedRateDate({ effectiveFrom: d('2026-12-10'), approvedAt: d('2026-12-01'), createdAt: d('2026-11-01') })?.toISOString().slice(0, 10), '2026-12-10');
  assert.equal(governedRateDate({ effectiveFrom: null, approvedAt: d('2026-12-01'), createdAt: d('2026-11-01') })?.toISOString().slice(0, 10), '2026-12-01');
  assert.equal(governedRateDate({ effectiveFrom: null, approvedAt: null, createdAt: d('2026-11-01') })?.toISOString().slice(0, 10), '2026-11-01');
  assert.equal(governedRateDate({ effectiveFrom: null }), null);
});
