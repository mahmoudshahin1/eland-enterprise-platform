import test from 'node:test';
import assert from 'node:assert/strict';
import { offerFreightCoverage, pricedLinesFreightCoverage } from './offerFreightCoverage';
import { FREIGHT_IN_PRODUCT_PRICES, freightInProductGroupIds, freightInProductPricesNotes } from './financialOfferSnapshotAggregation';
import { pricedCostingCalculationId } from './costing/costSheetFreightPolicy';

const line = (shipmentGroupId: string, groupTotal: number | null, ...containers: number[]) => ({
  shipmentGroupId,
  shipmentCostSnapshotId: groupTotal == null ? null : `scs-${shipmentGroupId}`,
  groupTotal: String(groupTotal ?? 0),
  typeLines: containers.map((containerQuantity) => ({ containerQuantity })),
});

test('an offer without freight in the cable prices has no coverage (screens estimate as before)', () => {
  assert.equal(offerFreightCoverage(null), null);
  assert.equal(offerFreightCoverage({ shipmentTotal: '3300', warningsJson: null, shipmentLines: [line('G1', 3300, 1)] }), null);
  assert.equal(
    offerFreightCoverage({ shipmentTotal: '3300', warningsJson: [{ code: 'VIP_SHIPMENT_NOT_CONFIGURED', shipmentGroupId: 'G1' }], shipmentLines: [line('G1', 3300, 1)] }),
    null,
    'a warning is not a freight note'
  );
});

test('every group costed into the prices: the offer shipment total is the freight', () => {
  const offer = { shipmentTotal: '0', warningsJson: freightInProductPricesNotes(['G1']), shipmentLines: [line('G1', 2800, 2)] };
  assert.deepEqual(offerFreightCoverage(offer), { allGroupsCosted: true, costedContainers: 2, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
});

test('some groups costed: the others with a shipment cost add their real group total, the others are estimated from their own containers', () => {
  const offer = {
    shipmentTotal: '1800',
    warningsJson: [{ code: 'VIP_SHIPMENT_NOT_CONFIGURED', shipmentGroupId: 'G3' }, ...freightInProductPricesNotes(['G1'])],
    // G1 costed (2 containers); G2 pinned at 1,800; G3 has no shipment cost (the offer carries 0 and no type lines).
    shipmentLines: [line('G1', 2800, 1, 1), line('G2', 1800, 1), line('G3', null)],
  };
  assert.deepEqual(
    offerFreightCoverage(offer, new Map([['G3', 2]])),
    { allGroupsCosted: false, costedContainers: 2, offerShipmentTotal: 1800, pricedFreight: 1800, estimatedContainers: 2 },
    "G3's own two containers from its container study"
  );
  assert.equal(offerFreightCoverage(offer)!.estimatedContainers, 1, 'a group whose containers are not known counts one');
  assert.deepEqual(
    offerFreightCoverage({ ...offer, warningsJson: undefined, freightInProductGroupIds: ['G2'] }, new Map([['G3', 2]])),
    { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 1800, pricedFreight: 2800, estimatedContainers: 2 },
    'the serialized view carries the ids already read'
  );
});

test('the freight notes are read back from the stored warnings, once each, sorted', () => {
  const notes = freightInProductPricesNotes(['G2', 'G1', 'G2']);
  assert.deepEqual(notes, [
    { code: FREIGHT_IN_PRODUCT_PRICES, shipmentGroupId: 'G1' },
    { code: FREIGHT_IN_PRODUCT_PRICES, shipmentGroupId: 'G2' },
  ]);
  assert.deepEqual(freightInProductGroupIds([{ code: 'SHIPPING_CHARGES_NOT_AVAILABLE', shipmentGroupId: 'G9' }, ...notes, 'x', null]), ['G1', 'G2']);
  assert.deepEqual(freightInProductGroupIds(null), []);
});

const withFreight = { id: 'CALC-F', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: true } };
const noFreight = { id: 'CALC-N', outputSnapshot: { costingEngine: 'COSTSHEET', freightIncluded: false } };
const group = (id: string, memberLineIds: string[], containers: number | null) => ({
  id,
  allocationMode: memberLineIds.length ? 'PER_INQUIRY_LINE' : 'ENTIRE_INQUIRY',
  inquiryLineId: null,
  memberLineIds,
  containers,
});

test('without an offer: every line priced with costed freight, no estimate on top', () => {
  const coverage = pricedLinesFreightCoverage({
    inquiryLineIds: ['L1', 'L2'],
    pricedLines: [
      { inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' },
      { inquiryLineId: 'L2', pricedCalculationId: 'CALC-F' },
    ],
    calculations: [withFreight],
    groups: [group('G1', [], 2)],
  });
  assert.deepEqual(coverage, { allGroupsCosted: true, costedContainers: 2, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 0 });
});

test('without an offer: only the groups whose lines were priced with costed freight are left out of the estimate', () => {
  const coverage = pricedLinesFreightCoverage({
    inquiryLineIds: ['L1', 'L2'],
    pricedLines: [
      { inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' },
      { inquiryLineId: 'L2', pricedCalculationId: 'CALC-N' },
    ],
    calculations: [withFreight, noFreight],
    groups: [group('G1', ['L1'], 1), group('G2', ['L2'], 3)],
  });
  assert.deepEqual(coverage, { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 0, pricedFreight: 0, estimatedContainers: 3 });
});

test('without an offer: a price that recorded no costing, or a costing without freight, claims nothing', () => {
  const base = { inquiryLineIds: ['L1'], calculations: [withFreight, noFreight], groups: [group('G1', [], 1)] };
  assert.equal(pricedLinesFreightCoverage({ ...base, pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: null }] }), null);
  assert.equal(pricedLinesFreightCoverage({ ...base, pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-N' }] }), null);
  assert.equal(pricedLinesFreightCoverage({ ...base, pricedLines: [] }), null, 'no quotation yet');
  // An ENTIRE_INQUIRY group with one line priced without freight is not costed: estimated as before.
  assert.equal(
    pricedLinesFreightCoverage({
      inquiryLineIds: ['L1', 'L2'],
      pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' }],
      calculations: [withFreight],
      groups: [group('G1', [], 2)],
    }),
    null
  );
});

test('without an offer and without shipment groups: in the prices only when every line carries the freight', () => {
  const calculations = [withFreight];
  assert.equal(
    pricedLinesFreightCoverage({ inquiryLineIds: ['L1'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' }], calculations, groups: [] })?.allGroupsCosted,
    true
  );
  assert.equal(
    pricedLinesFreightCoverage({ inquiryLineIds: ['L1', 'L2'], pricedLines: [{ inquiryLineId: 'L1', pricedCalculationId: 'CALC-F' }], calculations, groups: [] }),
    null
  );
});

test("the calculation a V2 price records: the run's own, else the inquiry line's own, never another", () => {
  assert.equal(pricedCostingCalculationId({ pricedFromRun: true, runCostingCalculationId: 'RUN-CALC', lineCostingCalculationId: 'LINE-CALC' }), 'RUN-CALC');
  assert.equal(pricedCostingCalculationId({ pricedFromRun: true, runCostingCalculationId: null, lineCostingCalculationId: 'LINE-CALC' }), null, 'a run without its calculation claims none');
  assert.equal(pricedCostingCalculationId({ pricedFromRun: false, lineCostingCalculationId: 'LINE-CALC' }), 'LINE-CALC');
  assert.equal(pricedCostingCalculationId({ pricedFromRun: false, lineCostingCalculationId: null }), null, 'unknown: none recorded');
});
