/**
 * The inquiry Excel export's Commercial Totals follow the screens: freight already inside the cable prices
 * (commercialFreightCoverage) is not estimated again. Pure (no database).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { commercialTotalsExportCells, inquiryExportCommercialTotals } from './inquiryExportService';
import type { OfferFreightCoverage } from '../domain/offerFreightCoverage';

const projected = { commercialProductsTotal: 12500, commercialMetadata: { preferredContainerType: '40HQ' } };
const coverage = (over: Partial<OfferFreightCoverage>): OfferFreightCoverage => ({
  allGroupsCosted: false,
  costedContainers: 0,
  offerShipmentTotal: 0,
  pricedFreight: 0,
  estimatedContainers: 0,
  ...over,
});
const row = (freightCoverage: OfferFreightCoverage | null) => {
  const { totals, containerType } = inquiryExportCommercialTotals({ projected, lines: [], includeInternal: false, destination: 'Doncaster', freightCoverage });
  return { cells: commercialTotalsExportCells(totals), containerType };
};

test('every group costed into the prices: Sea Freight reads "Included in cable prices", Grand Total is the products', () => {
  const { cells, containerType } = row(coverage({ allGroupsCosted: true, costedContainers: 1 }));
  assert.deepEqual(cells, [12500, 'Included in cable prices', 12500]);
  assert.equal(containerType, '40HQ');
});

test('some groups costed: the offer freight of the others plus the estimate of the groups without a shipment cost', () => {
  assert.deepEqual(row(coverage({ costedContainers: 1, offerShipmentTotal: 1800, pricedFreight: 1800, estimatedContainers: 1 })).cells, [12500, 5100, 17600]);
});

test('no freight in the prices: the estimate exactly as before', () => {
  assert.deepEqual(row(null).cells, [12500, 3300, 15800]);
});

test('a quotation Sales made: no estimated freight on top, as its page shows', () => {
  const sales = { ...projected, commercialMetadata: { ...projected.commercialMetadata, inquiryProcessSource: 'CREATED_BY_SALES' } };
  const { totals } = inquiryExportCommercialTotals({ projected: sales, lines: [], includeInternal: false, destination: 'Doncaster', freightCoverage: null });
  assert.deepEqual(commercialTotalsExportCells(totals), [12500, 0, 12500]);
});

test('no products total: the row stays empty', () => {
  const { totals } = inquiryExportCommercialTotals({ projected: {}, lines: [], includeInternal: false, destination: null, freightCoverage: coverage({ allGroupsCosted: true }) });
  assert.deepEqual(commercialTotalsExportCells(totals), [null, null, null]);
});
