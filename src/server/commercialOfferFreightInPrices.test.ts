/**
 * When every shipment group's freight is inside the cable prices, the offer's freight row reads
 * "Included in cable prices" instead of "USD 0.00": on the live draft document, the issued snapshot and the issued
 * PDF. A freight amount above 0 is always shown as an amount, and the layout (three totals rows) is unchanged.
 * Pure (no database).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildIssuedCommercialOfferDocument,
  offerFreightInCablePrices,
  offerShipmentValueText,
  resolveCommercialOfferDisplayDocument,
} from '../domain/commercialOfferDocument';
import { CUSTOMER_FREIGHT_IN_CABLE_PRICES } from '../domain/financialOfferCustomerProjection';
import { renderCommercialOfferPdf } from './commercialOfferPdfRenderer';

function pdfText(pdf: Buffer): string {
  const s = pdf.toString('latin1');
  let out = '';
  const re = /<([0-9A-Fa-f]+)>|\((?:\\.|[^\\)])*\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(s))) {
    if (match[1]) out += Buffer.from(match[1].length % 2 === 0 ? match[1] : `0${match[1]}`, 'hex').toString('latin1');
    else out += match[0].slice(1, -1).replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
  }
  return out;
}
const pdfHas = (pdf: Buffer, text: string) => pdf.includes(Buffer.from(text)) || pdfText(pdf).includes(text);

const offer = (shipmentTotal: number, freightIncludedInPrices?: boolean) =>
  buildIssuedCommercialOfferDocument({
    quotationNumber: 'QUO26-00042',
    versionNo: 1,
    currency: 'USD',
    issuedAt: new Date('2026-12-19T08:00:00.000Z'),
    incoterms: 'CIF',
    destination: 'Felixstowe',
    productsTotal: 12500,
    shipmentTotal,
    freightIncludedInPrices,
    grandTotal: 12500 + shipmentTotal,
    customerName: 'ELAND',
    lines: [{ lineNumber: 1, itemDescription: 'CU/XLPE 3x95', moqKm: 1, quantityUom: 'KM', cuWeightKgPerKm: 1000, alWeightKgPerKm: null, unitSellingPrice: 12500, lineTotal: 12500 }],
  });

test('the rule: named only when every group is in the prices and no amount is added on top', () => {
  assert.equal(offerFreightInCablePrices({ shipmentTotal: 0, freightIncludedInPrices: true }), true);
  assert.equal(offerFreightInCablePrices({ shipmentTotal: null, freightIncludedInPrices: true }), true);
  assert.equal(offerFreightInCablePrices({ shipmentTotal: 0 }), false, 'not every group costed: 0.00 as before');
  assert.equal(offerFreightInCablePrices({ shipmentTotal: 0 }, true), true, 'the screen says so');
  assert.equal(offerFreightInCablePrices({ shipmentTotal: 1800, freightIncludedInPrices: true }, true), false, 'an amount stays an amount');
  assert.equal(offerShipmentValueText({ shipmentTotal: 0, currency: 'USD', freightIncludedInPrices: true }), CUSTOMER_FREIGHT_IN_CABLE_PRICES);
  assert.equal(offerShipmentValueText({ shipmentTotal: 0, currency: 'USD' }), 'USD 0.00');
});

test('the issued snapshot keeps the flag only when it applies (older snapshots unchanged)', () => {
  assert.equal(offer(0, true).freightIncludedInPrices, true);
  assert.equal('freightIncludedInPrices' in offer(0, false), false);
  assert.equal('freightIncludedInPrices' in offer(0), false);
  assert.equal('freightIncludedInPrices' in offer(1800, true), false, 'an amount on top: no flag');
});

test('the live draft document takes the flag from the screen totals', () => {
  const input = {
    inquiry: {
      id: 'inq-1',
      inquiryNumber: 'INQ26-00901',
      customerName: 'Eland',
      currency: 'USD',
      commercialMetadata: {},
      commercialOfferShipmentTotal: 0,
      lines: [{ id: 'l-1', lineNumber: 1, materialNumber: 'MAT-01', cableDescription: 'Cable', requestedQuantity: 1, requestedLengthMeters: 1000, cuttingLengthMeters: 1000, commercialLineTotal: 12500 }],
    },
    quotation: { id: 'q-1', versionNo: 1, lines: [{ id: 'ql-1', inquiryLineId: 'l-1', lineNumber: 1, sellingPrice: 12500 }] },
    freightTotal: 0,
  };
  const included = resolveCommercialOfferDisplayDocument({ ...input, freightIncludedInPrices: true }).document;
  assert.equal(included.freightIncludedInPrices, true);
  assert.equal(included.shipmentTotal, 0);
  assert.equal(included.grandTotal, 12500, 'totals unchanged');
  assert.equal(resolveCommercialOfferDisplayDocument(input).document.freightIncludedInPrices, undefined);
});

test('the issued PDF freight row reads "Included in cable prices", else the amount', async () => {
  const inPrices = await renderCommercialOfferPdf(offer(0, true));
  assert.ok(pdfHas(inPrices, CUSTOMER_FREIGHT_IN_CABLE_PRICES));
  assert.ok(!pdfHas(inPrices, 'USD 0.00'));
  const charged = await renderCommercialOfferPdf(offer(1800));
  assert.ok(pdfHas(charged, 'USD 1,800.00'));
  assert.ok(!pdfHas(charged, CUSTOMER_FREIGHT_IN_CABLE_PRICES));
});
