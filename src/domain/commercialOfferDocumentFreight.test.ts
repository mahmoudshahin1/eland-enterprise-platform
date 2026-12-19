/**
 * The offer document's freight when the screen gives none: the financial offer's shipment total whenever an offer
 * exists, even 0 (freight costed into the cable prices is not added again); the header's freight cost only without an
 * offer. Pure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { offerDocumentShipmentTotal, resolveCommercialOfferDisplayDocument } from './commercialOfferDocument';

test('an existing offer always gives the freight, even 0', () => {
  const meta = { freightCost: 900, shippingCost: 700 };
  assert.equal(offerDocumentShipmentTotal('0', meta), 0, 'offer 0: not the header freight');
  assert.equal(offerDocumentShipmentTotal(0, meta), 0);
  assert.equal(offerDocumentShipmentTotal('2800.50', meta), 2800.5);
  assert.equal(offerDocumentShipmentTotal(null, meta), 900, 'no offer: the header freight cost');
  assert.equal(offerDocumentShipmentTotal(undefined, { shippingCost: 700 }), 700);
  assert.equal(offerDocumentShipmentTotal(null, {}), 0);
  assert.equal(offerDocumentShipmentTotal(null, null), 0);
});

const draftInput = (inquiryOver: Record<string, unknown>, freightTotal: number | null) => ({
  inquiry: {
    id: 'inq-1',
    inquiryNumber: 'INQ26-00901',
    customerName: 'Eland',
    currency: 'USD',
    commercialMetadata: { freightCost: 900 },
    lines: [{ id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500 }],
    ...inquiryOver,
  },
  quotation: { id: 'q-1', versionNo: 1, lines: [{ id: 'ql-1', inquiryLineId: 'l-1', lineNumber: 1, sellingPrice: 12500 }] },
  freightTotal,
});

test('the live draft document uses the offer shipment total, not the header freight, when an offer exists', () => {
  const withOffer = resolveCommercialOfferDisplayDocument(draftInput({ commercialOfferShipmentTotal: 0 }, null));
  assert.equal(withOffer.document.shipmentTotal, 0);
  assert.equal(withOffer.document.grandTotal, 12500);
  const noOffer = resolveCommercialOfferDisplayDocument(draftInput({ commercialOfferShipmentTotal: null }, null));
  assert.equal(noOffer.document.shipmentTotal, 900, 'no offer: the header freight, as before');
  const screen = resolveCommercialOfferDisplayDocument(draftInput({ commercialOfferShipmentTotal: 0 }, 3300));
  assert.equal(screen.document.shipmentTotal, 3300, 'the screen figure first, as before');
});
