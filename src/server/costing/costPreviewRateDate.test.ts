/**
 * The cost preview dates each exchange rate by the Cairo day it applies from (the day the FX age warning counts
 * from), not the UTC day. No database: the rate table is passed in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { previewExchangeRates } from '../costingPreviewService';
import type { FxConversionContext } from '../../domain/currencyConversion';
import type { ComputedInquiryLineCosting } from '../costingOrchestrationService';

const costed = (ratesUsed: Record<string, number>, governedRates: FxConversionContext['governedRates']) =>
  ({
    preview: { costSheet: { result: { ratesUsed } } },
    costSheetContext: { fxContext: { targetCurrency: 'USD', costingDate: new Date('2026-12-19T10:00:00Z'), governedRates } },
  }) as unknown as ComputedInquiryLineCosting;

const rate = (over: Record<string, unknown>) => ({
  code: 'FX-USD-LE',
  fromCurrency: 'USD',
  toCurrency: 'LE',
  rate: 49.6,
  effectiveFrom: null,
  effectiveTo: null,
  workflowStatus: 'APPROVED',
  ...over,
});

test('a rate approved late in the evening (UTC) is dated by its Cairo day', () => {
  // 22:30 UTC on 18 December is 00:30 on 19 December in Cairo (UTC+2).
  const rows = previewExchangeRates([costed({ USD: 49.6 }, [rate({ approvedAt: new Date('2026-12-18T22:30:00Z') }) as never])]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].currency, 'USD');
  assert.equal(rows[0].date, '2026-12-19');
});

test('a rate with an effective date keeps that day', () => {
  const rows = previewExchangeRates([costed({ USD: 49.6 }, [rate({ effectiveFrom: new Date('2026-12-17T00:00:00Z'), approvedAt: new Date('2026-12-18T22:30:00Z') }) as never])]);
  assert.equal(rows[0].date, '2026-12-17');
});

test('a rate typed on the quotation (not from the table) has no date', () => {
  const rows = previewExchangeRates([costed({ EUR: 58 }, [])]);
  assert.equal(rows[0].date, null);
});
