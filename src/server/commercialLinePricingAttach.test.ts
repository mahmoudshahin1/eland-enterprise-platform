/**
 * No double freight on the Eland (VIP) screens: the inquiry payload says which of the offer's freight is already
 * inside the cable prices, so the screen adds no sea-freight estimate for it. Pure (no database).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommercialPricing } from './commercialLinePricingAttach';
import { freightInProductPricesNotes } from '../domain/financialOfferSnapshotAggregation';
import { resolveInquiryCommercialTotals } from '../domain/inquiryGrandTotal';

const inquiry = {
  id: 'inq1',
  lines: [{ id: 'L1', requestedQuantity: 1, requestedLengthMeters: 1000, materialNumber: 'CAB-1' }],
};
const offer = (over: Record<string, unknown> = {}) => ({
  productsTotal: '12500',
  shipmentTotal: '0',
  warningsJson: null as unknown,
  productLines: [{ inquiryLineId: 'L1', unitPrice: '12500', lineTotal: '12500', quantity: '1', lengthMeters: '1000', materialNumber: 'CAB-1' }],
  shipmentLines: [{ shipmentGroupId: 'G1', typeLines: [{ containerQuantity: 1 }] }],
  ...over,
});

const screenTotals = (attached: ReturnType<typeof applyCommercialPricing>) =>
  resolveInquiryCommercialTotals({
    productsTotal: attached.commercialProductsTotal,
    containerType: '40HQ',
    destination: 'Doncaster',
    containerCount: 1,
    freightCoverage: attached.commercialFreightCoverage,
  });

test('a group costed with its freight into the cable prices: no estimate is added on the screen', () => {
  const attached = applyCommercialPricing(inquiry, null, offer({ warningsJson: freightInProductPricesNotes(['G1']) }));
  assert.equal(attached.commercialProductsTotal, 12500);
  assert.equal(attached.commercialOfferShipmentTotal, 0);
  assert.deepEqual(attached.commercialFreightCoverage, { allGroupsCosted: true, costedContainers: 1, offerShipmentTotal: 0 });
  assert.deepEqual(screenTotals(attached), { productsTotal: 12500, freightTotal: 0, grandTotal: 12500 });
});

test('a group not costed with freight: the estimate is added as before', () => {
  const attached = applyCommercialPricing(inquiry, null, offer({ shipmentTotal: '2800' }));
  assert.equal(attached.commercialFreightCoverage, null);
  assert.equal(attached.commercialOfferShipmentTotal, 2800);
  assert.deepEqual(screenTotals(attached), { productsTotal: 12500, freightTotal: 3300, grandTotal: 15800 });
});

test('without an offer nothing is said about freight', () => {
  const attached = applyCommercialPricing(inquiry, null, null);
  assert.equal(attached.commercialOfferShipmentTotal, null);
  assert.equal(attached.commercialFreightCoverage, null);
});
