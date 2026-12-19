import test from 'node:test';
import assert from 'node:assert/strict';
import { offerFreightCoverage } from './offerFreightCoverage';
import { FREIGHT_IN_PRODUCT_PRICES, freightInProductGroupIds, freightInProductPricesNotes } from './financialOfferSnapshotAggregation';

const line = (shipmentGroupId: string, ...containers: number[]) => ({
  shipmentGroupId,
  typeLines: containers.map((containerQuantity) => ({ containerQuantity })),
});

test('an offer without freight in the cable prices has no coverage (screens estimate as before)', () => {
  assert.equal(offerFreightCoverage(null), null);
  assert.equal(offerFreightCoverage({ shipmentTotal: '3300', warningsJson: null, shipmentLines: [line('G1', 1)] }), null);
  assert.equal(
    offerFreightCoverage({ shipmentTotal: '3300', warningsJson: [{ code: 'VIP_SHIPMENT_NOT_CONFIGURED', shipmentGroupId: 'G1' }], shipmentLines: [line('G1', 1)] }),
    null,
    'a warning is not a freight note'
  );
});

test('every group costed into the prices: the offer shipment total is the freight', () => {
  const offer = { shipmentTotal: '0', warningsJson: freightInProductPricesNotes(['G1']), shipmentLines: [line('G1', 2)] };
  assert.deepEqual(offerFreightCoverage(offer), { allGroupsCosted: true, costedContainers: 2, offerShipmentTotal: 0 });
});

test('some groups costed: their containers are counted, the others keep the estimate', () => {
  const offer = {
    shipmentTotal: '1800',
    warningsJson: [{ code: 'VIP_SHIPMENT_NOT_CONFIGURED' }, ...freightInProductPricesNotes(['G1'])],
    shipmentLines: [line('G1', 1, 1), line('G2', 1)],
  };
  assert.deepEqual(offerFreightCoverage(offer), { allGroupsCosted: false, costedContainers: 2, offerShipmentTotal: 1800 });
  assert.deepEqual(
    offerFreightCoverage({ ...offer, warningsJson: undefined, freightInProductGroupIds: ['G2'] }),
    { allGroupsCosted: false, costedContainers: 1, offerShipmentTotal: 1800 },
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
