import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { OfferFreightCoverage } from './offerFreightCoverage';
import {
  inquiryCommercialFiguresPending,
  inquiryFreightLabel,
  resolveInquiryCommercialTotals,
  resolveInquiryFreight,
  resolveSubmittedProductsTotal,
  unitSeaFreightUsd,
  withoutEstimatedFreight,
} from './inquiryGrandTotal';

describe('withoutEstimatedFreight', () => {
  it('a Sales quotation total is its products total: the container estimate is not added', () => {
    const totals = withoutEstimatedFreight(resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '40HQ', destination: 'Cairo' }));
    assert.deepEqual([totals.freightTotal, totals.grandTotal], [0, 1000]);
    assert.equal(withoutEstimatedFreight(resolveInquiryCommercialTotals({ productsTotal: null, containerType: '40HQ', destination: null })).grandTotal, null);
  });
});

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
  const coverage = (over: Partial<OfferFreightCoverage>): OfferFreightCoverage => ({
    allGroupsCosted: false,
    costedContainers: 0,
    offerShipmentTotal: 0,
    pricedFreight: 0,
    estimatedContainers: 0,
    ...over,
  });

  it('every group costed with the container study: no estimate, the offer shipment total is the freight', () => {
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 2,
      freightCoverage: coverage({ allGroupsCosted: true, costedContainers: 2 }),
    });
    assert.deepEqual(totals, { productsTotal: 10_000, freightTotal: 0, grandTotal: 10_000, freightIncludedInPrices: true });
    assert.equal(inquiryFreightLabel(totals, (n) => n.toFixed(2)), 'Included in cable prices', 'shown in place of 0.00');
  });

  it('some groups costed: the other groups with a shipment cost add their real total, the rest is estimated from their own containers', () => {
    // G1 costed (2 containers); G2 has a shipment cost of 2,800 in the offer; G3 has none and 1 container of its own.
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 3,
      freightCoverage: coverage({ costedContainers: 2, offerShipmentTotal: 2800, pricedFreight: 2800, estimatedContainers: 1 }),
    });
    assert.equal(totals.freightTotal, 2800 + 3300, "G2's real freight plus G3's estimate; the inquiry's container count is not used");
    assert.equal(totals.grandTotal, 16_100);
    assert.equal(totals.freightIncludedInPrices, false);
    assert.equal(inquiryFreightLabel(totals, (n) => n.toFixed(2)), '6100.00');
  });

  it('some groups costed and the others all carry a shipment cost: the offer freight alone, whatever the screen container count', () => {
    // Before: the estimate was the screen count less the costed containers, so 1 screen container and 2 costed ones
    // gave 0 freight although the offer carried 2,800 for the other group (the undercount).
    const totals = resolveInquiryCommercialTotals({
      productsTotal: 10_000,
      containerType: '40HQ',
      destination: 'Doncaster',
      containerCount: 1,
      freightCoverage: coverage({ costedContainers: 2, offerShipmentTotal: 2800, pricedFreight: 2800 }),
    });
    assert.equal(totals.freightTotal, 2800);
    assert.equal(totals.grandTotal, 12_800);
  });

  it('no group costed: the estimate exactly as before', () => {
    const before = resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '20STD', destination: 'Doncaster', containerCount: 2 });
    const now = resolveInquiryCommercialTotals({ productsTotal: 1000, containerType: '20STD', destination: 'Doncaster', containerCount: 2, freightCoverage: null });
    assert.deepEqual(now, before);
    assert.equal(now.freightTotal, 6200);
    assert.equal(now.freightIncludedInPrices, false);
  });

  it('the freight without a products total (Container Study chips): same rule', () => {
    assert.deepEqual(
      resolveInquiryFreight({ containerType: '40HQ', destination: 'Jeddah', containerCount: 3, defaultUnitFreightUsd: 4200, freightCoverage: coverage({ allGroupsCosted: true }) }),
      { freightTotal: 0, freightIncludedInPrices: true }
    );
    assert.deepEqual(resolveInquiryFreight({ containerType: '40HQ', destination: 'Jeddah', containerCount: 3, defaultUnitFreightUsd: 4200 }), {
      freightTotal: 12_600,
      freightIncludedInPrices: false,
    });
    assert.equal(inquiryFreightLabel({ freightTotal: null }, String), null);
  });
});
