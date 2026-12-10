import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assertInquiryMetalOverridePatchAllowed,
  assertMetalRateWithinLmeBand,
  inquiryHasCustomerMetalOverride,
  metalHeaderRatesChanged,
  INQUIRY_METAL_OVERRIDE_BAND,
} from './inquiryMetalOverridePolicy';

describe('inquiryMetalOverridePolicy', () => {
  const existing = {
    copperPriceRate: 12311.5,
    copperPriceSource: 'SYSTEM_DEFAULT',
    copperMarketQuoteDate: '2026-11-27',
    copperMarketPriceId: 'cu-27',
    aluminiumPriceRate: 2983,
    aluminiumPriceSource: 'SYSTEM_DEFAULT',
    originalSystemDefault: {
      copper: { id: 'def-cu', priceRate: 12311.5, priceUom: 'USD/MT', effectiveFrom: '2026-11-27', quoteDate: '2026-11-27' },
      aluminium: { id: 'def-al', priceRate: 2983, priceUom: 'USD/MT', effectiveFrom: '2026-11-27', quoteDate: '2026-11-27' },
    },
  };

  it('detects metal header rate changes', () => {
    assert.equal(metalHeaderRatesChanged(existing, { copperPriceRate: 12311.5 }), false);
    assert.equal(metalHeaderRatesChanged(existing, { copperPriceRate: 13000 }), true);
  });

  it('rejects Standard override attempts', () => {
    assert.throws(
      () =>
        assertInquiryMetalOverridePatchAllowed({
          processCode: 'STANDARD_WORKFLOW',
          existingMeta: existing,
          incomingMeta: { copperPriceRate: 13000 },
          quotationIssued: false,
        }),
      (err: Error & { code?: string }) => err.code === 'METAL_OVERRIDE_VIP_ONLY'
    );
  });

  it('allows VIP override within the LME band and rejects absurd values', () => {
    assert.doesNotThrow(() =>
      assertInquiryMetalOverridePatchAllowed({
        processCode: 'VIP_FAST_TRACK',
        existingMeta: existing,
        incomingMeta: { copperPriceRate: 13000, copperPriceSource: 'INQUIRY_OVERRIDE' },
        quotationIssued: false,
      })
    );
    const tooHigh = existing.copperPriceRate * INQUIRY_METAL_OVERRIDE_BAND.maxRatio + 1;
    assert.throws(
      () =>
        assertInquiryMetalOverridePatchAllowed({
          processCode: 'VIP_FAST_TRACK',
          existingMeta: existing,
          incomingMeta: { copperPriceRate: tooHigh },
          quotationIssued: false,
        }),
      (err: Error & { code?: string }) => err.code === 'METAL_OVERRIDE_OUT_OF_BAND'
    );
  });

  it('locks metal changes once the quotation is issued', () => {
    assert.throws(
      () =>
        assertInquiryMetalOverridePatchAllowed({
          processCode: 'VIP_FAST_TRACK',
          existingMeta: existing,
          incomingMeta: { copperPriceRate: 13000 },
          quotationIssued: true,
        }),
      (err: Error & { code?: string }) => err.code === 'METAL_OVERRIDE_LOCKED'
    );
  });

  it('allows clearing override back to the LME snapshot', () => {
    const overridden = {
      ...existing,
      copperPriceRate: 13000,
      copperPriceSource: 'INQUIRY_OVERRIDE',
    };
    assert.doesNotThrow(() =>
      assertInquiryMetalOverridePatchAllowed({
        processCode: 'VIP_FAST_TRACK',
        existingMeta: overridden,
        incomingMeta: { copperPriceRate: 12311.5, copperPriceSource: 'SYSTEM_DEFAULT' },
        quotationIssued: false,
      })
    );
  });

  it('flags customer metal override for staff markers', () => {
    assert.equal(inquiryHasCustomerMetalOverride(existing), false);
    assert.equal(
      inquiryHasCustomerMetalOverride({ ...existing, copperPriceSource: 'INQUIRY_OVERRIDE' }),
      true
    );
  });

  it('band helper rejects non-positive rates', () => {
    assert.throws(
      () => assertMetalRateWithinLmeBand(0, 12000, 'Copper'),
      (err: Error & { code?: string }) => err.code === 'METAL_OVERRIDE_INVALID'
    );
  });
});
