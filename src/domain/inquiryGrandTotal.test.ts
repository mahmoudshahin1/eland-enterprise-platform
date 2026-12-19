import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  inquiryCommercialFiguresPending,
  resolveInquiryCommercialTotals,
  resolveSubmittedProductsTotal,
  unitSeaFreightUsd,
} from './inquiryGrandTotal';

describe('resolveInquiryCommercialTotals', () => {
  it('adds Doncaster 40HQ sea freight to the products subtotal', () => {
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 353439.95,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 1,
    });
    assert.equal(totals.productsTotal, 353439.95);
    assert.equal(totals.freightTotal, 3300);
    assert.equal(totals.grandTotal, 356739.95);
  });

  it('uses the 20STD Doncaster rate and multiplies by container count', () => {
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 1000,
      containerType: '20STD',
      destination: 'Doncaster / UK',
      containerCount: 2,
    });
    assert.equal(totals.freightTotal, 6200);
    assert.equal(totals.grandTotal, 7200);
  });

  it('uses Rotterdam rates and the container-spec fallback for other destinations', () => {
    assert.equal(unitSeaFreightUsd('20STD', 'Rotterdam'), 1800);
    assert.equal(unitSeaFreightUsd('40STD', 'Rotterdam'), 2000);
    assert.equal(unitSeaFreightUsd('40HQ', 'Jeddah', 4200), 4200);
    assert.equal(unitSeaFreightUsd('20STD', null), 3100);
    assert.equal(unitSeaFreightUsd('40OT', null), 3300);
  });

  it('uses the stored products subtotal, otherwise the sum of submitted line prices', () => {
    assert.equal(
      resolveSubmittedProductsTotal({
        commercialProductsTotal: 7732.18,
        lines: [{ commercialLineTotal: 100 }],
      }),
      7732.18
    );
    assert.equal(
      resolveSubmittedProductsTotal({
        commercialProductsTotal: null,
        lines: [{ commercialLineTotal: 5000 }, { sellingPrice: '2732.18' }],
      }),
      7732.18
    );
    assert.equal(resolveSubmittedProductsTotal({ commercialProductsTotal: null, lines: [] }), null);
  });

  it('hides totals after a new unpriced cable while old line prices remain', () => {
    assert.equal(
      inquiryCommercialFiguresPending({
        commercialValueState: 'UNPRICED',
        commercialProductsTotal: null,
        lines: [
          { commercialPricingState: 'PRICED', commercialLineTotal: 241984.84 },
          { commercialPricingState: 'UNPRICED', commercialLineTotal: null },
        ],
      }),
      true
    );
    assert.equal(
      inquiryCommercialFiguresPending({
        commercialValueState: 'RECALCULATION_REQUIRED',
        lines: [{ commercialPricingState: 'RECALCULATION_REQUIRED' }],
      }),
      true
    );
    assert.equal(
      inquiryCommercialFiguresPending({
        commercialValueState: 'PRICED',
        commercialProductsTotal: 100,
        lines: [{ commercialPricingState: 'PRICED', commercialLineTotal: 100 }],
      }),
      false
    );
    assert.equal(
      inquiryCommercialFiguresPending({
        commercialValueState: 'UNPRICED',
        commercialProductsTotal: null,
        lines: [{ commercialPricingState: 'UNPRICED' }],
      }),
      false
    );
  });

  it('returns null totals when the products subtotal is missing', () => {
    const totals = resolveInquiryCommercialTotals({ productsTotal: null, containerType: '40HQ' });
    assert.equal(totals.productsTotal, null);
    assert.equal(totals.freightTotal, null);
    assert.equal(totals.grandTotal, null);
  });
});

describe('resolveInquiryCommercialTotals with freight inside the cable prices (no double freight)', () => {
  it('every group costed with the container study: no estimate, the offer shipment total is the freight', () => {
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 2,
      freightCoverage: { allGroupsCosted: true, costedContainers: 2, offerShipmentTotal: 0 },
    });
    assert.deepEqual(totals, { productsTotal: 10_000, freightTotal: 0, grandTotal: 10_000 });
  });

  it('some groups costed: the estimate covers only the other containers', () => {
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 3,
      freightCoverage: { allGroupsCosted: false, costedContainers: 2, offerShipmentTotal: 3300 },
    });
    assert.equal(totals.freightTotal, 3300, 'one container estimated, the two costed ones are in the prices');
    assert.equal(totals.grandTotal, 13_300);
    const none = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 1,
      freightCoverage: { allGroupsCosted: false, costedContainers: 2, offerShipmentTotal: 0 },
    });
    assert.equal(none.freightTotal, 0, 'never a negative estimate');
  });

  it('no group costed: the estimate exactly as before', () => {
    const before = resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '20STD', destination: 'Doncaster', containerCount: 2 });
    const now = resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '20STD', destination: 'Doncaster', containerCount: 2, freightCoverage: null });
    assert.deepEqual(now, before);
    assert.equal(now.freightTotal, 6200);
  });
});
